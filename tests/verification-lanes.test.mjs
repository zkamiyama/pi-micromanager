import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";
import { applyAction, newWorkflow, parseDefinition } from "../dist/core/workflow.js";
import {
  externalAccess, fullScope, isExclusiveLane, isExternalLane, isVerificationLabel,
  probeDecision, selectedLane, validVerification, verificationCriteria,
} from "../dist/core/verification-lane.js";
import { validateExecutionPlan } from "../dist/automation/admission.js";
import { planNext } from "../dist/automation/engine.js";
import { contended, gpuQueue, waitForSlot, windowsQueue } from "../application/gpu-admission.mjs";
import { serveFence, requireDeadline } from "../application/windows-fence.mjs";

const pin = "a1".repeat(32);
const check = "check-format-2-" + pin;
const exclusive = "exclusive-lab-" + pin;
const portable = "portable";
const source = (id, verification, after = []) => ({
  id, title: "Implement " + id, kind: "implementation", role: "implementer",
  ...(verification === undefined ? {} : { verification }),
  acceptanceCriteria: [
    "Check boundaries", "Cover regressions",
    ...(verification === undefined ? [fullScope] : verificationCriteria(verification)),
  ],
  dependsOn: after.map(taskId => ({ taskId, gate: "qc_passed" })),
});
const graph = (tasks = [
  source("first", exclusive), source("second", "exclusive-other-" + pin),
  source("docs", portable), source("join", check, ["second", "docs"]),
]) => newWorkflow({
  id: "fixture", title: "A shared goal mentioning " + exclusive, maxQcRounds: 3,
  maxParallelByRole: { planner: 1, architect: 1, implementer: 3, reviewer: 3 },
  tasks,
}, "now");
const config = {
  runtime: "durable", managedWorktrees: true, convergenceMode: "parallel",
  quality: {}, models: { implementer: { provider: "normal" }, qc: { provider: "normal" } },
  maxAttempts: 3, maxConcurrentRuns: 3, workspaces: {},
};
const roundTrip = x => JSON.parse(JSON.stringify(x));

test("Only an exact registered external lane plus trust can select an external capability", () => {
  for (const mode of ["check", "exclusive"]) {
    for (const id of ["a", "audit-23-sample", "a".repeat(39)]) {
      const lane = mode + "-" + id + "-" + pin;
      assert.equal(isExternalLane(lane), true);
      assert.equal(isExclusiveLane(lane), mode === "exclusive");
      assert.equal(externalAccess(true, lane, [lane]), true);
      assert.equal(externalAccess(false, lane, [lane]), false);
      assert.equal(externalAccess("yes", lane, [lane]), false);
      assert.equal(externalAccess(true, lane, []), false);
      assert.equal(externalAccess(true, lane, [mode + "-" + id + "-" + "0".repeat(64)]), false);
      assert.equal(externalAccess(true, lane, [(mode === "check" ? "exclusive" : "check") + "-" + id + "-" + pin]), false);
      const [criterion] = verificationCriteria(lane);
      assert.ok(criterion.startsWith("MM verification v2: " + lane + ". "));
      assert.ok(criterion.endsWith(fullScope) && criterion.length <= 500);
      assert.match(criterion, /never replay.*independent QC/);
      assert.equal(criterion.includes("under lock"), mode === "exclusive");
    }
  }
  for (const invalid of [
    undefined, null, 1, {}, [exclusive], "", "offline", "check", "exclusive",
    "other-lab-" + pin, "check--" + pin, "check-0-" + pin, "check-a_b-" + pin,
    "exclusive-" + "a".repeat(40) + "-" + pin, "check-A-" + pin, exclusive.toUpperCase(),
    "exclusive-lab-" + pin.toUpperCase(), exclusive.slice(0, -1), exclusive + "1",
    check + "\n", " " + check, check + "\0", check + "/tool",
  ]) {
    assert.equal(isExternalLane(invalid), false);
    assert.equal(isExclusiveLane(invalid), false);
    assert.equal(externalAccess(true, invalid, [invalid]), false);
    assert.throws(() => verificationCriteria(invalid), /verification/);
    assert.throws(() => parseDefinition({ ...graph().definition, tasks: [{ ...source("one", check), verification: invalid }] }), /verification/);
  }
  assert.equal(externalAccess(true, portable, [portable]), false);
  assert.equal(externalAccess(true, check, check), false);
});

