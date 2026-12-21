import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { automationScope } from "../dist/automation/ledger.js";

// The registry defines the population. Keep the left joins even when receipts
// are missing. Each ledger table has one row per scope, workflow and run.
// Project only outcome fields, never the prompt, model report or activity text.
const history = `
  WITH sealed AS (
    SELECT r.seat, r.task_id, r.run_id, r.workflow_id, r.workspace_id,
           CASE WHEN json_valid(l.job_json) THEN l.job_json END AS job,
           CASE WHEN json_valid(p.action_json) THEN p.action_json END AS action,
           e.kind AS evidenceKind
    FROM execution_runs r
    LEFT JOIN ledger.autopilot_launches l
      ON l.scope = :scope AND l.workflow_id = r.workflow_id AND l.run_id = r.run_id
    LEFT JOIN ledger.autopilot_prepared p
      ON p.scope = :scope AND p.workflow_id = r.workflow_id AND p.run_id = r.run_id
      AND p.session_id = r.session_id
    LEFT JOIN ledger.autopilot_evidence e
      ON e.scope = :scope AND e.workflow_id = r.workflow_id AND e.run_id = r.run_id
      AND e.session_id = r.session_id AND e.ref = r.evidence_ref
      AND e.kind = p.kind AND e.text = p.details
    WHERE r.project_id = :project AND r.orchestra_workspace_id = :workspace
      AND r.phase = 'sealed' AND r.seat IN ('implementer', 'qc')
  )
  SELECT seat, job ->> '$.kind' AS kind,
         CASE WHEN job ->> '$.seat' = seat AND job ->> '$.taskId' = task_id
                   AND job ->> '$.workspaceId' = workspace_id
                   AND job ->> '$.projectId' = :project
                   AND job ->> '$.orchestraWorkspaceId' = :workspace
                   AND job ->> '$.workflowId' = workflow_id AND job ->> '$.runId' = run_id
              THEN job ->> '$.contract.version' END AS version,
         CASE WHEN action ->> '$.taskId' = task_id AND evidenceKind = 'implementation'
                   AND action ->> '$.type' = 'implementation_finished'
              THEN json_type(action, '$.testsPassed') END AS tested,
         CASE WHEN action ->> '$.taskId' = task_id AND evidenceKind = 'qc'
                   AND action ->> '$.type' = 'qc_finalized'
                   AND action ->> '$.runId' = run_id
                   AND action ->> '$.headSha' = job ->> '$.headSha'
              THEN action ->> '$.verdict' END AS verdict
  FROM sealed`;

// Run only when the owner requests history. Memory scales with the number of
// profile versions, independently of the bounded live view and event retention.
export function qualityHistory(dataDirectory, project, workspace) {
  const db = new DatabaseSync(join(dataDirectory, "agents.sqlite"), {
    readOnly: true,
    allowExtension: false,
  });
  try {
    db.exec("PRAGMA query_only = ON");
    db.prepare("ATTACH DATABASE ? AS ledger").run(
      join(dataDirectory, "autopilot.sqlite"),
    );
    const rows = new Map();
    const scope = automationScope(project, workspace);
    for (const run of db
      .prepare(history)
      .iterate({ project, workspace, scope })) {
      // A diagnosis may occupy a QC seat without reviewing a patch.
      if (run.kind === "diagnosis") continue;
      const writer = run.seat === "implementer";
      const kind = writer ? "implementation" : "qc";
      const version =
        run.kind === kind &&
        typeof run.version === "string" &&
        /^[a-f0-9]{64}$/.test(run.version)
          ? run.version
          : null;
      const row = rows.get(version) ?? {
        version,
        attempts: 0,
        green: 0,
        missingTests: 0,
        reviews: 0,
        passed: 0,
        inconclusive: 0,
        missingReviews: 0,
      };
      if (writer) {
        row.attempts++;
        if (run.tested === "true") row.green++;
        else if (run.tested !== "false") row.missingTests++;
      } else {
        row.reviews++;
        if (run.verdict === "pass") row.passed++;
        else if (run.verdict === "inconclusive") row.inconclusive++;
        else if (run.verdict !== "fail") row.missingReviews++;
      }
      rows.set(version, row);
    }
    return [...rows.values()].sort((a, b) =>
      (a.version ?? "").localeCompare(b.version ?? ""),
    );
  } finally {
    db.close();
  }
}
