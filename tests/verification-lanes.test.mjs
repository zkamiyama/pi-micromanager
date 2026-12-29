import assert from "node:assert/strict";
import test from "node:test";
import { newWorkflow, applyAction } from "../dist/core/workflow.js";
import { planNext } from "../dist/automation/engine.js";
import { cpuContract } from "../dist/automation/stage-c-notice.js";
import { definition } from "../application/workflow.mjs";
import { resourceSteps, reviewLanes, admittedLanes } from "../application/verification-plan.mjs";
import { selectedLane, windowsAccess } from "../dist/core/verification-lane.js";
import { waitForSlot } from "../application/gpu-admission.mjs";
const step = (resource, after = []) => ({
  resource,
  title: "Work",
  requirements: "Fix code",
  constraints: "No publication",
  nonGoals: "Other features",
  criteria: ["Regression", "Boundary"],
  after,
});
const gpu = "hyb-scg0";
const graph = () => {
  const steps = resourceSteps([step(gpu), step(gpu), step("portable"), step("stage-c", [2, 3])], true);
  return newWorkflow(
    definition(
      "Goal including stage_c_pixel_layout_contract",
      steps,
      "fixture",
      undefined,
      admittedLanes(steps, true),
    ),
    "now",
  );
};
test("No implicit renderer, unsupported profile or relabeling of reviewed resources", () => {
  for (const lane of [undefined, "", "gpu", "pt", "hyb-series", "HYB", "offline"])
    assert.throws(() => resourceSteps([step(lane)], true));
  for (const lane of [gpu, "stage-c"]) assert.throws(() => resourceSteps([step(lane)], false));
  const a = resourceSteps([step("portable")], false),
    b = resourceSteps([step(gpu)], true);
  assert.throws(() => admittedLanes([step(gpu)], true));
  assert.throws(() => admittedLanes(b, false));
  assert.throws(() => reviewLanes(a, b));
  assert.throws(() => resourceSteps([{ ...step("portable"), constraints: b[0].constraints }], true));
  assert.throws(() =>
    resourceSteps([{ ...step("portable"), criteria: ["stage_c_pixel_layout_contract", "extra"] }], true),
  );
  assert.doesNotThrow(() => reviewLanes(a, a));
});
test("Guarded DAG keeps the fork and QC join, constrains each task independently of the shared goal", () => {
  const w = graph();
  const [a, b, c, d] = w.definition.tasks;
  assert.deepEqual([a, b, c, d].map(selectedLane), [gpu, gpu, "portable", "stage-c"]);
  assert.deepEqual([a, b, c, d].map(cpuContract), [undefined, undefined, undefined, "required"]);
  assert.deepEqual(
    [a, b, c].map((t) => t.dependsOn),
    [[], [], []],
  );
  assert.deepEqual(d.dependsOn, [
    { taskId: "step-2", gate: "qc_passed" },
    { taskId: "step-3", gate: "qc_passed" },
  ]);
  const contract = a.acceptanceCriteria.join("\n");
  for (const fact of ["100 ms", "500 ms", "14 GiB", "12 GiB", "600 s", "PID", "QC", "never replay", "PT"])
    assert.ok(contract.includes(fact), fact);
  assert.equal(windowsAccess(true, selectedLane(c), false), "none");
  assert.equal(windowsAccess(true, undefined, false), "none");
  assert.equal(windowsAccess(false, gpu, false), "none");
  assert.equal(windowsAccess(true, gpu, false), "hyb");
  assert.equal(windowsAccess(true, "stage-c", true), "cpu");
});
test("A running GPU writer defers a second GPU writer behind runnable portable work, without adding a join", () => {
  const w = graph(),
    cfg = {
      convergenceMode: "parallel",
      maxConcurrentRuns: 3,
      maxAttempts: 3,
      workspaces: { "step-1": "a", "step-2": "b", "step-3": "c", "step-4": "d" },
    };
  const first = applyAction(w, { type: "start", taskId: "step-1" }, "now");
  const live = [{ workflowId: "fixture", runId: "impl-step-1-1", phase: "running", seat: "implementer" }];
  assert.equal(planNext(first, live, cfg).taskId, "step-3");
  assert.equal(planNext(first, live, cfg, new Set(["step-3"])).taskId, "step-2");
  assert.equal(planNext(first, live, { ...cfg, maxConcurrentRuns: 1 }), undefined);
});
function fixture(sequence) {
  const calls = [];
  let now = 0;
  const run = (opt = {}) =>
    waitForSlot({
      current() {
        calls.push("check");
      },
      probe() {
        const x = sequence.shift();
        calls.push(x);
        return x;
      },
      lock(fn) {
        calls.push("lock");
        try {
          return fn();
        } finally {
          calls.push("release");
        }
      },
      execute() {
        calls.push("execute");
        return 11;
      },
      sleep(n) {
        calls.push("wait");
        now += n;
      },
      now: () => now,
      budget: 6000,
      ...opt,
    });
  return { calls, run };
}
test("Only verified pre-claim contention waits; under-lock recheck and execution are fenced", () => {
  const { run, calls } = fixture(["busy", "free", "busy", "free", "free"]);
  assert.equal(run(), 11);
  assert.deepEqual(
    calls.filter((x) => x !== "check"),
    ["busy", "wait", "free", "lock", "busy", "release", "wait", "free", "lock", "free", "execute", "release"],
  );
  assert.equal(calls[calls.indexOf("execute") - 1], "check");
});
test("Unknown state, timeout, revoked authority and failure never become retries", () => {
  for (const seq of [["unknown"], ["free", null], Array(64).fill("busy")]) {
    const { run, calls } = fixture(seq);
    assert.throws(() => run());
    assert.ok(!calls.includes("execute"));
  }
  const f = fixture(["free", "free"]);
  let calls = 0;
  assert.throws(
    () =>
      f.run({
        current() {
          if (f.calls.filter((x) => x === "free").length === 2) throw Error("revoked");
        },
      }),
    /revoked/,
  );
  assert.ok(!f.calls.includes("execute"));
  const x = fixture(["free", "free", "free", "free"]);
  assert.throws(
    () =>
      x.run({
        execute() {
          calls++;
          throw Error("lost PID");
        },
      }),
    /lost PID/,
  );
  assert.equal(calls, 1);
  assert.equal(x.calls.at(-1), "release");
});

