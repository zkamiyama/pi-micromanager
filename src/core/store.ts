import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { diagnosisTaskId, synthesisTaskId } from "./identifiers.js";
import {
  WorkflowError, applyAction, newWorkflow, parseDefinition,
  type WorkflowAction, type WorkflowDefinition, type WorkflowInstance,
} from "./workflow.js";

// The action command ID grammar excludes @, so a caller cannot occupy this receipt.
const CREATE_RECEIPT = "@create";

/** Before creation receipts, the engine only appended owned tasks to the definition. */
function matchesLegacyDefinition(current: WorkflowInstance, requested: WorkflowDefinition): boolean {
  const parents = new Map<string, string>();
  for (const a of current.amendments) {
    if (a.status !== "activated" && a.status !== "completed") continue;
    if (a.synthesisTaskId !== synthesisTaskId(a.id) || current.tasks[a.targetTaskId]?.spec.kind !== "implementation") return false;
    parents.set(a.synthesisTaskId, a.targetTaskId);
    for (const agent of a.agents) parents.set(diagnosisTaskId(a.id, agent.id), a.targetTaskId);
  }
  const tasks = [];
  for (const spec of current.definition.tasks) {
    const state = current.tasks[spec.id];
    if (!state || state.parentTaskId !== parents.get(spec.id)) return false;
    if (parents.delete(spec.id)) continue;
    if (spec.systemPurpose === "final-integration") {
      if (spec.id !== "mm-final-integration" || state.spec.systemPurpose !== spec.systemPurpose) return false;
      continue;
    }
    tasks.push(spec);
  }
  return parents.size === 0 && JSON.stringify({ ...current.definition, tasks }) === JSON.stringify(requested);
}

