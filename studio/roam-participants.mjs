// A read model for a single graph. A launch, role configuration, reminder or
// recovery claim is not evidence that an advisor used a model. An admitted
// request with no recorded reply must not be presented as a successful review.
import { createHash } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { automationScope } from "../dist/automation/ledger.js";
import { publicText } from "../dist/automation/public-evidence.js";
import { adviceKey } from "../dist/security/run-safety.js";
import { workflowActivity } from "../packages/renderer/workspace-state.js";
import { matchesAttempt } from "./roam-activity.mjs";

const size = 128;
const id = (s) => typeof s === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(s);
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const assert = (ok) => {
  if (!ok) throw Error("Participant history unavailable");
};
const hash = (parts) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");

// Read only the minimum identity and result fields. Like qualityHistory, join
// the prepared action and sealed evidence to the *same* run, session and ref.
// Page before joining receipts, independently of the 200-row Studio feed.
const bindings = `SELECT run_id AS key, task_id AS task, seat, phase, provider, model, effort,
    CAST(round(unixepoch(created_at,'subsec')*1000) AS INTEGER) AS at,
    session_id AS session, evidence_ref AS ref, workspace_id AS tree, abort_requested AS stopped,
    request_id LIKE 'auto:%' AS automatic, 0 AS advisor
    FROM execution_runs WHERE project_id=:project AND orchestra_workspace_id=:workspace AND workflow_id=:workflow`;
const consultations = ` UNION ALL SELECT s.key, NULL, m.seat, s.outcome, m.provider, m.model, NULL,
    s.deadline-json_extract(s.limits_json,'$.maxRunMs'), NULL, NULL, NULL, 0, 0, 1
    FROM safety.model_usage m JOIN safety.safety_runs s ON s.key=m.run_key
    WHERE m.project=:project AND m.workspace=:workspace AND m.workflow=:workflow
      AND m.seat IN ('architect','supervisor') AND m.kind='recovery' AND m.ordinal=1
      AND s.fingerprint='advice' AND s.requests>0`;
const results = `WITH page AS (SELECT *, row_number() OVER (PARTITION BY advisor,task,seat ORDER BY at,key) AS sequence
    FROM (RECORDS) ORDER BY at DESC, advisor DESC, key DESC LIMIT 130 OFFSET :offset),
  facts AS (SELECT r.*, CASE WHEN json_valid(p.action_json) THEN p.action_json END AS action,
      CASE WHEN json_valid(l.job_json) THEN l.job_json END AS job, e.kind AS evidence
    FROM page r LEFT JOIN ledger.autopilot_launches l
      ON l.scope=:scope AND l.workflow_id=:workflow AND l.run_id=r.key AND NOT r.advisor
    LEFT JOIN ledger.autopilot_prepared p
      ON p.scope=:scope AND p.workflow_id=:workflow AND p.run_id=r.key AND p.session_id=r.session AND r.phase='sealed'
    LEFT JOIN ledger.autopilot_evidence e
      ON e.scope=:scope AND e.workflow_id=:workflow AND e.run_id=r.key AND e.session_id=r.session
      AND ((e.ref=r.ref AND e.kind=p.kind AND e.text=p.details) OR
           (e.kind='missing-qc' AND (e.ref=r.ref OR (r.phase='settled' AND r.ref IS NULL)))))
  SELECT key, task, seat, phase, provider, model, effort, at, stopped, automatic, advisor, sequence,
    evidence='missing-qc' AS missing,
    CASE WHEN job ->> '$.projectId'=:project AND job ->> '$.orchestraWorkspaceId'=:workspace
      AND job ->> '$.workspaceId'=tree AND job ->> '$.workflowId'=:workflow AND job ->> '$.taskId'=task
      AND job ->> '$.runId'=key AND job ->> '$.seat'=seat THEN job ->> '$.kind' END AS kind,
    CASE WHEN action ->> '$.taskId'=task AND evidence='qc' AND action ->> '$.type'='qc_finalized'
      AND action ->> '$.runId'=key AND action ->> '$.headSha'=job ->> '$.headSha' THEN action ->> '$.verdict' END AS verdict,
    CASE WHEN action ->> '$.taskId'=task AND evidence='implementation' AND action ->> '$.type'='implementation_finished'
      THEN json_type(action,'$.testsPassed') END AS tested
    FROM facts ORDER BY at DESC, advisor DESC, key DESC`;

