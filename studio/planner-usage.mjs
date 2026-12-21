/** A workspace plan can cover several projects, or never start any. Record
 * each Pi call once in the workspace, outside all workflow budgets. */
import { randomUUID } from "node:crypto";
import { chmodSync, lstatSync } from "node:fs";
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