import { gpuQueue, contended } from "../application/gpu-admission.mjs";
import { windowsQueue } from "../application/windows-auto.mjs";
import { parseDefinition } from "../dist/core/workflow.js";
import { verificationCriteria } from "../dist/core/verification-lane.js";

test("A busy GPU does not hold the Windows transfer/build FIFO while sleeping", async () => {
  const fifo = windowsQueue(),
    sleep = Promise.withResolvers(),
    asleep = Promise.withResolvers();
  const calls = [],
    status = ["free", "busy", "free", "free"];
  const wait = gpuQueue(fifo, {
    sleep() {
      asleep.resolve();
      return sleep.promise;
    },
  });
  const run = wait(
    () => {},
    async () => status.shift(),
    async () => {
      calls.push("GPU");
      return 11;
    },
  );
  await asleep.promise;
  await fifo(
    () => {},
    async () => calls.push("CPU"),
  );
  assert.deepEqual(calls, ["CPU"]);
  sleep.resolve();
  assert.equal(await run, 11);
  assert.deepEqual(calls, ["CPU", "GPU"]);
  await assert.rejects(
    wait(
      () => {},
      async () => "unknown",
      () => assert.fail(),
    ),
    /unknown/,
  );
  let n = 0;
  await assert.rejects(
    wait(
      () => {},
      async () => "free",
      async () => {
        n++;
        throw Error("lost claim");
      },
    ),
    /lost claim/,
  );
  assert.equal(n, 1);
  const f = fixture(["free", "free", "free"]);
  let tries = 0;
  assert.equal(f.run({ lock: (fn) => (tries++ ? fn() : contended) }), 11);
  assert.equal(f.calls.filter((x) => x === "execute").length, 1);
});

