import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { digest } from "../dist/automation/quality.js";
import { normalizeStep } from "./profiles.mjs";

// The workspace owns batch identity. Each project remains authoritative for
// launch state. No transaction spans the workspace and the project ledgers.
export function batchStore(state) {
  const db = new DatabaseSync(join(state, "batches.sqlite"));
  db.exec(`
    CREATE TABLE IF NOT EXISTS batches (
      id TEXT PRIMARY KEY, signature TEXT NOT NULL, versions TEXT NOT NULL,
      pending TEXT, configured INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS incomplete ON batches(id) WHERE pending IS NOT NULL;
  `);
  const read = db.prepare("SELECT * FROM batches WHERE id=?");
  const confirm = db.prepare(`UPDATE batches SET configured=configured | ?,
    pending=CASE WHEN (configured | ?) = ? THEN NULL ELSE pending END WHERE id=?`);
  return {
    close: () => db.close(),
    // Record the approved request before touching the first project. Persist
    // only normalized task fields, never client-supplied extras or auth data.
    admit(id, tasks, plans, rootFor) {
      const signature = digest(
        JSON.stringify(
          plans.map(({ project, def }) => [project, rootFor(project), def]),
        ),
      );
      const versions = plans.map((p) => p.profile.quality.version);
      const saved = read.get(id);
      if (saved && saved.signature !== signature)
        throw Error(
          "Batch ID already used for a different request or project root.",
        );
      if (!saved) {
        const pending = tasks.map((t, index) => ({
          ...(plans[index].profile.recovery
            ? { reviewedProfile: versions[index] }
            : {}),
          project: t.project,
          create: t.create === true,
          goal: t.goal.trim(),
          steps: t.steps.map(normalizeStep),
        }));
        db.prepare(
          "INSERT INTO batches(id,signature,versions,pending) VALUES(?,?,?,?)",
        ).run(id, signature, JSON.stringify(versions), JSON.stringify(pending));
      }
      const original = saved ? JSON.parse(saved.versions) : versions;
      return {
        configured: (index) => !!(saved?.configured & (1 << index)),
        changed: (index) => original[index] !== versions[index],
        confirm: (index) =>
          confirm.run(1 << index, 1 << index, (1 << plans.length) - 1, id),
      };
    },
    retry(id) {
      const pending = read.get(id)?.pending;
      if (!pending)
        throw Error("No incomplete batch. Review the project DAGs.");
      return JSON.parse(pending);
    },
    list() {
      return db
        .prepare(
          "SELECT id,pending FROM batches WHERE pending IS NOT NULL ORDER BY rowid DESC LIMIT 10",
        )
        .all()
        .map(({ id, pending }) => ({
          id,
          items: JSON.parse(pending).map(({ project, goal }, index) => ({
            project,
            workflowId: "wk-" + id + "-" + index,
            title: goal.slice(0, 100),
          })),
        }));
    },
  };
}
