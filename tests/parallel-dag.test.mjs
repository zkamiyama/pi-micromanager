import test from "node:test";
import assert from "node:assert/strict";
import { definition } from "../studio/workspace.mjs";
import { newWorkflow, applyAction } from "../dist/core/workflow.js";
import { planNext } from "../dist/automation/engine.js";

const config = {
  convergenceMode: "parallel",
  maxConcurrentRuns: 3,
  maxAttempts: 3,
  workspaces: { "step-1": "a", "step-2": "b", "step-3": "c", "step-4": "d" },
};
function graph() {
  const steps = [[], [], [2], [1, 3]].map((after, i) => ({
    after,
    title: "Step " + i,
    requirements: "Fixture",
    constraints: "Local",
    nonGoals: "Production",
    criteria: ["Valid", "Bounded"],
  }));
  return newWorkflow(definition("Goal", steps, "fork"), "now");
}
test("critical path goes first, followed by launch before requesting another permission", () => {
  const w = graph();
  assert.equal(planNext(w, [], config).taskId, "step-2");
  const started = applyAction(w, { type: "start", taskId: "step-2" }, "now");
  const next = planNext(started, [], config);
  assert.equal(next.action, "launch");
  assert.equal(next.taskId, "step-2");
  const live = [
    {
      workflowId: "fork",
      runId: next.runId,
      phase: "running",
      seat: "implementer",
    },
  ];
  assert.equal(planNext(started, live, config).taskId, "step-1");
  assert.equal(
    planNext(started, live, { ...config, maxConcurrentRuns: 1 }),
    undefined,
  );
});
test("QC gets a free slot before another writer and never starts twice", () => {
  const w = graph();
  w.tasks["step-2"].status = "awaiting_qc";
  w.tasks["step-2"].pendingWork = {
    attempt: 1,
    headSha: "a".repeat(40),
    criteriaRevision: 0,
  };
  const qc = planNext(w, [], config);
  assert.equal(qc.kind, "qc");
  assert.equal(
    planNext(
      w,
      [{ workflowId: "fork", runId: qc.runId, phase: "running", seat: "qc" }],
      config,
    ).taskId,
    "step-1",
  );
});

import { ParallelCapacity } from "../dist/automation/parallel-capacity.js";
test("workspace pressure limits overlapping reservations across hosts without cancelling work", () => {
  let free = 3,
    a = 0,
    b = 0;
  const pool = new ParallelCapacity(2, () => free);
  const first = new AbortController(),
    second = new AbortController();
  pool.register(() => ({ running: a, uncertain: 0 }), first.signal);
  pool.register(() => ({ running: 0, uncertain: b }), second.signal);
  const release = pool.acquire(),
    other = pool.acquire();
  assert.equal(pool.acquire(), undefined);
  assert.deepEqual(pool.usage(), {running: 0, uncertain: 0, limit: 2});
  a = 1;
  assert.deepEqual(pool.usage(), {running: 1, uncertain: 0, limit: 2});
  release();
  release();
  b = 1;
  other();
  assert.deepEqual(pool.usage(), {running: 1, uncertain: 1, limit: 2});
  assert.equal(pool.acquire(), undefined);
  b = 0;
  free = 1;
  assert.deepEqual(pool.usage(), {running: 1, uncertain: 0, limit: 2});
  assert.equal(pool.acquire(), undefined);
  first.abort();
  assert.deepEqual(pool.usage(), {running: 0, uncertain: 0, limit: 2});
  assert.equal(typeof pool.acquire(), "function");
});

test("the shared ceiling counts active runs from every project and never clips the measured usage", () => {
  const pool = new ParallelCapacity(32, () => 64);
  const abort = new AbortController();
  let running = 14;
  pool.register(() => ({ running: 17, uncertain: 0 }), abort.signal);
  pool.register(() => ({ running, uncertain: 0 }), abort.signal);
  assert.deepEqual(pool.usage(), { running: 31, uncertain: 0, limit: 32 });
  const last = pool.acquire();
  assert.equal(pool.acquire(), undefined);
  running++;
  last();
  assert.equal(pool.usage().running, 32);
  assert.equal(pool.acquire(), undefined);
  running++;
  assert.equal(pool.usage().running, 33);
  assert.equal(pool.acquire(), undefined);
  abort.abort();
  assert.equal(pool.usage().running, 0);
});

test("waiting for Git blocks only the affected child, even when another chain has dependencies", () => {
  const w = graph();
  w.tasks["step-1"].status = "integrated";
  w.tasks["step-2"].status = "integrated";
  w.tasks["step-3"].status = "ready";
  assert.equal(planNext(w, [], config, new Set(["step-4"])).taskId, "step-3");
  assert.equal(planNext(w, [], config, new Set(["step-3"])), undefined);
});

test("parked work releases a slot but never dispatches itself or its descendants",()=>{
 const limited={...config,maxConcurrentRuns:1};
 const w=applyAction(graph(),{type:"start",taskId:"step-2"},"now");
 const live=[{workflowId:"fork",runId:"impl-step-2-1",phase:"running",seat:"implementer"}];
 const parked=new Set(live.map(b=>b.runId));
 assert.deepEqual(planNext(w,live,limited,undefined,parked),{action:"start",taskId:"step-1"});
 w.tasks["step-1"].status="passed";
 assert.equal(planNext(w,live,limited,undefined,parked),undefined);
});
