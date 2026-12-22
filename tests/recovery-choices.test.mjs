import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkflowStore } from "../dist/core/store.js";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { AutopilotEngine, planNext } from "../dist/automation/engine.js";
import { questions } from "../dist/automation/report-projection.js";
import { digest } from "../dist/automation/quality.js";
import { Supervision } from "../dist/automation/supervision.js";
import { reportCommand } from "../dist/automation/workflow-reports.js";
import { DEFAULT_LIMITS, RunSafetyLedger } from "../dist/security/run-safety.js";

const scope = ["project", "studio", "parallel"];
const model = { provider: "fixture", model: "one" };
const cascade = { limit: 3, ceiling: 4, fingerprint: "a".repeat(64) };
const choices = (posts, id) =>
  posts.filter((p) => p.options.some((o) => o.id === id)).map((p) => p.taskId);

function fixture(t) {
  const path = mkdtempSync(join(tmpdir(), "mm-branches-"));
  const store = new WorkflowStore(join(path, "graph.sqlite"));
  const agents = new AgentRegistry(join(path, "agents.sqlite"));
  const ledger = new AutopilotLedger(join(path, "auto.sqlite"));
  const file = join(path, "safety.sqlite");
  let safety = new RunSafetyLedger(file);
  const graph = () => store.get(...scope);
  const record = () => ledger.get(...scope);
  const keyOf = (runId) => digest(JSON.stringify([...scope, runId]));
  const row = (b) => safety.questions.current(keyOf(b.runId));
  const durable = {
    usage: () => ({}),
    waiting: (b) => (row(b)?.parked ? JSON.parse(row(b).body) : undefined),
    queued: (b) => !!row(b)?.answer,
  };
  const supervisor = new Supervision({
    store,
    agents,
    ledger,
    durable,
    supervisor: { status: (r) => r },
    permissions: { list: () => [] },
  });
  const continued = [];
  const engine = new AutopilotEngine(store, agents, ledger, {
    waiting: durable.waiting,
    queued: durable.queued,
    async continueInput(binding) {
      continued.push(binding.runId);
      safety.questions.take(keyOf(binding.runId), "units-" + binding.taskId);
    },
  });
  t.after(async () => {
    await engine.stop();
    safety.close();
    store.close();
    agents.close();
    ledger.close();
    rmSync(path, { recursive: true, force: true });
  });
  store.create(scope[0], scope[1], {
    id: scope[2],
    title: "Independent steps",
    maxQcRounds: 4,
    maxParallelByRole: {
      implementer: 3,
      reviewer: 2,
      architect: 1,
      planner: 1,
    },
    tasks: ["left", "right"].map((id) => ({
      id,
      title: id,
      role: "implementer",
      kind: "implementation",
      dependsOn: [],
    })),
  });
  ledger.save(...scope, {
    models: { implementer: model, qc: model, architect: model, planner: model },
    workspaces: {
      left: "worker-a",
      right: "worker-b",
      "left-alt-2": "worker-c",
    },
    maxAttempts: 4,
    convergenceMode: "parallel",
    test: { file: "node", args: ["--test"] },
  });
  ledger.setStatus(...scope, false, "Cascade exhausted for left. Owner review required.");
  function act(action) {
    const revision = graph().revision;
    return store.act(...scope, revision, "command-" + revision, action);
  }
  function exhaust(taskId) {
    for (let i = 1; i <= cascade.limit; i++) {
      act({ type: "start", taskId, cascade });
      act({
        type: "implementation_finished",
        taskId,
        testsPassed: false,
        headSha: "a".repeat(40),
        criteriaRevision: i,
      });
    }
  }
  function park(taskId = "right") {
    act({ type: "start", taskId, cascade });
    const runId = "impl-" + taskId + "-1";
    const key = keyOf(runId);
    const b = {
      projectId: scope[0],
      orchestraWorkspaceId: scope[1],
      workflowId: scope[2],
      workspaceId: record().config.workspaces[taskId],
      taskId,
      runId,
      seat: "implementer",
      requestId: "auto:" + runId,
    };
    agents.reserve(b);
    agents.update(agents.assign(b, "durable:" + key), "running");
    safety.reserve(key, "fixture", DEFAULT_LIMITS, Date.now());
    safety.questions.draft(key, {
      id: "units-" + taskId,
      question: "What unit?",
      impact: "Timeout",
      alternative: "Use seconds",
      category: "missing",
      criterion: 1,
      evidence: "README",
    });
    safety.questions.park(key);
  }
  function answerAndReopen(taskId = "right") {
    safety.questions.answer(keyOf("impl-" + taskId + "-1"), "units-" + taskId, "milliseconds");
    safety.close();
    safety = new RunSafetyLedger(file);
  }
  return {
    graph,
    record,
    ledger,
    act,
    exhaust,
    park,
    answerAndReopen,
    continued,
    posts: async () => questions(await supervisor.reportSnapshot(...scope)),
    tick: () => engine.tick(record()),
  };
}