/** v0.1: one authoritative, local SQLite file; never copy pi transcripts. */
export class WorkflowStore {
  private readonly db: DatabaseSync;
  constructor(file: string) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS workflows (
        scope TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
        state_json TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY(scope, id)
      );
      CREATE INDEX IF NOT EXISTS workflows_recent ON workflows(scope,updated_at);
      CREATE TABLE IF NOT EXISTS command_receipts (
        scope TEXT NOT NULL, workflow_id TEXT NOT NULL,
        command_id TEXT NOT NULL, payload_hash TEXT NOT NULL,
        applied_revision INTEGER NOT NULL,
        PRIMARY KEY(scope, workflow_id, command_id),
        FOREIGN KEY(scope, workflow_id) REFERENCES workflows(scope, id) ON DELETE CASCADE
      );
    `);
  }
  close(): void { this.db.close(); }
  private scope(projectId: string, workspaceId: string): string {
    if (!projectId || !workspaceId || projectId.length > 512 || workspaceId.length > 512) {
      throw new WorkflowError("invalid_scope", "Project/workspace identity required");
    }
    return `${projectId}\u0000${workspaceId}`;
  }
  private transaction<T>(callback: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = callback();
      this.db.exec("COMMIT");
      return value;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  private row(scope: string, id: string): { revision: number; state_json: string } | undefined {
    return this.db.prepare("SELECT revision, state_json FROM workflows WHERE scope = ? AND id = ?")
      .get(scope, id) as { revision: number; state_json: string } | undefined;
  }
  list(projectId: string, workspaceId: string): WorkflowInstance[] {
    const scope = this.scope(projectId, workspaceId);
    const rows = this.db.prepare("SELECT state_json FROM workflows WHERE scope = ? ORDER BY updated_at DESC, rowid DESC LIMIT 100").all(scope) as { state_json: string }[];
    return rows.map(row => JSON.parse(row.state_json) as WorkflowInstance);
  }
  recentIds(projectId: string, workspaceId: string) {
    return this.db.prepare("SELECT id FROM workflows WHERE scope=? ORDER BY updated_at DESC,rowid DESC LIMIT 100")
      .all(this.scope(projectId, workspaceId)).map(row => String(row.id));
  }
  /** The planner sees only the first 30 titles in the same order as list(). */
  planningSummaries(projectId: string, workspaceId: string) {
    // Decode with JSON.parse so escaped strings round-trip like list(), even
    // for legacy titles truncated between the halves of a surrogate pair.
    const rows = this.db.prepare(`SELECT id, revision, state_json -> '$.definition.title' AS title
      FROM workflows WHERE scope=? ORDER BY updated_at DESC,rowid DESC LIMIT 30`)
      .all(this.scope(projectId, workspaceId)) as { id: string; revision: number; title: string }[];
    return rows.map(row => ({ ...row, title: JSON.parse(row.title) as string }));
  }
  get(projectId: string, workspaceId: string, id: string): WorkflowInstance {
    const row = this.row(this.scope(projectId, workspaceId), id);
    if (!row) throw new WorkflowError("not_found", `Workflow ${id} not found`);
    return JSON.parse(row.state_json) as WorkflowInstance;
  }
  create(projectId: string, workspaceId: string, input: unknown, at = new Date().toISOString()): WorkflowInstance {
    const scope = this.scope(projectId, workspaceId);
    const def: WorkflowDefinition = parseDefinition(input);
    const originalHash = createHash("sha256").update(JSON.stringify(def)).digest("hex");
    return this.transaction(() => {
      const existing = this.row(scope, def.id);
      if (existing) {
        const current = JSON.parse(existing.state_json) as WorkflowInstance;
        const receipt = this.db.prepare("SELECT payload_hash FROM command_receipts WHERE scope=? AND workflow_id=? AND command_id=?")
          .get(scope, def.id, CREATE_RECEIPT) as { payload_hash: string } | undefined;
        if (receipt ? receipt.payload_hash === originalHash : matchesLegacyDefinition(current, def)) return current;
        throw new WorkflowError("already_exists", `Workflow ${def.id} already exists with a different definition`);
      }
      const instance = newWorkflow(def, at);
      this.db.prepare("INSERT INTO workflows (scope, id, revision, state_json, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run(scope, def.id, instance.revision, JSON.stringify(instance), at);
      this.db.prepare("INSERT INTO command_receipts(scope, workflow_id, command_id, payload_hash, applied_revision) VALUES (?,?,?,?,0)")
        .run(scope, def.id, CREATE_RECEIPT, originalHash);
      return instance;
    });
  }
  /** Whether an exact automation transition was committed (used before sealing a Run). */
  wasApplied(projectId:string,workspaceId:string,workflowId:string,commandId:string):boolean{
    const row=this.db.prepare("SELECT 1 AS applied FROM command_receipts "+
      "WHERE scope=? AND workflow_id=? AND command_id=?")
      .get(this.scope(projectId,workspaceId),workflowId,commandId) as
      {applied:number}|undefined;
    return row?.applied===1;
  }
  /** Atomic CAS + durable request deduplication. Unsafe retry never replays an action. */
  act(projectId: string, workspaceId: string, id: string, expectedRevision: number, commandId: string, action: WorkflowAction, at = new Date().toISOString(), maxAttempts?: number): WorkflowInstance {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(commandId)) throw new WorkflowError("invalid_command_id", "Invalid command ID");
    const scope = this.scope(projectId, workspaceId);
    const payloadHash = createHash("sha256").update(JSON.stringify(action)).digest("hex");
    return this.transaction(() => {
      const row = this.row(scope, id);
      if (!row) throw new WorkflowError("not_found", `Workflow ${id} not found`);
      const receipt = this.db.prepare("SELECT payload_hash FROM command_receipts WHERE scope=? AND workflow_id=? AND command_id=?")
        .get(scope, id, commandId) as { payload_hash: string } | undefined;
      if (receipt) {
        if (receipt.payload_hash !== payloadHash) throw new WorkflowError("command_conflict", "Command ID reused with different action");
        return JSON.parse(row.state_json) as WorkflowInstance;
      }
      if (!Number.isSafeInteger(expectedRevision) || row.revision !== expectedRevision) {
        throw new WorkflowError("revision_conflict", `Expected revision ${expectedRevision}, current revision ${row.revision}`);
      }
      const next = applyAction(JSON.parse(row.state_json) as WorkflowInstance, action, at, maxAttempts);
      const write = this.db.prepare("UPDATE workflows SET revision=?, state_json=?, updated_at=? WHERE scope=? AND id=? AND revision=?")
        .run(next.revision, JSON.stringify(next), at, scope, id, expectedRevision);
      if (write.changes !== 1) throw new WorkflowError("revision_conflict", "Concurrent workflow mutation");
      this.db.prepare("INSERT INTO command_receipts(scope, workflow_id, command_id, payload_hash, applied_revision) VALUES (?,?,?,?,?)")
        .run(scope, id, commandId, payloadHash, next.revision);
      return next;
    });
  }
}
