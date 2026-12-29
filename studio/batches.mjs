import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { digest } from "../dist/automation/quality.js";
import { admissionCount, launchDiagnostics, launchOutcome } from "./launch-diagnostics.mjs";
import { normalizeStep } from "./profiles.mjs";

export class UnconfirmedLaunchReceipt extends Error {}

function requestId(id) {
  if (
    typeof id !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      id,
    )
  )
    throw Error("Invalid Home request ID");
  return id;
}

// Save only the launch facts. Neither the conversation nor provider/host
// errors belong in a second durable store.
function planReceipt({ batch, launch }) {
  if (!launch) return {};
  return {
    batch,
    launch: {
      results: launch.results.map(({ project, workflowId, started }) => ({
        project,
        workflowId,
        started,
        ...(!started ? { error: "Check the inbox for launch status." } : {}),
      })),
    },
  };
}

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
    CREATE TABLE IF NOT EXISTS planning_drafts (
      fingerprint TEXT PRIMARY KEY, request TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS submitted_drafts (
      fingerprint TEXT PRIMARY KEY, batch TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS home_requests (
      id TEXT PRIMARY KEY, signature TEXT NOT NULL, receipt TEXT
    );
  `);
  const active = new Map();
  const diagnostics = launchDiagnostics(db, active);
  let closed = false;
  const planning = db.prepare(
    "SELECT request FROM planning_drafts WHERE fingerprint=?",
  );
  const release = db.prepare(
    "DELETE FROM planning_drafts WHERE fingerprint=? AND request=?",
  );
  function conflict(request) {
    return Error(
      active.has(request)
        ? "Draft already being planned. Check the inbox for the result."
        : "Draft already submitted with uncertain status. Check the inbox before editing and saving a new request.",
    );
  }
  function atomic(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  const find = db.prepare("SELECT * FROM home_requests WHERE id=?");
  const admission = db.prepare("SELECT versions FROM batches WHERE id=?");
  function replay(id, saved) {
    // On replay there are no original task bodies to compare. Require all
    // admitted destinations before projecting success on *any* read path.
    if (saved.launch && !launchOutcome(id, admissionCount(admission.get("b" + id)?.versions), saved))
      throw new UnconfirmedLaunchReceipt("Incomplete launch receipt. Check the original request.");
    return {
      ...saved,
      requestId: id,
      replayed: true,
      tasks: [],
      message: saved.launch
        ? "Original launch receipt. No new work was started."
        : "The original request completed without launching work.",
    };
  }
  function receipt(id) {
    const row = find.get(requestId(id));
    if (!row) return { received: false };
    // A status lookup can originate in a different conversation. Wait for
    // settlement, then expose the same launch facts as a later lookup.
    const interrupted = () => {
      throw Error("Request interrupted. Check the inbox before starting new work.");
    };
    if (active.has(id))
      return active.get(id).then(plan => replay(id, planReceipt(plan)), interrupted);
    if (!row.receipt) return interrupted();
    return replay(id, JSON.parse(row.receipt));
  }
  const read = db.prepare("SELECT * FROM batches WHERE id=?");
  const confirm = db.prepare(`UPDATE batches SET configured=configured | ?,
    pending=CASE WHEN (configured | ?) = ? THEN NULL ELSE pending END WHERE id=?`);
  return {
    close: () => {
      closed = true;
      db.close();
    },
    receipt,
    diagnostics: diagnostics.read,
    // An owner can start a preview later. Store only the resulting launch
    // facts under the already claimed request. Never replace a prior result.
    recordReviewed(id, launch) {
      const batch = "b" + requestId(id);
      if (!read.get(batch) || db.prepare(
        "UPDATE home_requests SET receipt=? WHERE id=? AND receipt='{}'",
      ).run(JSON.stringify(planReceipt({ batch, launch })), id).changes !== 1)
        throw Error("Review receipt unavailable");
    },
    submitted: (fingerprint) =>
      !!db
        .prepare("SELECT 1 FROM submitted_drafts WHERE fingerprint=?")
        .get(fingerprint),
    // Claim the ID in a committed write before either model can be called.
    // A crash leaves a durable claim. Never guess that it is safe to replan.
    async planOnce(input, run, draft, coding = false) {
      const id = requestId(input.requestId);
      const signature = digest(
        JSON.stringify(
          Object.keys(input)
            .sort()
            .map((key) => [key, input[key]]),
        ),
      );
      // Bind the revision and request atomically before dispatch. A racing
      // tab can choose another request ID, even after an interrupted restart.
      const inserted = atomic(() => {
        const claim = db
          .prepare(
            "INSERT OR IGNORE INTO home_requests(id,signature) VALUES(?,?)",
          )
          .run(id, signature);
        if (draft && claim.changes) {
          const prior = planning.get(draft);
          if (prior) throw conflict(prior.request);
          db.prepare(
            "INSERT INTO planning_drafts(fingerprint,request) VALUES(?,?)",
          ).run(draft, id);
        }
        return claim;
      });
      if (!inserted.changes) {
        if (find.get(id).signature !== signature)
          throw Error("Home request ID already used for different input.");
        // An exact retry supplied the complete, matching request.
        return active.get(id) ?? receipt(id);
      }
      // Only the trusted Coding entry point can opt in. Never mutate the
      // original observation on conflict, replay, or status lookup.
      const mark = coding ? diagnostics.observe(id) : undefined;
      mark?.("claimed");
      const pending = Promise.resolve()
        .then(() => run(mark))
        .then(
          (plan) => {
            try {
              return atomic(() => {
                db.prepare("UPDATE home_requests SET receipt=? WHERE id=?").run(
                  JSON.stringify(planReceipt(plan)),
                  id,
                );
                if (draft) release.run(draft, id);
                return plan;
              });
            } catch (error) {
              if (!closed) {
                mark?.("receipt");
                mark?.("failed");
              }
              throw error;
            }
          },
          (error) => {
            // A known rejection permits correction. A closed store simulates
            // interruption and must keep the original claim on disk.
            if (!closed) mark?.("failed", error);
            if (draft && !closed) release.run(draft, id);
            throw error;
          },
        )
        .finally(() => active.delete(id));
      active.set(id, pending);
      return pending;
    },
    // Record the approved request before touching the first project. Persist
    // only normalized task fields, never client-supplied extras or auth data.
    admit(id, tasks, plans, rootFor, sources = [], checkNew) {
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
        // A second tab can use a different request ID for the same saved
        // revision. Bind that revision to exactly one approved batch, even
        // across a crash before the separate drafts store gets cleaned up.
        atomic(() => {
          for (const fingerprint of sources) {
            const pending = planning.get(fingerprint);
            if (pending && "b" + pending.request !== id)
              throw conflict(pending.request);
            const result = db
              .prepare(
                "INSERT OR IGNORE INTO submitted_drafts(fingerprint,batch) VALUES(?,?)",
              )
              .run(fingerprint, id);
            if (!result.changes)
              throw Error(
                "Draft already submitted. Check the inbox for the original launch.",
              );
          }
          // Replays use the original approval. A successful launch may
          // already have created the destination and retired the draft.
          checkNew?.();
          db.prepare(
            "INSERT INTO batches(id,signature,versions,pending) VALUES(?,?,?,?)",
          ).run(
            id,
            signature,
            JSON.stringify(versions),
            JSON.stringify(pending),
          );
        });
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
