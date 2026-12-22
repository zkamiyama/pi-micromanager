import { workflowActivity } from "./workspace-state.js";

// Project only the columns the widgets display. In particular, never copy
// sessions, command arguments, permission targets or raw activity into rows.
const counts = () => ({
  total: 0,
  done: 0,
  running: 0,
  waiting: 0,
  queued: 0,
  stopping: 0,
  pending: 0,
  blocked: 0,
});

// See hasCurrentPass and heldReviewMatches. A rework can exhaust its cascade
// before a new attempt increments the counter. Index amendments once per DAG.
function supersededPasses(workflow) {
  const completed = new Set();
  const invalid = new Set();
  for (const {
    targetTaskId: id,
    afterQcRunId,
    status,
  } of workflow.amendments ?? []) {
    const task = workflow.tasks[id];
    if (!task?.lastQc || task.lastQc.runId !== afterQcRunId) continue;
    if (task.cascade && completed.has(id)) invalid.add(id);
    if (status === "completed") {
      completed.add(id);
      if (task.status === "held") invalid.add(id);
    }
  }
  return invalid;
}

function currentVerdict(task, attempt, winner, superseded) {
  const qc = task.lastQc;
  if (!attempt || qc?.attempt !== attempt) return null;
  if (winner && (qc.runId !== winner.runId || qc.headSha !== winner.headSha))
    return null;
  if (qc.verdict === "fail" || qc.verdict === "inconclusive") return qc.verdict;
  if (
    qc.verdict !== "pass" ||
    superseded ||
    !["held", "passed", "integrated"].includes(task.status)
  )
    return null;
  return "pass";
}

function collect(data, scope, details) {
  const workflow = data.workflow;
  const result = counts();
  const { archived: excluded, active, unanswered, queued, stopping } = workflowActivity(data);
  result.waiting = unanswered;
  result.queued = queued;
  result.stopping = stopping;
  const alternatives = new Map();
  for (const contest of workflow.contests ?? []) {
    for (const { id } of contest.candidates) {
      if (!excluded.has(id)) alternatives.set(id, contest.winner);
    }
  }
  const superseded = supersededPasses(workflow);
  for (const [taskId, task] of Object.entries(workflow.tasks)) {
    if (excluded.has(taskId)) continue;
    result.total++;
    if (["blocked", "held", "needs_human"].includes(task.status))
      result.blocked++;
    if (task.spec.kind !== "implementation") {
      if (task.status === "done") result.done++;
      continue;
    }
    const attempt =
      Number.isSafeInteger(task.attempts) && task.attempts >= 0
        ? task.attempts
        : null;
    const winner = alternatives.get(taskId);
    const verdict = currentVerdict(
      task,
      attempt,
      winner,
      superseded.has(taskId),
    );
    if (
      verdict === "pass" &&
      task.status !== "held" &&
      (winner || !alternatives.has(taskId))
    )
      result.done++;
    details?.qc.push({
      ...scope,
      taskId,
      title: task.spec.title,
      attempt,
      verdict,
    });
  }
  // The permission ledger resolves stale requests against the current revision.
  for (const approval of data.approvals ?? [])
    if (approval.state === "pending") result.pending++;
  for (const { phase, taskId, seat } of active) {
    result.running++;
    details?.agents.push({ ...scope, taskId, seat, phase });
  }
  return result;
}

// Ordinary chat can show the workspace summary. An update or a follow-up
// belongs to its original project AND workflow, even after a project switch.
export function overviewRows(projects, { project, workflowId } = {}) {
  const rows = { projects: [], workflows: [], qc: [], agents: [] };
  for (const { id, tasks } of projects) {
    const selected = id === project;
    if (workflowId && !selected) continue;
    const summary = { project: id, workflows: 0, ...counts() };
    for (const data of tasks) {
      const definition = data.workflow.definition;
      if (workflowId && definition.id !== workflowId) continue;
      const scope = { project: id, workflowId: definition.id };
      const totals = collect(data, scope, selected ? rows : null);
      summary.workflows++;
      for (const field of Object.keys(totals)) summary[field] += totals[field];
      if (selected)
        rows.workflows.push({
          ...scope,
          title: definition.title,
          ...totals,
          status: data.status ?? null,
        });
    }
    if (!workflowId || summary.workflows) rows.projects.push(summary);
  }
  return rows;
}
