import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { batchStore } from "../studio/batches.mjs";
import { planWithPi } from "../studio/workspace.mjs";
import { routingUsage } from "../studio/planner-usage.mjs";

const model = { provider: "faux", model: "fixture", externalChat: true };
function fixture(t, complete, maxTokens = 32768) {
  const state = mkdtempSync(join(tmpdir(), "planner-turns-"));
  const config = { state, projects: {}, models: [model] };
  const id = randomUUID();
  let store = batchStore(state);
  const sql = new DatabaseSync(join(state, "batches.sqlite"));
  let time = 0;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(performance, "now", () => time);
  t.mock.method(ModelRuntime, "create", async () => ({
    getModel: () => ({ provider: model.provider, id: model.model, maxTokens }),
    completeSimple: (_, ctx, opts) => complete(ctx, opts),
  }));
  t.after(() => {
    store.close();
    sql.close();
    rmSync(state, { recursive: true, force: true });
  });
  return {
    id, sql,
    advance(ms) { time += ms; t.mock.timers.tick(ms); },
    usage: () => routingUsage(state).planner,
    read: () => store.diagnostics(id, () => undefined).items[0],
    latest: () => store.diagnostics(undefined, () => undefined).items[0],
    reopen() { store.close(); store = batchStore(state); },
    plan(inspect) {
      return store.planOnce({ requestId: id }, mark => {
        mark("planner");
        return planWithPi(config, { current: "", request: "PRIVATE" }, undefined, "fixture", model,
          undefined, mark, inspect);
      }, undefined, true);
    },
  };
}

const doc = { stopReason: "toolUse", content: [
  { type: "toolCall", id: "PRIVATE", name: "mm_read_project_document", arguments: { path: "PRIVATE.md", line: 1 } },
] };
const plan = { stopReason: "stop", content: [{ type: "text", text: '{"tasks":[],"message":"PRIVATE"}' }] };

test("four independently budgeted reads do not spend the final proposal's time or tokens", async t => {
  const signals = new Set();
  const x = fixture(t, ({ tools, messages }, { signal, maxTokens }) => {
    assert.equal(signal.aborted, false);
    signals.add(signal);
    assert.equal(maxTokens, 12288);
    assert.equal(messages.length, signals.size);
    assert.equal(x.read().plannerCalls.at(-1).outcome, "pending");
    x.advance(tools.length === 2 ? 26000 : 151000);
    assert.equal(signal.aborted, false);
    return tools.length === 2 ? doc : plan;
  });
  assert.deepEqual(await x.plan(async (_, signal) => {
    signals.add(signal);
    x.advance(9000);
    assert.equal(signal.aborted, false);
    return { lines: ["PRIVATE"] };
  }), { tasks: [], message: "PRIVATE" });
  assert.equal(signals.size, 9);
  assert.equal(x.usage(), 5);
  const report = x.read();
  assert.equal(report.plannerCalls.length, 5);
  for (const [i, call] of report.plannerCalls.entries()) {
    assert.ok(call.startedAt > 0);
    assert.equal(call.budgetMs, 180000);
    assert.equal(call.phase, i === 4 ? "plan" : "read_or_plan");
    assert.equal(call.outcome, i === 4 ? "response" : "document");
    assert.equal(call.elapsedMs, i === 4 ? 151000 : 26000);
  }
  assert.equal(x.latest().plannerCalls, undefined);
  x.reopen();
  assert.deepEqual(x.read().plannerCalls, report.plannerCalls);
  assert.doesNotMatch(JSON.stringify(x.read()), /PRIVATE/);
});

test("the fifth turn reports its own deadline, not the SDK abort that follows it", async t => {
  const x = fixture(t, ({ tools }, { signal }) => {
    if (tools.length === 2) { x.advance(4500); return doc; }
    x.advance(72000);
    assert.equal(signal.aborted, false);
    x.advance(108000);
    return { stopReason: "aborted", content: [], errorMessage: "PRIVATE" };
  });
  await assert.rejects(x.plan(async () => ({ lines: [] })), /deadline/);
  assert.equal(x.usage(), 5);
  const report = x.read();
  assert.deepEqual(report.reason, { code: "model_timeout" });
  assert.deepEqual(report.plannerCalls.map(c => c.outcome), ["document", "document", "document", "document", "timeout"]);
  assert.equal(report.plannerCalls[4].elapsedMs, 180000);
  assert.equal(report.batch, false);
});

