import test from "node:test";
import assert from "node:assert/strict";
import { newWorkflow, applyAction } from "../dist/core/workflow.js";
const def = {
  id: "demo",
  title: "Demo",
  maxQcRounds: 3,
  maxParallelByRole: { implementer: 1, reviewer: 1, planner: 1, architect: 1 },
  tasks: ["base", "next", "last"].map((id, i, a) => ({
    id,
    title: id,
    kind: "implementation",
    role: "implementer",
    dependsOn: i ? [{ taskId: a[i - 1], gate: "qc_passed" }] : [],
  })),
};
const start = () =>
  JSON.parse(
    JSON.stringify(
      applyAction(
        newWorkflow(def, "a"),
        { type: "start", taskId: "base" },
        "b",
      ),
    ),
  );
const add = (id, after = []) => ({
  id,
  title: id,
  requirements: "build",
  criteria: ["works"],
  after,
});
const edit = (g, params) =>
  applyAction(
    g,
    {
      type: "revise_future",
      source: "home",
      plan: { reason: "split", add: [], remove: [], rewire: [], ...params },
    },
    "c",
  );
test("atomic split, reorder and removal survive a JSON round trip and preserve active work", () => {
  const g = start(),
    out = edit(g, {
      remove: ["next"],
      add: [add("one", ["base"]), add("two", ["one"])],
      rewire: [{ id: "last", after: ["two"] }],
    });
  assert.deepEqual(out.tasks.base, g.tasks.base);
  assert.equal(out.tasks.next, undefined);
  assert.equal(out.tasks.last.status, "blocked");
  assert.equal(out.changes[0].before.length, 2);
  assert.deepEqual(
    out.tasks.last.spec,
    out.definition.tasks.find((t) => t.id === "last"),
  );
  assert.equal(out.tasks.last.spec.dependsOn[0].taskId, "two");
  assert.throws(() => edit(out, { add: [add("next")] }), /reuse/);
  const released = edit(out, { rewire: [{ id: "last", after: [] }] });
  assert.equal(released.tasks.last.status, "ready");
  assert.equal(
    edit(released, { rewire: [{ id: "last", after: ["base"] }] }).tasks.last
      .status,
    "blocked",
  );
});
test("rejects stale targets, cycles, dangling edges, role escalation and intervention bypass", () => {
  const g = start();
  for (const plan of [
    { remove: ["base"] },
    { remove: ["next"] },
    { add: [add("next")] },
    { rewire: [{ id: "next", after: ["last"] }] },
    { add: [{ ...add("evil"), role: "planner" }] },
    { add: [add("mm-final-integration")] },
    { add: [add("x", ["base", "base"])] },
    { add: [add("x")], permissions: {} },
    { add: [add("x")], reason: "" },
  ])
    assert.throws(() => edit(g, plan));
  assert.equal(g.revision, 1);
  g.tasks.next.attempts = 1;
  assert.throws(
    () => edit(g, { rewire: [{ id: "next", after: [] }] }),
    /started/,
  );
  g.tasks.base.status = "held";
  assert.throws(() => edit(g, { add: [add("x")] }), /intervention/);
});
import { buildJobPrompt, planNext } from "../dist/automation/engine.js";
import { canPropagate } from "../dist/core/future-plan.js";
const fork = {
  type: "compare_future",
  attemptLimit: 3,
  source: "home",
  reason: "Compare two designs",
  target: "base",
  approaches: ["sort", "hash"],
};
const pass = (g, id, verdict = "pass") => {
  const proof = {
    taskId: id,
    headSha: (id === "base" ? "a" : "b").repeat(40),
    criteriaRevision: g.revision,
  };
  const built = applyAction(
    g,
    { ...proof, type: "implementation_finished", testsPassed: true },
    "b",
  );
  return applyAction(
    built,
    {
      ...proof,
      type: "qc_finalized",
      verdict,
      runId: "qc-" + id + "-1",
      attempt: 1,
    },
    "c",
  );
};
test("a fork keeps reviewers blind and downstream work blocked until a single exact winner", () => {
  const g = applyAction(newWorkflow(def, "a"), fork, "b");
  const other = "base-alt-2",
    a = applyAction(g, { type: "start", taskId: "base" }, "c");
  assert.deepEqual(
    planNext(a, [], {
      maxAttempts: 3,
      maxConcurrentRuns: 2,
      workspaces: { [other]: "b" },
    }),
    { action: "start", taskId: other },
  );
  const b = applyAction(a, { type: "start", taskId: other }, "d");
  assert.match(buildJobPrompt(b, b.tasks[other], "implementation"), /hash/);
  assert.doesNotMatch(buildJobPrompt(b, b.tasks[other], "qc"), /hash|sort/);
  const half = pass(b, "base");
  assert.equal(half.tasks.next.status, "blocked");
  assert.equal(canPropagate(half, "base"), false);
  assert.throws(
    () => applyAction(half, { type: "integrate", taskId: "base" }, "e"),
    /selected/,
  );
  const choose = {
    type: "adopt_future",
    source: "supervisor",
    target: "base",
    winner: other,
    reason: "smaller",
    runId: "qc-base-alt-2-1",
    headSha: "b".repeat(40),
  };
  assert.throws(() => applyAction(half, choose, "d"), /wait/);
  const done = JSON.parse(JSON.stringify(pass(half, other)));
  assert.throws(
    () => applyAction(done, { ...choose, headSha: "a".repeat(40) }, "d"),
    /PASS/,
  );
  assert.throws(
    () => applyAction(done, { ...choose, runId: "old" }, "d"),
    /PASS/,
  );
  assert.throws(
    () => edit(done, { add: [add("extra", [other])] }),
    /unselected/,
  );
  const won = applyAction(done, choose, "e");
  assert.equal(won.tasks.next.status, "ready");
  assert.equal(won.tasks.next.spec.dependsOn[0].taskId, other);
  assert.deepEqual(
    won.definition.tasks.find((t) => t.id === "next"),
    won.tasks.next.spec,
  );
  assert.equal(canPropagate(won, other), true);
  assert.equal(canPropagate(won, "base"), false);
  const stale = structuredClone(won);
  stale.tasks[other].lastQc.headSha = "c".repeat(40);
  assert.equal(canPropagate(stale, other), false);
  assert.throws(() => applyAction(won, choose, "d"), /decided/);
  assert.throws(
    () => edit(won, { add: [add("extra", ["base"])] }),
    /unselected/,
  );
  assert.throws(
    () => applyAction(won, { type: "prepare_final_integration" }, "d"),
    /publish/,
  );
});
test("rejects unscoped forks, protected contestants and failed selections", () => {
  const g = newWorkflow({ ...def, maxQcRounds: 1 }, "a");
  for (const bad of [
    { approaches: ["A", "A"] },
    { approaches: ["one"] },
    { model: "other" },
    { source: "worker" },
  ])
    assert.throws(() => applyAction(g, { ...fork, ...bad }, "b"));
  const c = applyAction(g, fork, "c");
  assert.throws(() => edit(c, { remove: ["base-alt-2"] }), /protected/);
  let state = pass(
    applyAction(c, { type: "start", taskId: "base" }, "d"),
    "base",
    "fail",
  );
  state = pass(
    applyAction(state, { type: "start", taskId: "base-alt-2" }, "d"),
    "base-alt-2",
  );
  assert.throws(
    () =>
      applyAction(
        state,
        {
          type: "adopt_future",
          target: "base",
          source: "home",
          reason: "x",
          winner: "base",
          headSha: "a".repeat(40),
          runId: "qc-base-1",
        },
        "e",
      ),
    /PASS/,
  );
});