function file(directory, name, optional = false) {
  const path = join(directory, name + ".sqlite");
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (optional && !stat) return;
  assert(stat?.isFile() && stat.nlink === 1 && realpathSync(path) === path);
  return path;
}

// Match by the immutable incident key, not by nearby timestamps, role, or
// ownership of the current slot. Unattributable consultations remain graph-wide.
function links(db, project, workspace, workflow, claim) {
  const map = new Map();
  const scope = {
    projectId: project,
    orchestraWorkspaceId: workspace,
    workflowId: workflow,
  };
  for (const entry of db
    .prepare(
      `SELECT c.id, c.role, c.status, json_extract(e.entry,'$.taskId') AS task
    FROM ledger.recovery_calls c JOIN ledger.recovery_events e ON e.scope=c.scope AND e.token=c.id
    WHERE c.scope=? AND json_extract(e.entry,'$.event')='review' AND json_extract(e.entry,'$.role')=c.role`,
    )
    .iterate(JSON.stringify([project, workspace, workflow]))) {
    map.set(adviceKey(scope, entry.id), entry);
  }
  for (const q of db
    .prepare(
      `SELECT q.id, r.task_id AS task FROM execution_runs r
    JOIN safety.owner_questions q ON r.session_id='durable:'||q.run_key
    WHERE r.project_id=? AND r.orchestra_workspace_id=? AND r.workflow_id=?`,
    )
    .iterate(project, workspace, workflow)) {
    map.set(adviceKey(scope, "clarify-" + q.id), {
      task: q.task,
      role: "supervisor",
    });
  }
  if (claim)
    map.set(adviceKey(scope, "rebuild-" + claim.revision), {
      task: claim.task,
      role: "supervisor",
    });
  return map;
}

export function participantRecords(
  directory,
  project,
  workspace,
  workflow,
  offset,
  claim,
) {
  const ledger = file(directory, "autopilot");
  const safety = file(directory, "run-safety", true);
  const db = new DatabaseSync(file(directory, "agents"), {
    readOnly: true,
    allowExtension: false,
  });
  try {
    db.exec("PRAGMA query_only=ON");
    db.prepare("ATTACH DATABASE ? AS ledger").run(ledger);
    if (safety) db.prepare("ATTACH DATABASE ? AS safety").run(safety);
    db.exec("BEGIN");
    const rows = db
      .prepare(
        results.replace("RECORDS", bindings + (safety ? consultations : "")),
      )
      .all({
        project,
        workspace,
        workflow,
        scope: automationScope(project, workspace),
        offset: Math.max(0, offset - 1),
      });
    if (rows.some((r) => r.advisor)) {
      const byKey = links(db, project, workspace, workflow, claim);
      for (const r of rows) {
        if (!r.advisor) continue;
        const link = byKey.get(r.key);
        if (link?.role === r.seat) {
          r.task = link.task;
          r.decision = link.status;
        }
      }
    }
    return { rows, partial: !safety };
  } finally {
    db.close();
  }
}

