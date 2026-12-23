import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { validateExecutionPlan } from "../dist/automation/admission.js";
import { questions } from "../dist/automation/report-projection.js";
import { reportCommand } from "../dist/automation/workflow-reports.js";
import { applyAction } from "../dist/core/workflow.js";
import { planBarrier, publicationSource } from "../dist/core/future-plan.js";
import { nodeOperations } from "../studio/roam-node.mjs";
import { act, at, gates, graph, held, original, snapshot } from "./helpers/owner-dag.mjs";

const request = {
  interventionId: "check", targetTaskId: original, afterQcRunId: "next", instruction: "Review the last attempt.",
};
const plan = {
  interventionId: "check", rationale: "Inspect the failing checks",
  agents: [{ id: "audit", title: "Investigate", role: "architect", model: "audit" }],
};
const cascade = { limit: 3, ceiling: 4, fingerprint: "a".repeat(64) };
const start = (g) => act(g, "start", { taskId: original, cascade });
const finish = (g, testsPassed) => act(g, "implementation_finished", {
  taskId: original, headSha: "a".repeat(40), criteriaRevision: 1, testsPassed,
});

function finalReview(gate, verdict, early) {
  let g = graph(gate);
  g.definition.maxQcRounds = 4;
  for (let i = 0; i < 3; ++i) g = finish(start(g), false);
  g = act(g, "resolve_cascade", { taskId: original, decision: "continue" });
  g = act(start(g), "request_intervention", request);
  if (early) g = act(g, "plan_intervention", plan);
  g = finish(g, true);
  g = act(g, "qc_finalized", {
    taskId: original, ...g.tasks[original].pendingWork, runId: "qc-editor-4", verdict,
  });
  if (!early) g = act(g, "plan_intervention", plan);
  for (const taskId of ["diag-check-audit", "synthesis-check"])
    g = act(act(g, "start", { taskId }), "complete", { taskId });
  return g;
}

test("Home can finish an exhausted investigation without approving, retrying or starting a dependent", () => {
  for (const gate of gates) for (const early of [true, false]) for (const verdict of ["fail", "inconclusive"]) {
    const g = finalReview(gate, verdict, early);
    const state = snapshot(g);
    state.auto.config.maxAttempts = 4;
    assert.ok(planBarrier(g));
    assert.deepEqual(questions({ ...state, diagnoses: [] })[0].options, []);
    const [post] = questions(state);
    assert.deepEqual(post.options.map((o) => o.id), ["close_failed"]);
    assert.doesNotMatch(post.advice, /alternative/);
    assert.throws(() => act(g, "resume_after_diagnosis", { amendmentId: "check", decision: "rework" }),
      { code: "budget_exhausted" });
    const command = reportCommand("publish", { ...post, id: "review", generation: 1, revision: g.revision }, "close_failed");
    const { type, ...fields } = command.input.action;
    const next = act(g, type, fields);
    assert.equal(planBarrier(next), undefined);
    assert.equal(next.amendments[0].status, "completed");
    assert.deepEqual(next.tasks[original], { ...g.tasks[original], status: "needs_human" });
    assert.equal(next.tasks.child.status, "blocked");
    assert.throws(() => start(next));
    assert.throws(() => act(next, type, fields));
    assert.throws(() => act(next, "integrate", { taskId: original }));
    assert.throws(() => act(next, "prepare_final_integration"));
    next.tasks.child.status = "ready";
    assert.throws(() => act(next, "start", { taskId: "child" }), { code: "blocked" });
  }
});

test("The final current PASS still needs explicit acceptance to release its dependent", () => {
  const g = finalReview("qc_passed", "pass", true);
  const state = snapshot(g);
  state.auto.config.maxAttempts = 4;
  assert.deepEqual(questions(state)[0].options.map((o) => o.id), ["accept_pass"]);
  assert.throws(() => act(g, "resume_after_diagnosis", { amendmentId: "check", decision: "close_failed" }));
  assert.throws(() => act(g, "resume_after_diagnosis", { amendmentId: "check", decision: "rework" }));
  const next = act(g, "resume_after_diagnosis", { amendmentId: "check", decision: "accept_pass" });
  assert.equal(next.tasks.child.status, "ready");
});

test("Roam cannot reserve an impossible next review after the final writer fails its checks", async () => {
  const running = act(graph("qc_passed"), "start", { taskId: original });
  const workflow = finish(running, false);
  const scope = { project: "app", workflowId: "publish", taskId: original, generation: 1, revision: workflow.revision };
  const state = { workflow, auto: { generation: 1, config: { maxAttempts: 1 } }, approvals: [] };
  const host = {
    async request(op) {
      if (op === "agents.list") return [];
      if (op === "auto.report.state") return state;
      assert.fail(op);
    },
    async inspect() { return { spec: workflow.tasks[original].spec, generation: 1, runs: [] }; },
  };
  const node = nodeOperations(new Map([["app", host]]), { present: () => ({ posts: [] }) }, () => false, () => {});
  const offered = async () => (await node("node.info", scope)).actions.includes("investigate");
  assert.equal(await offered(), false);
  const request = { ...scope, action: "investigate", requestId: randomUUID(), text: "Check" };
  assert.equal((await node("node.act", request)).status, "stale");
  state.auto.config.maxAttempts = 2;
  assert.equal(await offered(), true);
});

