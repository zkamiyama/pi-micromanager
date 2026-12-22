import test from "node:test";
import assert from "node:assert/strict";
import { newWorkflow, applyAction } from "../dist/core/workflow.js";
import { settledComparison } from "../dist/core/future-plan.js";
import { projectProfile } from "../studio/profiles.mjs";
import { cascadeContract } from "../dist/automation/counsel.js";
import { questions } from "../dist/automation/report-projection.js";
import { Supervision } from "../dist/automation/supervision.js";
import { validateExecutionPlan } from "../dist/automation/admission.js";
import { planNext } from "../dist/automation/engine.js";
const profile = projectProfile(
  {
    models: [
      { provider: "faux", model: "primary" },
      { provider: "faux", model: "expert" },
    ],
    defaults: { roles: { architect: { model: 1 } } },
  },
  "",
);
const config = {
  ...profile,
  convergenceMode: "parallel",
  workspaces: { a: "w1", "a-alt-2": "w2", b: "w3" },
  maxConcurrentRuns: 2,
  managedWorktrees: true,
};
const cascade = cascadeContract(config);

const time = "2026-12-21T00:00:00.000Z";
const def = {
  id: "demo",
  title: "demo",
  maxParallelByRole: {
    planner: 1,
    architect: 1,
    implementer: 32,
    reviewer: 32,
  },
  maxQcRounds: profile.maxAttempts,
  tasks: ["a", "b"].map((id, i) => ({
    id,
    title: id,
    description: "Implement",
    acceptanceCriteria: ["works", "tests"],
    kind: "implementation",
    role: "implementer",
    dependsOn: i ? [{ taskId: "a", gate: "qc_passed" }] : [],
  })),
};
for (const compare of [false, true]) test("QC failures allow only budgeted recovery, comparison=" + compare, async () => {
  assert.equal(cascade.limit, 5);
  assert.equal(cascade.ceiling, 6);
  let g = newWorkflow(def, time);
  const act = (a) => (g = applyAction(g, a, time));
  if (compare)
    act({
      type: "compare_future",
      source: "home",
      target: "a",
      attemptLimit: profile.maxAttempts,
      approaches: ["left", "right"],
      reason: "Evaluate both",
    });
  validateExecutionPlan(g, config);
  for (const taskId of compare ? ["a", "a-alt-2"] : ["a"]) {
    for (let i = 1; i <= cascade.limit; i++) {
      act({ type: "start", taskId, cascade });
      const evidence = {
        taskId,
        criteriaRevision: g.revision,
        headSha: "a".repeat(40),
      };
      act({ type: "implementation_finished", ...evidence, testsPassed: true });
      act({
        type: "qc_finalized",
        ...evidence,
        attempt: i,
        runId: "qc-" + taskId + "-" + i,
        verdict: "fail",
      });
    }
    assert.equal(g.tasks[taskId].status, "needs_human");
  }
  validateExecutionPlan(g, config);
  if (compare) assert.ok(settledComparison(g, g.contests[0]));
  const record = {
    generation: 1,
    enabled: false,
    workflowId: g.definition.id,
    projectId: "p",
    orchestraWorkspaceId: "o",
    config,
    status: "Paused",
  };
  const sup = new Supervision({
    store: { get: () => g },
    ledger: { get: () => record },
    permissions: { list: () => [] },
    supervisor: { status: (r) => r },
    agents: { listWorkflow: () => [], hasUnsealedAutomatedRun: () => false },
    durable: { usage: () => ({}) },
  });
  const snapshot = await sup.reportSnapshot("p", "o", "demo");
  const q = questions(snapshot);
  const stopped = q.filter(p => p.kind === "intervention");
  assert.equal(stopped.length, compare ? 2 : 1);
  for (const post of stopped) {
    assert.deepEqual(post.options.map(o => o.id), ["continue", "reset-qc", "reset-all", "rethink"]);
    assert.match(post.advice, /1 attempt/);
  }
  assert.equal(planNext(g, [], config), undefined);
  if (compare) {
    assert.ok(!q.some(p => p.question.includes("Which implementation")));
    assert.ok(!q.flatMap(p => p.options).some(o => o.id.startsWith("select/")));
    assert.equal(questions({...snapshot, canExtend: false}).flatMap(p => p.options).length, 0);
    for (const count of [1, 2]) {
      const passed = structuredClone(snapshot);
      const candidates = passed.comparisons[0].candidates;
      for (const candidate of candidates.slice(0, count)) {
        candidate.verified = true;
        candidate.status = "passed";
        candidate.blocked = undefined;
        passed.workflow.tasks[candidate.id].status = "passed";
      }
      assert.deepEqual(questions(passed).flatMap(p => p.options.map(o => o.id)),
        candidates.slice(0, count).map(c => "select/" + c.id));
      candidates[0].blocked = "Checkout changed";
      assert.ok(!questions(passed).flatMap(p => p.options.map(o => o.id)).includes("select/a"));
    }
    assert.throws(() => act({type: "adopt_future", source: "home", target: "a", winner: "a",
      runId: "qc-a-5", headSha: "a".repeat(40), reason: "Unverified"}), /current QC PASS/);
    assert.equal(g.tasks.b.status, "blocked");
    const limited = structuredClone(g);
    limited.contests[0].attemptLimit = 5;
    assert.throws(() => applyAction(limited, {type: "resolve_cascade", taskId: "a", decision: "continue"}, time),
      {code: "budget_exhausted"});
    assert.deepEqual(questions({...snapshot, workflow: limited}).flatMap(p => p.options.map(o => o.id)),
      ["rethink", "rethink"]);
  }
  const noQc = structuredClone(snapshot);
  noQc.workflow.tasks.a.qcBudget = 5;
  assert.deepEqual(questions(noQc).find(p => p.kind === "intervention" && p.taskId === "a").options.map(o => o.id),
    ["rethink"]);
  assert.throws(() => applyAction(noQc.workflow, {type: "resolve_cascade", taskId: "a", decision: "continue"}, time),
    {code: "budget_exhausted"});
  act({ type: "resolve_cascade", taskId: "a", decision: "rethink" });
  assert.equal(g.tasks.a.status, "needs_human");
  assert.equal(planNext(g, [], config), undefined);
  act({ type: "resolve_cascade", taskId: "a", decision: "reset-all" });
  assert.equal(g.tasks.a.status, "ready");
  assert.equal(planNext(g, [], config).taskId, "a");
  assert.ok(questions(await sup.reportSnapshot("p", "o", "demo")).some(p => p.options.some(o => o.id === "resume")));
  act({ type: "start", taskId: "a", cascade });
  const evidence = {taskId: "a", criteriaRevision: g.revision, headSha: "b".repeat(40)};
  act({type: "implementation_finished", ...evidence, testsPassed: true});
  act({type: "qc_finalized", ...evidence, attempt: 6, runId: "qc-a-6", verdict: "fail"});
  const post = questions(await sup.reportSnapshot("p", "o", "demo")).find(p =>
    p.kind === "intervention" && p.taskId === "a");
  assert.deepEqual(post.options.map(o => o.id), ["rethink"]);
  assert.match(post.advice, /0 attempt/);
  assert.throws(() => act({type: "resolve_cascade", taskId: "a", decision: "continue"}), {code: "budget_exhausted"});
  assert.equal(g.tasks.b.status, "blocked");
});

