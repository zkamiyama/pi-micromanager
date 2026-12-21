/** A workspace plan can cover several projects, or never start any. Record
 * each Pi call once in the workspace, outside all workflow budgets. */
import { randomUUID } from "node:crypto";
import { chmodSync, lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { installUsage, reserveUsage } from "../dist/security/model-usage.js";

export function beginPlannerUsage(state, provider, model, seat = "planner") {
  const file = join(state, "planner-usage.sqlite");
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1))
    throw Error("Unsafe planner usage database");
  const db = new DatabaseSync(file);
  try {
    chmodSync(file, 0o600);
    db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL");
    installUsage(db);
    // Commit before starting the call. A disconnect remains unmeasured.
    const record = reserveUsage(db, randomUUID(), 1, {
      projectId: "",
      orchestraWorkspaceId: "",
      workflowId: "",
      kind: "studio-routing",
      seat,
      provider,
      model,
    });
    return { record, close: () => db.close() };
  } catch (e) {
    db.close();
    throw e;
  }
}

// Plans can span projects. Return workspace counts separately and never
// attribute routing to a project budget or infer prices for missing replies.
export function routingUsage(state) {
  const file = join(state, "planner-usage.sqlite");
  try {
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return { home: 0, planner: 0, estimatedUsd: null };
    if (!stat.isFile() || stat.nlink !== 1 || realpathSync(file) !== file)
      return null;
    const db = new DatabaseSync(file, {
      readOnly: true,
      allowExtension: false,
    });
    try {
      return {
        ...db
          .prepare(
            `
        SELECT count(*) FILTER (WHERE seat = 'home') AS home,
               count(*) FILTER (WHERE seat = 'planner') AS planner,
               CASE WHEN count(usd) = count(*) THEN sum(usd) END AS estimatedUsd
          FROM model_usage WHERE kind = 'studio-routing'
      `,
          )
          .get(),
      };
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}