const phases = new Set([
  "reserved",
  "created",
  "connected",
  "configured",
  "running",
  "settled",
  "sealed",
  "failed",
  "blocked",
  "uncertain",
]);
function outcome(r, live, workflow, archived) {
  if (r.advisor) {
    if (r.phase === "failed") return "failed";
    if (r.phase !== "completed") return "unconfirmed";
    return ["advise", "pause", "wait", "failed", "stale"].includes(r.decision)
      ? r.decision
      : "replied";
  }
  if (!phases.has(r.phase)) return "uncertain";
  if (r.phase === "running") {
    if (r.stopped) return "stopping";
    const active = live.get(r.key);
    if (
      !active ||
      archived ||
      active.taskId !== r.task ||
      active.seat !== r.seat ||
      (r.automatic && !matchesAttempt(workflow, active))
    )
      return "uncertain";
    return ["waiting", "queued"].includes(active.inputState)
      ? active.inputState
      : active.connected === true
        ? "running"
        : "uncertain";
  }
  if (r.stopped && ["sealed", "settled", "failed"].includes(r.phase))
    return "stopped";
  if (r.missing && r.seat === "qc" && ["settled", "sealed"].includes(r.phase))
    return "missingQc";
  if (r.phase !== "sealed") return r.phase;
  if (
    r.kind === "qc" &&
    r.seat === "qc" &&
    ["pass", "fail", "inconclusive"].includes(r.verdict)
  )
    return r.verdict;
  if (r.kind === "implementation" && r.seat === "implementer") {
    if (r.tested === "true") return "tested";
    if (r.tested === "false") return "testFailed";
  }
  if (
    r.kind === "qc" ||
    r.kind === "implementation" ||
    (r.automatic && !r.kind)
  )
    return "unverified";
  return "sealed";
}

export function participantReader(engine, mode, instance) {
  return async (q) => {
    assert(
      q &&
        Object.keys(q).length === 7 &&
        q.instance === instance &&
        id(q.workflowId) &&
        count(q.revision) &&
        (q.generation === null || count(q.generation)) &&
        count(q.offset) &&
        q.offset % size === 0 &&
        typeof q.previous === "string" &&
        (q.offset ? /^[a-f0-9]{64}$/.test(q.previous) : q.previous === ""),
    );
    const { project, workflowId, revision, generation, offset } = q;
    const host =
      mode === "workspace" && id(project)
        ? engine.activityHost(project)
        : mode === "standalone" && project === publicText(engine.label)
          ? engine
          : undefined;
    assert(host?.participants);
    const active = await host.request("agents.list", { view: "active" });
    const live = new Map(
      active
        .filter((r) => r.workflowId === workflowId && r.phase === "running")
        .map((r) => [r.runId, r]),
    );
    const workflow = await host.request("get", workflowId);
    const auto = await host.request("auto.status", { workflowId });
    assert(
      workflow.definition.id === workflowId &&
        workflow.revision === revision &&
        (auto?.generation ?? null) === generation,
    );
    const { archived } = workflowActivity({ workflow });
    // Exactly one rebuild may be claimed. Its review uses the revision of
    // that claim; older workflows may have aged the event out of the log.
    const claims = workflow.events?.filter((e) => e.type === "claim_rebuild");
    const claim =
      workflow.rebuild &&
      claims?.length === 1 &&
      count(claims[0].revision) &&
      claims[0].revision <= revision
        ? { task: workflow.rebuild.taskId, revision: claims[0].revision }
        : undefined;
    const { rows, partial } = host.participants(workflowId, offset, claim);
    const identity = (r) =>
      hash([
        instance,
        project,
        workflowId,
        revision,
        generation,
        r.advisor,
        r.key,
      ]);
    if (offset)
      assert(rows.length > 1 && identity(rows.shift()) === q.previous);
    const items = rows.slice(0, size).map((r) => {
      assert(
        ["implementer", "qc", "planner", "architect", "supervisor"].includes(
          r.seat,
        ) && count(r.at),
      );
      const hidden =
        archived.has(r.task) || !Object.hasOwn(workflow.tasks, r.task);
      const task = !hidden && id(r.task) ? r.task : null;
      const model = r.model
        ? publicText(
            [r.provider, r.model].filter(Boolean).join("/") +
              (r.effort ? " (" + r.effort + ")" : ""),
            330,
          )
        : "";
      const kind = r.advisor
        ? "consultation"
        : r.kind === "qc" && r.key.startsWith("recheck-")
          ? "recheck"
          : [
                "diagnosis",
                "synthesis",
                "planning",
                "implementation",
                "qc",
              ].includes(r.kind)
            ? r.kind
            : "run";
      return {
        key: identity(r),
        sequence: r.sequence,
        task,
        seat: r.seat,
        kind,
        at: r.at,
        model: model === "[withheld]" ? "" : model,
        status: outcome(r, live, workflow, hidden),
      };
    });
    return { items, more: rows.length > size, partial };
  };
}