test("Typed verification survives serialization, cannot be forged from prose, dropped or cloned on revision", () => {
  const w = graph();
  const round = () => JSON.parse(JSON.stringify(w.definition));
  assert.deepEqual(parseDefinition(round()), w.definition);
  for (const mutate of [
    (a) => delete a.verification,
    (a) => (a.verification = "stage-c"),
    (a) => a.acceptanceCriteria.splice(2, 1),
    (a) => (a.verification = "PT"),
  ]) {
    const def = round();
    mutate(def.tasks[0]);
    assert.throws(() => parseDefinition(def), /verification/);
  }
  const def = round();
  def.tasks[3].dependsOn[0].gate = "qc_finalized";
  assert.throws(() => parseDefinition(def));
  const revise = (add = [], remove = [], rewire = []) =>
    applyAction(
      w,
      { type: "revise_future", source: "home", plan: { add, remove, rewire, reason: "test" } },
      "later",
    );
  assert.throws(() => revise([], ["step-1"]));
  assert.throws(() => revise([], [], [{ id: "step-4", after: [] }]));
  assert.throws(() =>
    applyAction(
      w,
      {
        type: "compare_future",
        target: "step-1",
        source: "home",
        approaches: ["a", "b"],
        attemptLimit: 2,
        reason: "test",
      },
      "later",
    ),
  );
  const extra = { id: "more", title: "More", requirements: "Test", criteria: ["one", "two"], after: [] };
  assert.throws(() => revise([{ ...extra, criteria: verificationCriteria(gpu) }]));
  assert.equal(revise([extra]).tasks.more.spec.verification, "portable");
  for (const resource of [gpu, "portable", "stage-c"]) {
    const steps = resourceSteps([{ ...step(resource), criteria: ["a", "b", "c", "d", "e", "f"] }], true);
    const spec = definition("Goal", steps, "six", undefined, admittedLanes(steps, true)).tasks[0];
    assert.equal(spec.acceptanceCriteria.length, 7);
    assert.equal(spec.verification, resource);
  }
});

import { requireMeasurement } from "../application/verification-plan.mjs";
import { validateExecutionPlan } from "../dist/automation/admission.js";

test("Original hardware work cannot be silently rewritten as a different admitted verification", () => {
  for (const lane of ["portable", "stage-c", gpu]) {
    const steps = resourceSteps([step(lane)], true);
    for (const text of [
      "HYB 同一PIDの反復を実測",
      "Measure DirectScene pair/repeat",
      "scripts/hyb_series.py pair PLAN NEW_ROOT",
      "HYBを実測して",
    ])
      assert.throws(() => requireMeasurement(text, steps));
    if (lane !== gpu) assert.throws(() => requireMeasurement("Run SCG-0", steps));
    else assert.doesNotThrow(() => requireMeasurement("Run SCG-0", steps));
  }
  const steps = resourceSteps([step(gpu), step("portable", [1])], true);
  assert.throws(() => reviewLanes(steps, [steps[0], { ...steps[1], after: [] }]));
  const w = newWorkflow(
    definition("Run SCG-0", steps, "guard", undefined, admittedLanes(steps, true)),
    "now",
  );
  const plan = { add: [], remove: [], rewire: [{ id: "step-2", after: [] }], reason: "detach" };
  assert.throws(() => applyAction(w, { type: "revise_future", source: "home", plan }, "later"), /consumers/);
  const config = {
    runtime: "durable",
    managedWorktrees: true,
    convergenceMode: "parallel",
    quality: {},
    models: { implementer: { provider: "normal" }, qc: { provider: "normal" } },
    maxAttempts: 3,
    workspaces: {},
  };
  assert.doesNotThrow(() => validateExecutionPlan(w, config));
  for (const role of ["implementer", "qc"])
    assert.throws(
      () =>
        validateExecutionPlan(w, { ...config, models: { ...config.models, [role]: { provider: "agy" } } }),
      /Durable/,
    );
});