test("A host limit stays separate from the command and closing preserves a sibling's queued reply", () => {
  const base = graph("qc_finalized");
  base.definition.maxQcRounds = 4;
  const g = held(base, original, "fail");
  g.amendments[0].afterQcRunId = "next"; // Legacy hold.
  const close = { type: "resume_after_diagnosis", decision: "close_failed", amendmentId: "check", maxAttempts: 1 };
  assert.throws(() => applyAction(g, close, at, 2), { code: "invalid_transition" });
  const next = applyAction(g, close, at, 1);
  assert.equal(next.amendments[0].afterQcRunId, next.tasks[original].lastQc.runId);
  assert.equal(next.tasks.child.status, "blocked");
  assert.equal(publicationSource(next, next.tasks[original]), false);
  assert.throws(() => applyAction(next, {
    type: "extend_qc_budget", maxRounds: 5, reason: "One more", taskId: original,
  }, at, 1), { code: "budget_exhausted" });
  const state = snapshot(next);
  state.auto.config.maxAttempts = 1;
  state.auto.status = "Paused";
  state.workflow.tasks.sibling = { spec: { id: "sibling", title: "Sibling", dependsOn: [] }, status: "running" };
  state.queuedInputs = [{ taskId: "sibling", inputId: "reply", runId: "impl-sibling-1" }];
  const [resume, stopped] = questions(state);
  assert.equal(resume.taskId, "sibling");
  assert.deepEqual(resume.options.map(o => o.id), ["resume"]);
  assert.equal(stopped.taskId, original);
  assert.match(stopped.question, /implementation attempts/);
  assert.deepEqual(stopped.options, []);
});

test("Cancelling a follow-up question never revives an exhausted implementation", () => {
  const base = graph("qc_finalized");
  base.definition.maxQcRounds = 4;
  const g = held(base, original, "fail");
  const closed = applyAction(g, { type: "resume_after_diagnosis", decision: "close_failed", amendmentId: "check" }, at, 1);
  const again = applyAction(closed, { type: "request_intervention", ...request, interventionId: "follow-up" }, at, 1);
  const cancel = { type: "cancel_amendment", amendmentId: "follow-up" };
  const released = applyAction(again, cancel, at, 1);
  assert.equal(released.tasks[original].status, "needs_human");
  assert.equal(released.tasks.child.status, "blocked");
  assert.throws(() => applyAction(released, { type: "start", taskId:original }, at, 1));
});

test("A direct Start on a ready step still respects the host attempt limit", () => {
  const afterFailure = finish(act(graph("qc_passed"), "start", { taskId: original }), false);
  const start = { type: "start", taskId: original };
  assert.throws(() => applyAction(afterFailure, start, at, 1), { code: "budget_exhausted" });
  assert.equal(applyAction(afterFailure, start, at, 2).tasks[original].attempts, 2);
});

test("Lowering the paused host's limit below spent attempts leaves one safe exit for a failed review", () => {
  let g = graph("qc_finalized");
  g.definition.maxQcRounds = 4;
  const writer = () => act(g, "start", { taskId: original });
  g = finish(writer(), false);
  g = act(writer(), "request_intervention", request);
  g = finish(g, true);
  g = act(g, "qc_finalized", {
    taskId: original, ...g.tasks[original].pendingWork, runId: "qc-editor-2", verdict: "inconclusive",
  });
  g = act(g, "plan_intervention", plan);
  for (const taskId of ["diag-check-audit", "synthesis-check"])
    g = act(act(g, "start", { taskId }), "complete", { taskId });
  const state = snapshot(g);
  const options = () => questions(state)[0].options.map((option) => option.id);
  state.auto.config.maxAttempts = 3;
  assert.deepEqual(options(), ["rework"]);
  state.auto.config.maxAttempts = 1;
  validateExecutionPlan(g, state.auto.config);
  assert.deepEqual(options(), ["close_failed"]);
  const decide = (decision, limit) => applyAction(g, {
    type: "resume_after_diagnosis", amendmentId: "check", decision, maxAttempts: 1,
  }, at, limit);
  for (const cap of [undefined, 0, -1, 1.5, "1", 3])
    assert.throws(() => decide("close_failed", cap), { code: "invalid_transition" });
  const pinned = finalReview("qc_finalized", "fail", true);
  pinned.tasks[original].cascade.ceiling = 5;
  assert.throws(() => validateExecutionPlan(pinned, state.auto.config), { code: "cascade_changed" });
  assert.throws(() => applyAction(pinned, {
    type: "resume_after_diagnosis", amendmentId: "check", decision: "close_failed",
  }, at, 1), { code: "invalid_transition" });
  assert.throws(() => decide("rework", 1), { code: "budget_exhausted" });
  const closed = decide("close_failed", 1);
  assert.equal(closed.tasks[original].attempts, 2);
  assert.equal(closed.tasks[original].status, "needs_human");
  assert.equal(closed.tasks.child.status, "blocked");
  assert.equal(planBarrier(closed), undefined);
});