test("An exhausted host check cannot win or keep an independently verified alternative from winning", () => {
  let g = applyAction(newWorkflow(def, "a"), { ...fork, attemptLimit: 1 }, "b");
  g = applyAction(g, { type: "start", taskId: "base" }, "c");
  g = applyAction(
    g,
    {
      type: "implementation_finished",
      taskId: "base",
      headSha: "a".repeat(40),
      criteriaRevision: 0,
      testsPassed: false,
    },
    "d",
  );
  const id = "base-alt-2";
  g = pass(applyAction(g, { type: "start", taskId: id }, "e"), id);
  const choose = {
    type: "adopt_future",
    target: "base",
    source: "home",
    reason: "tests pass",
    winner: id,
    runId: "qc-" + id + "-1",
    headSha: "b".repeat(40),
  };
  assert.throws(
    () => applyAction(g, { ...choose, winner: "base" }, "f"),
    /QC PASS/,
  );
  const won = applyAction(g, choose, "f");
  assert.equal(won.tasks.next.status, "ready");
  assert.throws(
    () => applyAction(won, { type: "start", taskId: "base" }, "g"),
    /not ready/,
  );
});

const cancel = {
  type: "cancel_comparison",
  source: "home",
  target: "base",
  reason: "Review the original task before resuming.",
};
test("a reviewed cancellation restores only untouched work and retires the extra IDs", () => {
  const before = newWorkflow(def, "a");
  const opened = applyAction(
    before,
    { ...fork, approaches: ["sort", "hash", "scan"] },
    "b",
  );
  const restored = applyAction(JSON.parse(JSON.stringify(opened)), cancel, "c");
  assert.deepEqual(restored.definition, before.definition);
  assert.deepEqual(restored.tasks, structuredClone(before.tasks));
  assert.equal(restored.contests.length, 0);
  assert.deepEqual(restored.retiredTaskIds, ["base-alt-2", "base-alt-3"]);
  assert.equal(restored.changes.at(-1).before.length, 3);
  assert.equal(restored.changes.at(-1).after.length, 1);
  assert.throws(() => applyAction(restored, cancel, "d"), /untouched/);
  const openedAgain = applyAction(restored, fork, "e");
  assert.ok(openedAgain.tasks["base-alt-4"]);
  assert.throws(
    () => applyAction(opened, { ...cancel, source: "supervisor" }, "c"),
    /owner/,
  );
  for (const taskId of ["base", "base-alt-2", "base-alt-3"]) {
    const changed = applyAction(opened, { type: "start", taskId }, "start");
    assert.throws(() => applyAction(changed, cancel, "c"), /untouched/);
  }
});