test("a local deadline wins over a late plan, with no retry, admission or late receipt", async t => {
  let resolve, entered;
  const started = new Promise(done => { entered = done; });
  const x = fixture(t, (_, { signal }) => new Promise(done => {
    resolve = done;
    entered(signal);
  }));
  const pending = x.plan();
  const signal = await started;
  x.advance(179999);
  assert.equal(signal.aborted, false);
  assert.equal(x.read().phase, "planning");
  x.advance(1);
  await assert.rejects(pending, /deadline/);
  assert.equal(signal.aborted, true);
  resolve(plan);
  await new Promise(done => setImmediate(done));
  const report = x.read();
  assert.deepEqual(report.reason, { code: "model_timeout" });
  assert.equal(report.failedAt, "model_error");
  assert.equal(report.plannerCalls[0].outcome, "timeout");
  assert.equal(report.plannerCalls[0].elapsedMs, 180000);
  assert.equal(report.batch, false);
  x.reopen();
  await assert.rejects(x.plan(), /interrupted/);
  assert.deepEqual(x.read(), report);
  assert.equal(x.usage(), 1);
});

for (const [stopReason, code, outcome] of [
  ["aborted", "model_cancelled", "cancelled"],
  ["error", "model_provider_error", "provider_error"],
  ["throw", "provider_failed", "provider_failed"],
  ["length", "model_limit", "limit"],
]) test("disambiguates provider result: " + stopReason, async t => {
  const x = fixture(t, () => {
    if (stopReason === "throw") throw Object.assign(Error("PRIVATE"), { code: "model_timeout" });
    return { stopReason, errorMessage: "PRIVATE", content: [] };
  });
  await assert.rejects(x.plan());
  assert.deepEqual(x.read().reason, { code });
  assert.equal(x.read().plannerCalls[0].outcome, outcome);
  assert.equal(x.usage(), 1);
  assert.doesNotMatch(JSON.stringify(x.read()), /PRIVATE/);
});

for (const timeout of [true, false]) test("document failures never invoke another provider: timeout=" + timeout, async t => {
  const x = fixture(t, () => doc);
  await assert.rejects(x.plan(async (_, signal) => {
    if (timeout) {
      x.advance(10000);
      assert.equal(signal.aborted, true);
      return { lines: ["PRIVATE"] };
    }
    throw Error("PRIVATE");
  }));
  assert.deepEqual(x.read().reason, { code: timeout ? "document_timeout" : "document_failed" });
  assert.equal(x.read().failedAt, "context");
  assert.equal(x.read().plannerCalls[0].outcome, "document");
  assert.equal(x.usage(), 1);
});

test("an early plan respects the provider ceiling and timing failure cannot block it", async t => {
  const x = fixture(t, (_, options) => {
    assert.equal(options.maxTokens, 4096);
    x.advance(92000);
    return plan;
  }, 4096);
  x.sql.exec("CREATE TRIGGER no_times BEFORE INSERT ON coding_planner_calls BEGIN SELECT RAISE(ABORT,'PRIVATE'); END;");
  assert.equal((await x.plan(() => assert.fail())).message, "PRIVATE");
  assert.equal(x.read().plannerCalls, undefined);
  assert.equal(x.usage(), 1);
});

test("corrupt timing data does not expose new fields, invent a call or hide a rejection", async t => {
  const x = fixture(t, () => ({ stopReason: "error" }));
  await assert.rejects(x.plan());
  const good = x.read().plannerCalls[0];
  const set = data => x.sql.prepare("UPDATE coding_planner_calls SET calls=? WHERE id=?").run(data, x.id);
  set(JSON.stringify([{ ...good, detail: "PRIVATE" }]));
  assert.deepEqual(x.read().plannerCalls, [good]);
  for (const bad of ["broken", "[null]", JSON.stringify([{ ...good, outcome: "PRIVATE" }]),
    JSON.stringify([good, good]), JSON.stringify([{ ...good, startedAt: -1 }])]) {
    set(bad);
    assert.equal(x.read().plannerCalls, undefined);
    assert.deepEqual(x.read().reason, { code: "model_provider_error" });
  }
});
