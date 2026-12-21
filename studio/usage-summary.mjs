import { lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// One snapshot of attributable Durable calls only. Reservations without a
// reply stay in the denominator. Never send per-run records to the renderer.
const summary = `
  SELECT provider, model, count(*) AS requests, count(input) AS measured,
         count(usd) AS priced,
         CASE WHEN count(input) = count(*) THEN sum(input) END AS input,
         CASE WHEN count(input) = count(*) THEN sum(output) END AS output,
         CASE WHEN count(input) = count(*) THEN sum(cache_read) END AS cacheRead,
         CASE WHEN count(input) = count(*) THEN sum(cache_write) END AS cacheWrite,
         CASE WHEN count(usd) = count(*) THEN sum(usd) END AS estimatedUsd
    FROM model_usage
   WHERE project = :project AND workspace = :workspace
     AND (:workflow IS NULL OR workflow = :workflow)
     AND kind <> 'studio-routing'
   GROUP BY provider, model ORDER BY provider, model`;

export function executionUsage(directory, project, workspace, workflow = null) {
  try {
    const file = join(directory, "run-safety.sqlite");
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || realpathSync(file) !== file)
      throw Error();
    const db = new DatabaseSync(file, {
      readOnly: true,
      allowExtension: false,
    });
    try {
      return db
        .prepare(summary)
        .all({ project, workspace, workflow })
        .map((row) => ({ ...row }));
    } finally {
      db.close();
    }
  } catch {
    throw Error("Execution usage unavailable");
  }
}
