// A session can be alive while the worker has returned control to its owner.
// Project only events from this workflow. A task ID alone is not a run ID.
export function workflowActivity(data) {
  const archived = new Set(data.workflow.retiredTaskIds);
  for (const { candidates, winner } of data.workflow.contests ?? []) {
    if (winner)
      for (const { id } of candidates) if (winner.id !== id) archived.add(id);
  }
  // A delivered question can disappear before the worker is admitted again.
  // The host's parked state also covers delayed delivery and Supervisor replies.
  const live = (data.runs ?? []).filter(
    (r) => r.phase === "running" && !archived.has(r.taskId),
  );
  const paused = new Map();
  for (const r of live) {
    if (r.abortRequested) paused.set(r.runId, "stopping");
    else if (r.inputState === "waiting" || r.inputState === "queued")
      paused.set(r.runId, r.inputState);
  }
  const byQuestion = new Map();
  for (const post of data.home?.posts ?? []) {
    if (post.kind !== "clarification" || archived.has(post.taskId)) continue;
    if (paused.has(post.runId) && paused.get(post.runId) !== "waiting")
      continue;
    const identity = JSON.stringify([
      post.taskId,
      post.runId,
      post.inputId,
      post.question,
    ]);
    byQuestion.set(identity, post);
  }
  const questions = [...byQuestion.values()];
  // Older snapshots only identify the pause through a Home post.
  const pausedTasks = new Map(),
    waiting = new Set();
  for (const q of questions) {
    if (q.runId) {
      paused.set(q.runId, "waiting");
      waiting.add(q.runId);
    }
    pausedTasks.set(q.taskId, "waiting");
  }
  const active = [];
  let unanswered = questions.length,
    queued = 0,
    stopping = 0;
  for (const run of live) {
    const reason = paused.get(run.runId);
    if (!reason) active.push(run);
    else {
      pausedTasks.set(run.taskId, reason);
      if (reason === "waiting" && !waiting.has(run.runId)) {
        waiting.add(run.runId);
        unanswered++;
      }
      if (reason === "queued") queued++;
      if (reason === "stopping") stopping++;
    }
  }
  return {
    archived,
    questions,
    waiting,
    paused,
    pausedTasks,
    unanswered,
    queued,
    stopping,
    active,
  };
}

// The Important filter uses the immutable event kind, never today's DAG state.
export function activityBadge(kind) {
  if (kind === "error") return "error";
  if (kind === "agent_settled" || kind === "model_changed") return "milestone";
  return "routine";
}

// JS lengths use the same UTF-16 units as the server-side validators.
export function excess(text, limit) {
  return Math.max(0, text.length - limit);
}

// The plan parser drops empty lines and validates the remaining lines separately.
export function criteriaIssue(text) {
  const seen = new Set();
  for (const [i, value] of text.split("\n").entries()) {
    const key = value.trim().toLowerCase();
    if (!key) continue;
    if (value.length > 350) return { line: i + 1, excess: excess(value, 350) };
    if (seen.has(key)) return { line: i + 1, duplicate: true };
    seen.add(key);
  }
  return seen.size >= 2 && seen.size <= 6 ? null : { count: seen.size };
}

// An older snapshot can contain an editor state that is no longer listed.
// Keep that state cached for drafts but never offer it as a current target.
export function availableWorkflows(scopes, projects, selected) {
  return projects.flatMap(({ id, tasks }) => {
    if (selected !== undefined && id !== selected) return [];
    return tasks
      .map(({ workflow }) => scopes.get(id + "/" + workflow.definition.id))
      .filter(Boolean);
  });
}

// A successful HTTP exchange is not a receipt for this particular command.
export function commandOutcome(requestId, receipt) {
  if (!requestId || receipt?.requestId !== requestId) return "unconfirmed";
  if (receipt.status === "ok") return "accepted";
  return receipt.status === "failed" ? "failed" : "unconfirmed";
}

export function messageTarget(data, taskId) {
  const { active, pausedTasks } = workflowActivity(data);
  if (pausedTasks.has(taskId)) return;
  const targets = active.filter((r) => r.taskId === taskId);
  if (targets.length === 1 && targets[0].sessionId && targets[0].runId)
    return targets[0];
}

// A role index identifies a menu entry. Two entries with different effort
// settings can still send work and review to the very same model.
export function roleConflict({ models, policies }, selection) {
  const same = (a, b) =>
    models[a].provider === models[b].provider && models[a].model === models[b].model;
  for (const { project, distinctQc, needsSupervisor, overrides } of policies) {
    const { implementer, qc, architect, supervisor } = { ...selection, ...overrides };
    if (distinctQc && same(implementer, qc)) return { project, issue: "qc" };
    if (supervisor !== null && architect === null) return { project, issue: "unassigned" };
    if (supervisor !== null && same(qc, architect)) return { project, issue: "architect" };
    if (needsSupervisor && supervisor === null) return { project, issue: "supervisor" };
  }
  return null;
}

// The host assigns one workflow per submitted position, including already
// configured entries on retry. Do not retire a review on partial results.
// A replay carries only launch facts, so only fresh results can be checked
// against the submitted project list.
export function confirmedLaunch(launch, batch, tasks) {
  const rows = launch?.results;
  const text = v => typeof v === "string" && !!v.trim();
  if (!Array.isArray(rows) || !rows.length || rows.length > 6 ||
      (tasks && rows.length !== tasks.length)) return false;
  return rows.every((row, index) => {
    if (!text(row?.project) || (tasks && row.project !== tasks[index]?.project) ||
        row.workflowId !== "wk-" + batch + "-" + index) return false;
    if (row.started === true) return !row.existing && !row.error;
    if (row.started !== false) return false;
    return row.existing ? row.existing === true && text(row.status) : text(row.error);
  });
}
