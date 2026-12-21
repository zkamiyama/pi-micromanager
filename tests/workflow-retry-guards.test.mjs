import assert from "node:assert/strict";
import test from "node:test";
import { applyAction, newWorkflow } from "../dist/core/workflow.js";
import { canPropagate } from "../dist/core/future-plan.js";
import { validateExecutionPlan } from "../dist/automation/admission.js";

const at = "2026-12-01T00:00:00Z";
const task = (id, dependsOn = []) => ({
  id,
  title: id,
  role: "implementer",
  kind: "implementation",
  dependsOn,
});
const graph = (gates = ["qc_passed"], maxQcRounds = 6) =>
  newWorkflow(
    {
      id: "retry",
      title: "Retry",
      maxQcRounds,
      maxParallelByRole: {
        implementer: 2,
        reviewer: 1,
        architect: 1,
        planner: 1,
      },
      tasks: [
        task("parent"),
        task(
          "child",
          gates.map((gate) => ({ taskId: "parent", gate })),
        ),
      ],
    },
    at,
  );
const cascade = { limit: 3, ceiling: 6, fingerprint: "a".repeat(64) };
const act = (g, type, fields) => applyAction(g, { type, ...fields }, at);
const request = {
  targetTaskId: "parent",
  interventionId: "inspect",
  afterQcRunId: "next",
  instruction: "Investigate the review",
};
const agents = [
  { id: "one", model: "model", title: "Check", role: "reviewer" },
];
function build(g, taskId, testsPassed, policy) {
  const running = act(g, "start", { taskId, cascade: policy });
  return act(running, "implementation_finished", {
    taskId,
    testsPassed,
    headSha: String(running.tasks[taskId].attempts).repeat(40),
    criteriaRevision: g.revision,
  });
}
function review(g, taskId, verdict = "pass") {
  const work = g.tasks[taskId].pendingWork;
  return act(g, "qc_finalized", {
    taskId,
    verdict,
    ...work,
    runId: "qc-" + taskId + "-" + work.attempt,
  });
}
function reworkAfterPass(decision = "rework") {
  let g = graph();
  for (const success of [false, false, true])
    g = build(g, "parent", success, cascade);
  g = act(g, "arm_diagnosis", {
    targetTaskId: "parent",
    amendmentId: "first",
    afterQcRunId: "next",
    agents,
  });
  g = review(g, "parent");
  for (const taskId of ["diag-first-one", "synthesis-first"])
    g = act(act(g, "start", { taskId }), "complete", { taskId });
  return act(g, "resume_after_diagnosis", { amendmentId: "first", decision });
}
test("a cascade stop cannot turn a superseded PASS into approval after rework", () => {
  let g = reworkAfterPass();
  assert.equal(g.tasks.parent.status, "needs_human");
  assert.throws(() => act(g, "request_intervention", request), {
    code: "qc_mismatch",
  });
  g = act(g, "resolve_cascade", { taskId: "parent", decision: "reset-all" });
  g = build(g, "parent", false, cascade);
  assert.equal(g.tasks.parent.attempts, 4);
  assert.equal(g.tasks.parent.lastQc.attempt, 3);
  for (const afterQcRunId of ["next", "qc-parent-3"])
    assert.throws(
      () => act(g, "request_intervention", { ...request, afterQcRunId }),
      { code: "qc_mismatch" },
    );
  assert.equal(g.tasks.child.status, "blocked");
  g = act(g, "resolve_cascade", { taskId: "parent", decision: "continue" });
  g = review(build(g, "parent", true, cascade), "parent");
  assert.equal(g.tasks.parent.lastQc.attempt, 5);
  assert.equal(g.tasks.child.status, "ready");
});

test("restoring an old planning hold cannot release a stale QC result", () => {
  const stopped = act(reworkAfterPass(), "resolve_cascade", {
    taskId: "parent",
    decision: "continue",
  });
  const g = build(stopped, "parent", false, cascade);
  // Simulate a saved hold accepted before current-attempt validation.
  g.tasks.parent.status = "held";
  g.amendments.push({
    id: "inspect",
    targetTaskId: "parent",
    status: "planning",
    agents: [],
    afterQcRunId: "qc-parent-3",
    instruction: request.instruction,
  });
  assert.throws(
    () =>
      act(g, "plan_intervention", {
        interventionId: "inspect",
        agents,
        rationale: "Inspect",
      }),
    { code: "qc_mismatch" },
  );
  const cancelled = act(g, "cancel_amendment", { amendmentId: "inspect" });
  assert.equal(cancelled.tasks.parent.status, "needs_human");
  assert.equal(cancelled.tasks.child.status, "blocked");
  assert.deepEqual(cancelled.tasks.parent.lastQc, g.tasks.parent.lastQc);
});

test("a restored pass from another attempt cannot feed integration or a new child", () => {
  let g = graph();
  for (const id of ["parent", "child"]) g = review(build(g, id, true), id);
  const final = act(g, "prepare_final_integration");
  g.tasks.parent.attempts++;
  assert.equal(canPropagate(g, "parent"), false);
  assert.throws(() => act(g, "integrate", { taskId: "parent" }));
  assert.throws(() => act(g, "prepare_final_integration"), {
    code: "finalization_blocked",
  });
  assert.throws(() => validateExecutionPlan(g, { maxAttempts: 6 }), {
    code: "stale_qc",
  });
  final.tasks.parent.attempts++;
  assert.throws(() => act(final, "start", { taskId: "mm-final-integration" }), {
    code: "blocked",
  });
});

