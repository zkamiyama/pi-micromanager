import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { automationScope } from "../dist/automation/ledger.js";
import { digest } from "../dist/automation/quality.js";
import { parseRunReport } from "../dist/automation/report.js";

import {
  publicChecks,
  publicText,
} from "../dist/automation/public-evidence.js";
export { publicChecks, publicText };

function failedChecks(details) {
  const part = details
    .split(" privateDiagnostic=", 1)[0]
    .split(" redactedFailure=")
    .at(1);
  if (!part) return [];
  try {
    const info = JSON.parse(part);
    return [
      ...info.compilerCodes.filter((x) => /^TS[0-9]{4,5}$/.test(x)),
      ...info.failedTests.map((x) => publicText(x.name, 90)),
    ].slice(0, 12);
  } catch {
    return [];
  }
}

// Search every sealed attempt in the mounted project, including those beyond
// the recent-workflow and recent-run lists. Read only the fields used below.
const query = `
SELECT r.workflow_id AS workflowId, r.task_id AS taskId, r.run_id AS runId,
       r.session_id AS session, r.seat, e.created_at AS at, p.kind, p.action_json AS action,
       l.job_json ->> '$.contract.attempt' AS attempt, l.job_json ->> '$.headSha' AS sha,
       case when p.kind='implementation' then p.details end AS diagnostics,
       q.report_json AS report
FROM execution_runs r
JOIN ledger.autopilot_launches l
 ON l.scope=:scope AND l.workflow_id=r.workflow_id AND l.run_id=r.run_id
 AND json_valid(l.job_json)
 AND l.job_json ->> '$.projectId'=:project AND l.job_json ->> '$.orchestraWorkspaceId'=:workspace
 AND l.job_json ->> '$.workspaceId'=r.workspace_id AND l.job_json ->> '$.workflowId'=r.workflow_id
 AND l.job_json ->> '$.taskId'=r.task_id AND l.job_json ->> '$.runId'=r.run_id
 AND l.job_json ->> '$.seat'=r.seat
JOIN ledger.autopilot_prepared p
 ON p.scope=:scope AND p.workflow_id=r.workflow_id AND p.run_id=r.run_id
 AND p.session_id=r.session_id AND p.kind=l.job_json ->> '$.kind'
JOIN ledger.autopilot_evidence e
 ON e.scope=:scope AND e.workflow_id=r.workflow_id AND e.run_id=r.run_id
 AND e.session_id=r.session_id AND e.ref=r.evidence_ref AND e.kind=p.kind AND e.text=p.details
JOIN graph.command_receipts c
 ON c.scope=:graphScope AND c.workflow_id=r.workflow_id AND c.command_id='auto:complete:' || r.run_id
LEFT JOIN ledger.autopilot_reports q
 ON q.scope=:scope AND q.workflow_id=r.workflow_id AND q.run_id=r.run_id AND q.session_id=r.session_id
WHERE r.project_id=:project AND r.orchestra_workspace_id=:workspace
 AND r.phase='sealed' AND r.abort_requested=0 AND substr(r.request_id,1,5)='auto:'
 AND r.seat IN ('implementer','qc')
ORDER BY e.created_at DESC,r.rowid DESC`;

