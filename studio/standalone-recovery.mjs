// The single-project host already owns and validates this private state root.
// Keep drafts out of project files, browser storage and diagnostic snapshots.
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { chmodSync, realpathSync } from "node:fs";
import { join } from "node:path";

function requireValid(valid) {
  if (!valid) throw Error("Invalid recovery record");
}
const uuid = (v) => typeof v === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const text = (v, max) => typeof v === "string" && v.length <= max;
const scope = (v) => v === null || (text(v, 256) && !!v);
function shape(value, fields) {
  requireValid(value && typeof value === "object" && !Array.isArray(value) &&
    fields.length === Object.keys(value).length && fields.every((k) => Object.hasOwn(value, k)));
}

const arity = {
  goal: 2, localGoal: 2, planner: 2, import: 2, settings: 2,
  message: 5, delivery: 5, instruction: 5, investigation: 3, reason: 5, budget: 5,
  quick: 1, plan: 1, creation: 2,
};
function validate({ key, value, base }) {
  requireValid(text(key, 1400) && (base === null || uuid(base)));
  let parts;
  try { parts = JSON.parse(key); } catch { throw Error("Invalid recovery key"); }
  requireValid(Array.isArray(parts) && JSON.stringify(parts) === key &&
    Object.hasOwn(arity, parts[0]) && parts.length === arity[parts[0]] &&
    parts.every(scope));
  if (value === null) return;
  const kind = parts[0];
  if (kind === "quick") {
    shape(value, ["goal", "requestId", "expectedProfileVersion", "origin"]);
    requireValid(scope(value.origin) && uuid(value.requestId) && text(value.goal, 4000) &&
      !!value.goal.trim() && text(value.expectedProfileVersion, 128));
  } else if (kind === "plan") {
    shape(value, ["goal", "requestId", "provider", "model", "origin", "ref"]);
    requireValid(scope(value.origin) && uuid(value.requestId) && text(value.goal, 1500) &&
      !!value.goal.trim() && text(value.provider, 120) && text(value.model, 160));
    if (value.ref !== null) {
      shape(value.ref, ["draftWorkflowId", "runId"]);
      requireValid(text(value.ref.draftWorkflowId, 128) && text(value.ref.runId, 128));
    }
  } else if (kind === "instruction") {
    shape(value, ["requestId", "mode", "textHash"]);
    requireValid(parts.every(Boolean) && uuid(value.requestId) &&
      ["steer", "followUp"].includes(value.mode) && text(value.textHash, 64) &&
      /^[a-f0-9]{64}$/.test(value.textHash));
  } else if (kind === "creation") {
    shape(value, ["id", "description"]);
    requireValid(text(value.id, 128) && !!value.id && text(value.description, 1500));
  } else if (kind === "settings") {
    shape(value, ["base", "text"]);
    requireValid((value.base === null || text(value.base, 128) || Number.isSafeInteger(value.base)) &&
      text(value.text, 256000));
  } else {
    requireValid(text(value, kind === "import" ? 256000 : 32000));
  }
}

export function standaloneRecovery({ state, project }) {
  const path = join(state, "standalone-recovery.sqlite");
  const root = realpathSync(project);
  const db = new DatabaseSync(path);
  try {
    chmodSync(path, 0o600);
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS edits (
        project TEXT NOT NULL, slot TEXT NOT NULL, revision TEXT NOT NULL,
        writer TEXT NOT NULL, serial INTEGER NOT NULL, payload TEXT,
        PRIMARY KEY(project, slot)
      )`);
    const get = db.prepare("SELECT * FROM edits WHERE project=? AND slot=?");
    const put = db.prepare("INSERT OR REPLACE INTO edits VALUES(?,?,?,?,?,?)");
    const list = db.prepare("SELECT slot,revision,payload FROM edits WHERE project=? ORDER BY rowid DESC");
    return {
      read() {
        return { enabled: true, records: list.all(root).map(({ slot, revision, payload }) =>
          ({ key: slot, revision, value: payload === null ? null : JSON.parse(payload) })) };
      },
      write({ writer, serial, changes }) {
        requireValid(uuid(writer) && Number.isSafeInteger(serial) && serial > 0 &&
          Array.isArray(changes) && changes.length >= 1 && changes.length <= 3 &&
          new Set(changes.map((c) => c?.key)).size === changes.length);
        for (const change of changes) validate(change);
        // Reserve the instruction together with both reviewed editor fields.
        // A stale tab must not revive either an old message or its timing.
        if (changes.length === 3) {
          const [, ...target] = JSON.parse(changes[2].key);
          requireValid(["message", "delivery", "instruction"].every((kind, i) =>
            changes[i].key === JSON.stringify([kind, ...target])));
        }
        db.exec("BEGIN IMMEDIATE");
        try {
          const revision = randomUUID();
          for (const { key, base, value } of changes) {
            const old = get.get(root, key);
            // Independent edits can arrive out of order. Only a newer input
            // from the very same page may overtake its pending autosave.
            if (old?.writer === writer ? old.serial >= serial : (old?.revision ?? null) !== base)
              throw Error("Recovery record changed");
            // Keep a version after clearing so an old tab cannot re-create
            // an already submitted goal using the initial empty version.
            put.run(root, key, revision, writer, serial, value === null ? null : JSON.stringify(value));
          }
          db.exec("COMMIT");
          return { revision, writer, serial };
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