const compare = {
  source: "home",
  target: "parent",
  approaches: ["one", "two"],
  attemptLimit: 1,
  reason: "Compare implementations",
};
test("an exhausted comparison cannot spend another attempt or reserve a nonexistent review", () => {
  const g = build(act(graph(), "compare_future", compare), "parent", false);
  assert.throws(() => act(g, "start", { taskId: "parent" }), {
    code: "budget_exhausted",
  });
  assert.throws(() => act(g, "request_intervention", request), {
    code: "budget_exhausted",
  });
});

test("a failed alternative cannot hold an already selected branch", () => {
  let g = act(graph(["qc_passed"], 1), "compare_future", compare);
  g = review(build(g, "parent", true), "parent", "fail");
  const winner = "parent-alt-2";
  g = review(build(g, winner, true), winner);
  g = act(g, "adopt_future", {
    source: "home",
    target: "parent",
    winner,
    runId: g.tasks[winner].lastQc.runId,
    headSha: g.tasks[winner].lastQc.headSha,
    reason: "Verified alternative",
  });
  assert.throws(() => act(g, "request_intervention", request), {
    code: "sidelined",
  });
  assert.throws(
    () =>
      act(g, "extend_qc_budget", {
        taskId: "parent",
        maxRounds: 2,
        reason: "Extra review",
      }),
    { code: "sidelined" },
  );
  assert.equal(g.tasks.child.status, "ready");
});

test("selecting either candidate preserves a completed diagnosis of the original", () => {
  let g = act(graph(), "compare_future", compare);
  g = act(g, "request_intervention", request);
  g = review(build(g, "parent", true), "parent");
  g = act(g, "plan_intervention", {
    interventionId: "inspect",
    agents,
    rationale: "Check the original",
  });
  for (const taskId of ["diag-inspect-one", "synthesis-inspect"])
    g = act(act(g, "start", { taskId }), "complete", { taskId });
  g = act(g, "resume_after_diagnosis", {
    amendmentId: "inspect",
    decision: "accept_pass",
  });
  g = review(build(g, "parent-alt-2", true), "parent-alt-2");
  const restored = JSON.parse(JSON.stringify(g));
  for (const winner of ["parent", "parent-alt-2"]) {
    const { runId, headSha } = restored.tasks[winner].lastQc;
    const selected = act(restored, "adopt_future", {
      source: "home",
      target: "parent",
      winner,
      runId,
      headSha,
      reason: "Verified result",
    });
    assert.equal(selected.tasks.child.status, "ready");
    assert.deepEqual(selected.tasks.child.spec.dependsOn, [
      { taskId: winner, gate: "qc_passed" },
    ]);
    assert.deepEqual(
      selected.tasks["diag-inspect-one"],
      g.tasks["diag-inspect-one"],
    );
    assert.deepEqual(
      selected.changes.at(-1).after.map((t) => t.id),
      ["child"],
    );
  }
});

test("rewiring repeated prerequisites keeps the strictest integration gate in either order", () => {
  for (const gates of [
    ["qc_passed", "integrated"],
    ["integrated", "qc_passed"],
  ]) {
    const changed = act(graph(gates), "revise_future", {
      source: "home",
      plan: {
        reason: "Deduplicate",
        add: [],
        remove: [],
        rewire: [{ id: "child", after: ["parent"] }],
      },
    });
    const reviewed = review(build(changed, "parent", true), "parent");
    assert.equal(reviewed.tasks.child.status, "blocked");
    assert.equal(
      act(reviewed, "integrate", { taskId: "parent" }).tasks.child.status,
      "ready",
    );
  }
});

test("a qc_finalized gate closes when its parent starts a fresh attempt", () => {
  const failed = review(
    build(graph(["qc_finalized"]), "parent", true),
    "parent",
    "fail",
  );
  assert.equal(failed.tasks.child.status, "ready");
  const retry = build(failed, "parent", true);
  assert.equal(retry.tasks.child.status, "blocked");
  assert.equal(review(retry, "parent").tasks.child.status, "ready");
});

test("legacy stopped cascades distinguish an accepted pass from a later cancelled hold on that same review", () => {
  const accepted = reworkAfterPass("accept_pass");
  assert.equal(canPropagate(accepted, "parent"), true);
  assert.equal(
    act(accepted, "integrate", { taskId: "parent" }).tasks.parent.status,
    "integrated",
  );
  const stale = reworkAfterPass();
  stale.tasks.parent.status = "passed";
  stale.amendments.push({
    id: "inspect",
    targetTaskId: "parent",
    status: "cancelled",
    agents: [],
    afterQcRunId: "qc-parent-3",
    instruction: request.instruction,
  });
  stale.events = [];
  assert.equal(canPropagate(stale, "parent"), false);
  assert.throws(() => act(stale, "integrate", { taskId: "parent" }), {
    code: "stale_qc",
  });
  assert.throws(() => validateExecutionPlan(stale, { maxAttempts: 6 }), {
    code: "stale_qc",
  });
});
