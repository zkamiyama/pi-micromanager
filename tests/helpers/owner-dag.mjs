import assert from "node:assert/strict";
import { applyAction, newWorkflow } from "../../dist/core/workflow.js";

const at = "2026-12-22T00:00:00Z";
const gates = ["completed", "qc_finalized", "qc_passed", "integrated"];
const original = "editor",
  other = "editor-alt-2";
function graph(gate, kind = "implementation") {
  const role = { implementation: "implementer", diagnosis: "reviewer", synthesis: "planner" };
  return newWorkflow(
    {
      id: "publish",
      title: "Publish",
      maxQcRounds: 1,
      maxParallelByRole: { implementer: 1, planner: 1, reviewer: 1, architect: 1 },
      tasks: [
        { id: original, title: "Edit", kind: "implementation", role: "implementer", dependsOn: [] },
        { id: "child", title: "Check", kind, role: role[kind], dependsOn: [{ taskId: original, gate }] },
      ],
    },
    at,
  );
}
const act = (g, type, fields) => JSON.parse(JSON.stringify(applyAction(g, { type, ...fields }, at)));
const compare = (g, attemptLimit = 1) =>
  act(g, "compare_future", {
    source: "home",
    reason: "Check both designs",
    target: original,
    approaches: ["text", "visual"],
    attemptLimit,
  });
const choose = (g, winner) => {
  const { runId, headSha } = g.tasks[winner].lastQc;
  return act(g, "adopt_future", {
    source: "home",
    target: original,
    winner,
    runId,
    headSha,
    reason: "Verified",
  });
};
function review(g, taskId, verdict) {
  const proof = { taskId, headSha: (taskId === original ? "a" : "b").repeat(40), criteriaRevision: 1 };
  g = act(g, "start", { taskId });
  g = act(g, "implementation_finished", { ...proof, testsPassed: true });
  return act(g, "qc_finalized", { ...proof, attempt: 1, runId: "qc-" + taskId + "-1", verdict });
}
function held(g, id, verdict) {
  g = act(g, "request_intervention", {
    targetTaskId: id,
    interventionId: "check",
    afterQcRunId: "next",
    instruction: "Investigate the next QC before proceeding.",
  });
  g = act(g, "plan_intervention", {
    interventionId: "check",
    rationale: "Review the failing checks independently.",
    agents: [{ id: "audit", title: "Investigate", role: "architect", model: "audit" }],
  });
  g = review(g, id, verdict);
  assert.equal(g.tasks["diag-check-audit"].status, "ready");
  for (const taskId of ["diag-check-audit", "synthesis-check"])
    g = act(act(g, "start", { taskId }), "complete", { taskId });
  return g;
}
const snapshot = (workflow) => ({
  workflow,
  // Ordinary one-round fixtures lack QC room but still have a writer attempt.
  auto: { enabled: false, config: { maxAttempts: workflow.contests?.[0]?.attemptLimit ?? 2 } },
  approvals: [],
  canExtend: true,
  diagnoses: [{ amendment: "check", runId: "task-synthesis-check-1", summary: "Keep the other candidate." }],
});
const close = (g) => act(g, "resume_after_diagnosis", { amendmentId: "check", decision: "close_failed" });

export { at, gates, original, other, graph, act, compare, choose, review, held, snapshot, close };