export function searchProject(directory, project, workspace, needle, limit) {
  const db = new DatabaseSync(join(directory, "agents.sqlite"), {
    readOnly: true,
    allowExtension: false,
  });
  try {
    db.exec("PRAGMA query_only=ON");
    db.prepare("ATTACH DATABASE ? AS ledger").run(
      join(directory, "autopilot.sqlite"),
    );
    db.prepare("ATTACH DATABASE ? AS graph").run(
      join(directory, "workflows.sqlite"),
    );
    const scope = automationScope(project, workspace),
      graphScope = project + "\0" + workspace;
    const rows = [];
    for (const r of db
      .prepare(query)
      .iterate({ project, workspace, scope, graphScope })) {
      if (
        r.session !==
        "durable:" +
          digest(JSON.stringify([project, workspace, r.workflowId, r.runId]))
      )
        continue;
      let a, review;
      try {
        a = JSON.parse(r.action);
        if (r.report) review = parseRunReport(JSON.parse(r.report));
      } catch {
        continue;
      }
      if (
        !a ||
        a.taskId !== r.taskId ||
        !Number.isSafeInteger(r.attempt) ||
        r.attempt < 1 ||
        !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(a.headSha)
      )
        continue;
      const row = {
        workflowId: r.workflowId,
        taskId: r.taskId,
        runId: r.runId,
        attempt: r.attempt,
        at: r.at,
        headSha: a.headSha,
        kind: r.kind,
      };
      if (
        r.seat === "qc" &&
        r.kind === "qc" &&
        a.type === "qc_finalized" &&
        a.runId === r.runId &&
        a.headSha === r.sha &&
        a.attempt === r.attempt &&
        review?.kind === "qc" &&
        review.runId === r.runId
      ) {
        Object.assign(row, {
          outcome: a.verdict,
          review: review.verdict,
          summary: publicText(review.summary),
          checks: publicChecks(review.checks),
          counterexample: publicText(review.counterexample ?? ""),
        });
      } else if (
        r.seat === "implementer" &&
        r.kind === "implementation" &&
        a.type === "implementation_finished" &&
        a.testsPassed === false
      ) {
        Object.assign(row, {
          outcome: "fail",
          summary: "Host checks failed",
          failures: failedChecks(r.diagnostics),
        });
      } else continue;
      const searchable = [
        row.workflowId,
        row.taskId,
        row.runId,
        row.kind,
        row.outcome,
        row.summary,
        row.counterexample,
        ...(row.failures ?? []),
        ...(row.checks ?? []).flatMap((x) => [x.file, x.evidence]),
      ];
      if (searchable.some((value) => value?.toLowerCase().includes(needle))) rows.push(row);
      if (rows.length >= limit) break;
    }
    return rows;
  } finally {
    db.close();
  }
}

// Bound the payload while keeping the reason each public result matched.
// Never send a raw search query: it can contain private owner input.
export function evidenceExcerpt(rows, needle) {
  const matches = (s) => !!s && s.toLowerCase().includes(needle);
  const first = (list, limit, hit) =>
    list?.toSorted((a, b) => Number(hit(b)) - Number(hit(a))).slice(0, limit);
  return rows.slice(0, 6).map((row) => ({
    project: row.project,
    workflowId: row.workflowId,
    taskId: row.taskId,
    runId: row.runId,
    headSha: row.headSha,
    attempt: row.attempt,
    kind: row.kind,
    outcome: row.outcome,
    summary: row.summary,
    checks: first(row.checks, 2, (c) => matches(c.file) || matches(c.evidence)),
    failures: first(row.failures, 3, matches),
    ...(matches(row.counterexample) ? { counterexample: row.counterexample } : {}),
  }));
}

export function searchWorkspace(hosts, { query, project }) {
  if (
    typeof query !== "string" ||
    !query.trim() ||
    query.length > 120 ||
    query.includes("\0")
  )
    throw Error("Use 1–120 characters to search evidence");
  if (project && !hosts.has(project)) throw Error("Project unavailable");
  const needle = query.trim().toLowerCase();
  const matches = [];
  for (const [id, h] of hosts)
    if (!project || project === id) {
      for (const row of h.search(
        id.toLowerCase().includes(needle) ? "" : needle,
        31,
      ))
        matches.push({ project: id, ...row });
    }
  matches.sort((a, b) => b.at.localeCompare(a.at));
  const excerpt = evidenceExcerpt(matches, needle);
  return {
    rows: matches.slice(0, 30),
    more: matches.length > 30,
    excerpt,
    evidenceDigest: digest(JSON.stringify(excerpt)),
  };
}