test("A failed comparison cannot hide recovery or an authorized retry on an independent branch", async (t) => {
  const x = fixture(t);
  x.act({
    type: "compare_future",
    source: "home",
    target: "left",
    attemptLimit: 4,
    approaches: ["Stream", "Buffer"],
    reason: "Compare throughput",
  });
  for (const id of ["left", "left-alt-2", "right"]) x.exhaust(id);
  const before = await x.posts();
  assert.deepEqual(choices(before, "continue").sort(), ["left", "left-alt-2", "right"]);
  assert.deepEqual(choices(before, "resume"), []);
  x.act({ type: "resolve_cascade", taskId: "right", decision: "reset-qc" });
  const after = await x.posts();
  assert.deepEqual(choices(after, "resume"), ["right"]);
  assert.deepEqual(choices(after, "continue").sort(), ["left", "left-alt-2"]);
  assert.deepEqual(planNext(x.graph(), [], x.record().config), {
    action: "start",
    taskId: "right",
  });
  assert.equal(x.record().enabled, false);
});

test("A queued answer survives reopening beside a cascade stop and needs a separate Resume", async (t) => {
  const x = fixture(t);
  x.exhaust("left");
  x.park();
  assert.deepEqual(choices(await x.posts(), "clarify"), ["right"]);
  x.answerAndReopen();
  await x.tick();
  assert.deepEqual(x.continued, []);
  const posts = await x.posts();
  assert.deepEqual(choices(posts, "resume"), ["right"]);
  assert.deepEqual(choices(posts, "clarify"), []);
  assert.deepEqual(choices(posts, "continue"), []);
  assert.doesNotMatch(JSON.stringify(posts), /milliseconds|What unit/);
  const paused = posts.find((p) => p.kind === "paused");
  assert.match(paused.question, /queued/i);
  assert.equal(paused.runId, "impl-right-1");
  assert.equal(paused.inputId, "units-right");
  const command = reportCommand(
    scope[2],
    {
      ...paused,
      revision: x.graph().revision,
      generation: x.record().generation,
    },
    "resume",
  );
  assert.equal(command.operation, "auto.start");
  x.ledger.setStatus(...scope, true, "Owner resumed");
  await x.tick();
  await x.tick();
  assert.deepEqual(x.continued, ["impl-right-1"]);
  assert.equal(x.graph().tasks.right.attempts, 1);
  assert.equal(x.graph().tasks.left.status, "needs_human");
});

test("One scheduling confirmation covers queued replies without answering a different question", async (t) => {
  const x = fixture(t);
  x.ledger.setStatus(...scope, false, "Paused by operator");
  x.park("left");
  x.park("right");
  x.answerAndReopen("right");
  const first = await x.posts();
  assert.deepEqual(choices(first, "resume"), ["right"]);
  assert.deepEqual(choices(first, "clarify"), ["left"]);
  x.answerAndReopen("left");
  const both = await x.posts();
  assert.equal(choices(both, "resume").length, 1);
  assert.match(both[0].question, /2 replies/);
  for (const status of [
    "Implementation permission denied for left",
    "Manual reconciliation required",
    "Paused safely: Error: Missing prior tier receipt",
  ]) {
    x.ledger.setStatus(...scope, false, status);
    assert.deepEqual(choices(await x.posts(), "resume"), []);
    await x.tick();
  }
  assert.deepEqual(x.continued, []);
});