test("Typed verification survives serialization, leaves room for six user criteria and is not inferred from prose", () => {
  const w = graph();
  assert.deepEqual(parseDefinition(roundTrip(w.definition)), w.definition);
  assert.deepEqual(w.definition.tasks.map(selectedLane), [exclusive, "exclusive-other-" + pin, portable, check]);
  assert.deepEqual(w.tasks.join.spec.dependsOn, [
    { taskId: "second", gate: "qc_passed" }, { taskId: "docs", gate: "qc_passed" },
  ]);
  for (const lane of [portable, check, exclusive]) {
    const spec = source("task", lane);
    spec.acceptanceCriteria.unshift("One", "Two", "Three", "Four");
    assert.equal(spec.acceptanceCriteria.length, 7);
    assert.equal(selectedLane(parseDefinition(graph([spec]).definition).tasks[0]), lane);
  }
  const plain = source("legacy");
  plain.description = "An example: " + check;
  assert.equal(selectedLane(plain), undefined);
  assert.equal(validVerification(plain, false), true);
  assert.equal(validVerification(plain, true), false);
  assert.deepEqual(parseDefinition(graph([plain]).definition).tasks[0], plain);
  assert.throws(() => graph([plain, source("other", portable)]), /verification/);
  assert.throws(() => graph([{ ...source("reader", check), kind: "diagnosis", role: "reviewer" }]), /verification/);
});

test("Missing, edited, duplicate, stale and untyped host labels fail closed", () => {
  for (const mutate of [
    t => delete t.verification,
    t => { t.verification = check; },
    t => { t.verification = exclusive.replace(pin, "0".repeat(64)); },
    t => t.acceptanceCriteria.pop(),
    t => { t.acceptanceCriteria[2] += " unless unavailable"; },
    t => t.acceptanceCriteria.push(t.acceptanceCriteria[2]),
    t => t.acceptanceCriteria.push(...verificationCriteria(portable)),
  ]) {
    const spec = source("task", exclusive);
    mutate(spec);
    assert.equal(selectedLane(spec), undefined);
    assert.throws(() => graph([spec]), /verification/);
  }
  for (const label of ["MM verification v1: portable", " MM verification v2:", "MM verification v9: test",
    "note\nmm verification: check", "  MM   verification", ...verificationCriteria(check)]) {
    assert.equal(isVerificationLabel(label), true);
    for (const lane of [undefined, portable, exclusive]) {
      const spec = source("task", lane);
      spec.acceptanceCriteria.push(label);
      assert.throws(() => graph([spec]), /verification/);
    }
  }
});

test("Admission and transitions reject divergent projections and retired contracts without rewriting them", () => {
  const w = graph();
  assert.doesNotThrow(() => validateExecutionPlan(roundTrip(w), config));
  for (const mutate of [
    g => { g.tasks.first.spec = source("first", portable); },
    g => { g.tasks.first.spec = source("first"); },
    g => { g.definition.tasks[0] = source("first", check); },
    g => { g.tasks.join.spec.dependsOn = []; },
    g => { g.tasks.join.spec.acceptanceCriteria[0] = "Different"; },
    g => { delete g.tasks.first; },
    g => { g.tasks.first.spec = g.definition.tasks[0] = { ...source("first", portable), acceptanceCriteria: ["MM verification v1: portable"] }; },
    g => { g.tasks.first.spec = g.definition.tasks[0] = { ...source("first"), verification: "retired" }; },
  ]) {
    const changed = roundTrip(w);
    mutate(changed);
    const before = roundTrip(changed);
    assert.throws(() => validateExecutionPlan(changed, config), /verification/i);
    assert.throws(() => applyAction(changed, { type: "start", taskId: "first" }, "later"), /verification/i);
    assert.deepEqual(changed, before);
  }
  const stale = graph([source("plain")]);
  stale.tasks.plain.spec.acceptanceCriteria.push("MM verification v1: portable");
  assert.throws(() => validateExecutionPlan(stale, config), /verification/);
});

test("External admission requires compatible managed writers and independent QC", () => {
  for (const lane of [check, exclusive]) {
    const w = graph([source("task", lane)]);
    for (const override of [
      { runtime: "pi-web" }, { managedWorktrees: false }, { quality: undefined },
      { workspaces: { task: "writer" }, reviewWorkspaces: { task: "other" } },
      ...["implementer", "qc"].map(seat => ({ models: { ...config.models, [seat]: { provider: "agy" } } })),
    ]) assert.throws(() => validateExecutionPlan(w, { ...config, ...override }), /Durable/);
    assert.throws(() => validateExecutionPlan(graph([{ ...source("task", lane), model: "agy/example" }]), config), /Durable/);
    assert.doesNotThrow(() => validateExecutionPlan(w, { ...config, workspaces: { task: "writer" } }));
  }
});

test("QC gates and human holds still guard external inputs and consumers", () => {
  let w = graph([source("build", check), source("consumer", portable, ["build"])]);
  for (const gate of ["qc_finalized", "completed"]) {
    const changed = roundTrip(w.definition);
    changed.tasks[1].dependsOn[0].gate = gate;
    assert.throws(() => parseDefinition(changed), /QC PASS/);
  }
  const act = action => { w = applyAction(w, action, "later"); };
  const taskId = "build", headSha = "a".repeat(40);
  act({ type: "start", taskId });
  act({ type: "implementation_finished", taskId, headSha, criteriaRevision: 0, testsPassed: true });
  act({ type: "request_intervention", interventionId: "hold", targetTaskId: taskId, afterQcRunId: "next", instruction: "Review results" });
  const qc = { type: "qc_finalized", taskId, runId: "review", headSha, criteriaRevision: 0, attempt: 1, verdict: "pass" };
  assert.throws(() => act({ ...qc, criteriaRevision: 1 }), /evidence/);
  act(qc);
  assert.equal(w.tasks.build.status, "held");
  assert.equal(w.tasks.consumer.status, "blocked");
  act({ type: "cancel_amendment", amendmentId: "hold" });
  assert.equal(w.tasks.consumer.status, "ready");
});

