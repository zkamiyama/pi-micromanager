import test from "node:test";
import assert from "node:assert/strict";
import { sweep, mayRecall } from "../dist/core/memory.js";
import { searchHistory, manage } from "../dist/runtime/memory.js";
test("defer eviction while rent is cheaper and require an authorized sealed source", () => {
  assert.equal(sweep(false, 2, 3), false);
  assert.equal(sweep(true, 0, 100), true);
  assert.equal(mayRecall(true, false, true), false);
});
test("lookup returns matching evidence with a bounded page and literal query", () => {
  const rows = [
    { id: "impl-x-1", text: "decoder tab failure", summary: "SHA abc" },
  ];
  assert.match(searchHistory(rows, "decoder"), /abc/);
  assert.doesNotMatch(searchHistory(rows, 'bad" OR decoder'), /abc/);
  assert.match(searchHistory(rows, "", "impl-x-1"), /failure/);
});
test("sweep is sticky and never rewrites the source or recent results", () => {
  const c = {
    messages: Array.from({ length: 5 }, (_, i) => ({
      role: "toolResult",
      toolName: "read",
      toolCallId: String(i),
      content: [{ type: "text", text: "a".repeat(3000) }],
    })),
  };
  const fn = manage(12000, 1, 0);
  assert.match(fn(c).messages[0].content[0].text, /omitted/);
  assert.equal(fn(c).messages.at(-1).content[0].text.length, 3000);
  assert.equal(c.messages[0].content[0].text.length, 3000);
});
test("prioritize verified dependency metadata over unrelated branches", async () => {
  const { dependencyHistory } = await import("../dist/runtime/memory.js");
  const b = {
    phase: "sealed",
    seat: "qc",
    sessionId: "session",
    evidenceRef: "receipt",
    taskId: "dep",
    runId: "qc-dep-1",
  };
  const job = { inputs: [{ taskId: "dep", runId: b.runId, sha: "abc" }] };
  const ledger = {
    evidence: () => ({ ref: "receipt", sessionId: "session" }),
    preparedTransition: () => ({
      action: {
        type: "qc_finalized",
        taskId: "dep",
        verdict: "pass",
        headSha: "abc",
        runId: b.runId,
      },
    }),
    report: () => ({ summary: "verified upstream" }),
  };
  const agents = { getRun: () => b };
  assert.match(
    JSON.stringify(dependencyHistory(job, agents, ledger)),
    /verified upstream/,
  );
  job.inputs[0].sha = "stale";
  assert.deepEqual(dependencyHistory(job, agents, ledger), []);
});

test("a cheap cache delays repeated read pruning and missing prices disable economic sweeps", () => {
  const context = {
    messages: [0, 1, 2].map((i) => ({
      role: "toolResult",
      toolName: "read",
      toolCallId: String(i),
      content: [{ type: "text", text: "x".repeat(2000) }],
    })),
  };
  const run = (read) => {
    const trim = manage(128000, 1, read);
    for (let i = 0; i < 50; i++) {
      if (trim(context).messages[0].content[0].text.includes("omitted"))
        return i;
    }
    return Infinity;
  };
  assert.equal(run(0), Infinity);
  assert.ok(run(0.1) > run(0.8));
  assert.ok(run(0.1) < Infinity);
});

test("history paging can reach the oldest matching authorized entry", () => {
  const rows = Array.from({ length: 15 }, (_, i) => ({
    id: "run-" + i,
    summary: "record",
    text: "token " + "x".repeat(4000),
  }));
  assert.equal(JSON.parse(searchHistory(rows, "token")).length, 6);
  assert.equal(JSON.parse(searchHistory(rows, "token", "", 12)).length, 3);
  assert.equal(
    JSON.parse(searchHistory(rows, "", "run-14", 3000)).text.length,
    1006,
  );
  assert.equal(searchHistory(rows, "", "unapproved"), "Unavailable");
});