test("Known contention can outlive a sibling without consuming an execution or resetting owner fences", async () => {
  let time = 0,
    polls = 0,
    runs = 0,
    checks = 0;
  const wait = gpuQueue(windowsQueue(), {
    now: () => time,
    sleep: async () => {
      time += 180_000;
    },
  });
  await wait(
    () => checks++,
    async () => (++polls === 1 ? "busy" : "free"),
    () => {
      runs++;
    },
  );
  assert.equal(runs, 1);
  assert.ok(checks >= 6);
  await assert.rejects(
    wait(
      () => {
        if (time > 180_000) throw Error("revoked");
      },
      async () => "busy",
      () => {
        runs++;
      },
    ),
    /revoked/,
  );
  assert.equal(runs, 1);
});

import { spawn } from "node:child_process";
import { serveFence, requireDeadline } from "../application/windows-fence.mjs";

test("A worker requires fresh admission on a private pipe, even if a stop file could not be written", async () => {
  assert.throws(() => requireDeadline());
  assert.throws(() => requireDeadline(Date.now()));
  const child = (current, ttl = 10000) =>
    new Promise((resolve, reject) => {
      const body = `import { checkFence } from './application/windows-fence.mjs';
      try { checkFence(${Date.now() + ttl});checkFence(${Date.now() + ttl}); }
      catch { process.exitCode=42; }`;
      const proc = spawn(process.execPath, ["--input-type=module", "-e", body], {
        stdio: ["ignore", "ignore", "ignore", "pipe"],
      });
      if (current) serveFence(proc.stdio[3], current);
      else proc.stdio[3].destroy();
      proc.once("error", reject);
      proc.once("close", resolve);
    });
  let n = 0;
  assert.equal(await child(() => n++), 0);
  assert.equal(n, 2);
  n = 0;
  assert.equal(
    await child(() => {
      if (++n === 2) throw Error("revoked");
    }),
    42,
  );
  assert.equal(n, 2);
  assert.equal(await child(null), 42);
  assert.equal(await child(() => assert.fail(), -1), 42);
});

test("An explicit CPU test cannot disappear, and a negated GPU comparison cannot select the renderer", () => {
  const offline = resourceSteps([step("portable")], true),
    win = resourceSteps([step("stage-c")], true),
    hyb = resourceSteps([step(gpu)], true);
  for (const text of ["Run stage_c_pixel_layout_contract", "stage_c_pixel_layout_contract を実行"]) {
    assert.throws(() => requireMeasurement(text, offline));
    assert.throws(() => requireMeasurement(text, hyb));
    assert.doesNotThrow(() => requireMeasurement(text, win));
  }
  for (const text of [
    "Do not run SCG-0",
    "SCG-0 は実行しないで",
    "Never run SCG-0",
    "Run SCG-0. No GPU work.",
  ])
    assert.throws(() => requireMeasurement(text, hyb));
  assert.doesNotThrow(() => requireMeasurement("Do not run SCG-0", offline));
});

test("A separate GPU exclusion never negates an affirmative CPU measurement", () => {
  const cpu = resourceSteps([step("stage-c")], true);
  const wrong = [
    resourceSteps([step("portable")], true),
    resourceSteps([step(gpu)], true),
    resourceSteps([step("stage-c"), step(gpu)], true),
  ];
  for (const request of [
    "Run stage_c_pixel_layout_contract but do not run SCG-0.",
    "Do not run SCG-0 but run stage_c_pixel_layout_contract.",
    "Run stage_c_pixel_layout_contract and do not run SCG-0.",
    "Run stage_c_pixel_layout_contract without SCG-0.",
    "stage_c_pixel_layout_contract は実行するが、SCG-0 は実行しない。",
  ]) {
    assert.doesNotThrow(() => requireMeasurement(request, cpu));
    for (const steps of wrong) assert.throws(() => requireMeasurement(request, steps));
  }
  for (const steps of [cpu, ...wrong])
    for (const request of [
      "Do not run stage_c_pixel_layout_contract and SCG-0.",
      "stage_c_pixel_layout_contract 実行 SCG-0禁止",
      "Run stage_c_pixel_layout_contract. Do not run stage_c_pixel_layout_contract.",
    ])
      assert.throws(() => requireMeasurement(request, steps));
});