test("Home offers an authorized retry even while a separate task stays paused", async () => {
  const tasks = def.tasks.map(t => ({...t, dependsOn: []}));
  let g = newWorkflow({...def, tasks}, time);
  const act = a => (g = applyAction(g, a, time));
  for (const taskId of ["a", "b"]) {
    for (let i = 1; i <= cascade.limit; i++) {
      act({type: "start", taskId, cascade});
      act({type: "implementation_finished", taskId, testsPassed: false,
        headSha: "a".repeat(40), criteriaRevision: i});
    }
  }
  const record = {generation: 1, enabled: false, workflowId: "demo",
    projectId: "p", orchestraWorkspaceId: "o", config, status: "Cascade exhausted for a. Owner review required."};
  const sup = new Supervision({
    store: {get: () => g}, ledger: {get: () => record},
    permissions: {list: () => []}, supervisor: {status: r => r},
    agents: {listWorkflow: () => [], hasUnsealedAutomatedRun: () => false},
  });
  const posts = async () => questions(await sup.reportSnapshot("p","o","demo"));
  const resume = posts => posts.filter(p => p.options.some(o => o.id === "resume"));
  assert.equal(resume(await posts()).length, 0);
  act({type:"resolve_cascade", taskId:"b", decision:"reset-qc"});
  for (const rethink of [false, true]) {
    if (rethink) act({type:"resolve_cascade", taskId:"a", decision:"rethink"});
    const current = await posts();
    assert.deepEqual(resume(current).map(p => p.taskId), ["b"]);
    assert.ok(current.some(p => p.taskId === "a" && p.kind === "intervention"));
    assert.equal(planNext(g, [], config).taskId, "b");
    assert.equal(g.tasks.a.status, "needs_human");
  }
});