test("Revisions preserve transitive inputs, checks and dependent joins; new work can only be portable", () => {
  const w = graph([
    source("base", portable), source("input", portable, ["base"]), source("verify", check, ["input"]),
    source("peer", portable), source("join", portable, ["verify", "peer"]), source("end", portable, ["join"]),
    source("side", portable),
  ]);
  const revise = (plan, initial = w) => applyAction(initial, {
    type: "revise_future", source: "home", plan: { add: [], remove: [], rewire: [], reason: "Revision", ...plan },
  }, "later");
  const compare = target => applyAction(w, {
    type: "compare_future", target, source: "supervisor", approaches: ["one", "two"], attemptLimit: 2, reason: "Compare",
  }, "later");
  for (const id of ["base", "input", "verify", "peer", "join", "end"]) {
    assert.throws(() => revise({ remove: [id] }), /verification/);
    assert.throws(() => revise({ rewire: [{ id, after: ["side"] }] }), /verification/);
    assert.throws(() => compare(id), /verification/);
  }
  const extra = { id: "more", title: "More", requirements: "Test", criteria: ["one", "two", fullScope], after: ["verify"] };
  assert.throws(() => revise({ add: [{ ...extra, verification: check }] }), /unexpected/);
  assert.throws(() => revise({ add: [{ ...extra, criteria: verificationCriteria(exclusive) }] }), /verification/);
  const changed = revise({ add: [extra] });
  assert.equal(selectedLane(changed.tasks.more.spec), portable);
  assert.equal(changed.tasks.more.spec.acceptanceCriteria.length, 3);
  assert.deepEqual(changed.tasks.more.spec.dependsOn, [{ taskId: "verify", gate: "qc_passed" }]);
  const compared = compare("side");
  assert.equal(selectedLane(compared.tasks["side-alt-2"].spec), portable);
  assert.throws(() => revise({ add: [{ ...extra, after: ["verify", "side"] }] }, compared), /comparison/);
});

test("A running exclusive writer defers a second behind ready work, without adding dependencies or capacity", () => {
  for (const lane of [portable, check]) {
    const tasks = graph().definition.tasks;
    tasks[2] = source("docs", lane);
    const first = applyAction(graph(tasks), { type: "start", taskId: "first" }, "now");
    const cfg = { ...config, workspaces: { first: "a", second: "b", docs: "c", join: "d" } };
    const live = [{ workflowId: "fixture", runId: "impl-first-1", phase: "running", seat: "implementer" }];
    assert.equal(planNext(first, live, cfg).taskId, "docs");
    assert.equal(planNext(first, live, cfg, new Set(["docs"])).taskId, "second");
    assert.equal(planNext(first, live, cfg, undefined, new Set(["impl-first-1"])).taskId, "second");
    assert.equal(planNext(first, live, { ...cfg, maxConcurrentRuns: 1 }), undefined);
    assert.deepEqual(first.tasks.second.spec.dependsOn, []);
  }
});

test("Only exact observations can permit lock acquisition or a protected callback", () => {
  for (const locked of [true, false]) {
    assert.equal(probeDecision("busy", locked), "wait");
    assert.equal(probeDecision("free", locked), locked ? "execute" : "lock");
    for (const value of [undefined, null, true, ["free"], "busy\nfree", "unknown", " free", "free\n"])
      assert.equal(probeDecision(value, locked), "stop");
  }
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

test("Transfer queue enforces FIFO, bounds waiters, rechecks revocation and never retries a failed callback", async () => {
  const fifo = windowsQueue(), first = Promise.withResolvers(), seen = [];
  const active = () => {};
  let live = true;
  const started = fifo(active, async () => {
    seen.push(0);
    await first.promise;
    throw Error("failed");
  });
  const cancelled = fifo(() => { if (!live) throw Error("revoked"); }, () => seen.push(1));
  const others = Array.from({ length: 31 }, (_, i) => fifo(active, () => seen.push(i + 2)));
  await assert.rejects(fifo(active, () => assert.fail()), /capacity/);
  live = false;
  first.resolve();
  await assert.rejects(started, /failed/);
  await assert.rejects(cancelled, /revoked/);
  await Promise.all(others);
  assert.deepEqual(seen, [0, ...Array.from({ length: 31 }, (_, i) => i + 2)]);
});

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
