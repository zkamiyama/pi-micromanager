// A session can be alive while the worker has returned control to its owner.
// Project only events from this workflow. A task ID alone is not a run ID.
export function workflowActivity(data) {
  const archived = new Set(data.workflow.retiredTaskIds);
  for (const { candidates, winner } of data.workflow.contests ?? []) {
    if (winner)
      for (const { id } of candidates) if (winner.id !== id) archived.add(id);
  }
  const questions = (data.home?.posts ?? []).filter(
    (post) => post.kind === "clarification" && !archived.has(post.taskId),
  );
  const waiting = new Set(questions.map((post) => post.runId).filter(Boolean));
  const active = (data.runs ?? []).filter(
    (r) =>
      r.phase === "running" && !archived.has(r.taskId) && !waiting.has(r.runId),
  );
  return { archived, questions, waiting, active };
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
