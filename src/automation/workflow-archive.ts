import type { DatabaseSync } from "node:sqlite";
import { planBarrier, sidelined } from "../core/future-plan.js";
import type { WorkflowInstance } from "../core/workflow.js";
import type { ReportVersion } from "../core/report-routing.js";
import { publicText } from "./public-evidence.js";
import type { Delivery } from "./workflow-reports.js";

// One owner decision per workflow, independent of both the execution result
// and task retirement. Do not rotate the generation: it identifies the QC
// receipts, including the pause after an inconclusive last review.
export type Disposition = "completed" | "retired";
export interface ArchiveDecision extends ReportVersion {
  workflowId: string;
  channel: string;
  id: string;
  disposition: Disposition;
}
const hash = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const natural = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
export function decision(input: Record<string, unknown>): ArchiveDecision {
  const { workflowId, channel, id, disposition, revision, generation } = input;
  if (Object.keys(input).length !== 6 || typeof workflowId !== "string" ||
      !/^wk-b[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}-[0-5]$/.test(workflowId) ||
      !hash(channel) || !hash(id) || !natural(revision) || !natural(generation) ||
      (disposition !== "completed" && disposition !== "retired"))
    throw Error("Invalid archive decision");
  return { workflowId, channel, id, disposition, revision, generation };
}

export function installArchive(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS workflow_archives(
    number INTEGER PRIMARY KEY, scope TEXT NOT NULL, workflow_id TEXT NOT NULL,
    channel TEXT NOT NULL, post_id TEXT NOT NULL, revision INTEGER NOT NULL,
    generation INTEGER NOT NULL, disposition TEXT NOT NULL CHECK(disposition IN ('completed','retired')),
    archived_at INTEGER NOT NULL, summary TEXT NOT NULL, UNIQUE(scope,workflow_id));
    CREATE INDEX IF NOT EXISTS archive_history ON workflow_archives(scope,channel,number);
    CREATE TRIGGER IF NOT EXISTS archive_schedule_fence BEFORE UPDATE ON autopilots
    WHEN EXISTS(SELECT 1 FROM workflow_archives WHERE scope=OLD.scope AND workflow_id=OLD.workflow_id)
    BEGIN SELECT RAISE(ABORT, 'Archived workflow is read-only'); END;`);
}

// A lost acknowledgement can be looked up, not used to change the reason,
// move a record to another conversation or create another history entry.
export function recordedArchive(db: DatabaseSync, scope: string, i: ArchiveDecision) {
  const row = db.prepare(`SELECT * FROM workflow_archives WHERE scope=? AND workflow_id=?`)
    .get(scope, i.workflowId);
  if (!row) return;
  if (row.channel !== i.channel || row.post_id !== i.id || row.revision !== i.revision ||
      row.generation !== i.generation || row.disposition !== i.disposition)
    throw Error("Different archive decision already recorded");
  return { workflowId: i.workflowId, disposition: i.disposition, archivedAt: Number(row.archived_at) };
}

/** Called synchronously under the scheduler and report locks. Keep only a
 * bounded public index. Original workflow, run and Git evidence stay put. */
export function recordArchive(db: DatabaseSync, scope: string, i: ArchiveDecision,
  packet: Delivery, g: WorkflowInstance) {
  const [post] = packet.posts;
  if (packet.requestedBy !== "home" || packet.requestId !== i.workflowId.slice(3, -2) ||
      g.definition.id !== i.workflowId || packet.workflowId !== i.workflowId ||
      g.revision !== i.revision || packet.revision !== i.revision || packet.generation !== i.generation ||
      packet.posts.length !== 1 || !post || post.id !== i.id ||
      post.kind !== (i.disposition === "completed" ? "complete" : "exhausted") ||
      planBarrier(g) || g.contests?.some(c => !c.winner) || g.rebuild?.phase === "pending")
    throw Error("Review the current terminal report before archiving");
  const selected = Object.values(g.tasks).filter(t => t.spec.kind === "implementation" && !sidelined(g, t.spec.id));
  const steps = selected.map(t => {
    const { id, title } = t.spec, q = t.lastQc;
    if (q && (q.attempt !== t.attempts || !/^[a-z][a-z0-9-]{0,63}$/.test(q.runId) ||
        !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(q.headSha))) throw Error("Invalid review reference");
    const result = post.results?.find(r => r.taskId === id);
    if (post.kind === "complete" && (!result || !q || q.verdict !== "pass" ||
        !["passed", "integrated"].includes(t.status) || q.headSha !== result.headSha || q.runId !== result.runId))
      throw Error("Completion changed");
    return { id, title: publicText(title, 200), status: t.status, attempts: t.attempts, qcRounds: t.qcRounds,
      ...(q && { verdict: q.verdict, runId: q.runId, headSha: q.headSha }),
      ...(result && { summary: publicText(result.summary) }) };
  });
  const stopped = steps.find(t => t.id === post.taskId);
  if (!steps.length || (post.kind === "complete" ? post.results?.length !== steps.length :
      !stopped || stopped.status !== "needs_human" || stopped.runId !== post.runId ||
      stopped.headSha !== post.headSha || stopped.verdict !== post.verdict ||
      !["fail", "inconclusive"].includes(post.verdict ?? ""))) throw Error("Outcome changed");
  const summary = JSON.stringify({ title: publicText(g.definition.title, 500), steps,
    ...(post.kind === "exhausted" && { stopped: post.taskId, reason: publicText(post.status, 500) }) });
  if (Buffer.byteLength(summary) > 160000) throw Error("Archive entry too large");
  const archivedAt = Date.now();
  const saved = db.prepare(`INSERT INTO workflow_archives
      (scope,workflow_id,channel,post_id,revision,generation,disposition,archived_at,summary)
    SELECT a.scope,a.workflow_id,?,?,?,?,?,?,? FROM autopilots a JOIN report_routes r USING(scope,workflow_id)
    WHERE a.scope=? AND a.workflow_id=? AND a.enabled=0 AND a.settling=0 AND a.generation=?
      AND r.dirty=0 AND r.pending=0 AND r.sequence=? AND r.revision=? AND r.generation=?
      AND r.payload ->> '$.posts[0].id'=?`)
    .run(i.channel, i.id, i.revision, i.generation, i.disposition, archivedAt, summary,
      scope, i.workflowId, i.generation, packet.sequence, i.revision, i.generation, i.id);
  if (saved.changes !== 1) throw Error("Scheduling or report delivery changed");
  return { workflowId: i.workflowId, disposition: i.disposition, archivedAt };
}

export function archivePage(db: DatabaseSync, scope: string, channel: unknown, before: unknown) {
  if (!hash(channel) || !natural(before)) throw Error("Invalid archive page");
  // Descending keyset, not OFFSET: even if another page archives an item,
  // the next read still starts just before the last item actually displayed.
  const rows = db.prepare(`SELECT number,workflow_id,disposition,revision,generation,archived_at,summary
    FROM workflow_archives WHERE scope=? AND channel=? AND number<? ORDER BY number DESC LIMIT 9`)
    .iterate(scope, channel, before || Number.MAX_SAFE_INTEGER);
  const entries = [];
  let bytes = 0, last = 0;
  for (const r of rows) {
    const summary = String(r.summary);
    bytes += Buffer.byteLength(summary);
    if (entries.length === 8 || bytes > 340000) return { entries, next: last };
    entries.push({ ...JSON.parse(summary), workflowId: r.workflow_id, disposition: r.disposition,
      revision: r.revision, generation: r.generation, archivedAt: r.archived_at });
    last = Number(r.number);
  }
  return { entries, next: null };
}
