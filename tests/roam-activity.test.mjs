import assert from "node:assert/strict";
import test from "node:test";
import { activityReader } from "../studio/roam-activity.mjs";
import { recoveryRunId } from "../dist/automation/report-recovery.js";

const scope = { project: "invoices", workflowId: "pdf", instance: "owner", revision: 4, generation: 2 };
const t0 = Date.parse("2026-12-01T00:00:00Z");
const task = (id = "bill") => ({
  spec: { id, role: "implementer", kind: "implementation" }, status: "running", attempts: 1,
});
const worker = (id = "bill") => ({
  workflowId: scope.workflowId, taskId: id, runId: "impl-" + id + "-1", seat: "implementer",
  phase: "running", provider: "faux", model: "low", sessionId: "private-" + id,
  latestKind: "message_delta", latestText: "請求額を確認", updatedAt: new Date(t0).toISOString(),
});
const event = (id, kind, text, sessionId = "private-bill") => ({ id, kind, text, at: t0 + id, sessionId });
function fixture(mode = "workspace", speech = false) {
  const workflow = { definition: { id: "pdf" }, tasks: { bill: task() }, amendments: [], revision: 4 };
  const run = worker(), runs = [run], events = [], posts = [];
  const auto = mode === "workspace" ? { generation: 2, enabled: false } : undefined;
  const history = [];
  const host = {
    label: "invoices",
    async request(op, input) {
      if (op === "agents.list") return runs;
      if (op === "auto.report.state") return { workflow, auto };
      if (op === "get") return workflow;
      if (op === "auto.status") return auto;
      assert.equal(op, "agents.history");
      history.push(input.sessionId);
      return [...events].reverse();
    },
  };
  const engine = mode === "workspace" ? {
    activityHost: (project) => project === "invoices" && host, activityHome: () => ({ posts }),
  } : host;
  return { read: activityReader(engine, mode, scope.instance, speech), run, runs, events, history, workflow, posts };
}

test("Roam replaces rolling deltas in one DAG without replaying history or leaking private payloads", async () => {
  const { read, events, run, history } = fixture();
  events.push(event(1, "tool_started", "read"), event(2, "tool_finished", "read finished"),
    event(3, "message_completed", "Bearer hidden"), event(4, "message_completed", "Assistant message committed"),
    event(5, "thinking_delta", "hidden reasoning"), event(6, "tool_started", "bash cat file"),
    event(7, "message_completed", "other task", "wrong"), event(8, "error", "private diagnostic"),
    { ...event(9, "tool_started", "write"), at: Number.MAX_SAFE_INTEGER });
  const first = await read(scope);
  const prior = [{ kind: "tool_started", text: "read", at: t0 + 1 },
    { kind: "tool_finished", text: "read", at: t0 + 2 }];
  assert.deepEqual(first.rows, [{ taskId: "bill", runId: "impl-bill-1", seat: "implementer", model: "faux/low",
    live: true, entries: [...prior, { kind: "message_delta", text: "請求額を確認", at: t0 }] }]);
  run.latestText += "しています。";
  assert.deepEqual((await read(scope)).rows[0].entries.map(e => e.text), ["read", "read", run.latestText]);
  assert.equal(history.length, 1);
  run.latestKind = "message_completed";
  events.push(event(10, run.latestKind, run.latestText));
  const finished = await read(scope);
  assert.equal(finished.rows[0].entries.at(-1).kind, "message_completed");
  assert.equal(finished.rows[0].entries.filter(e => e.text === run.latestText).length, 1);
  await read(scope);
  assert.equal(history.length, 2);
});

test("Withholding survives a sensitive prefix scrolling off the window, and ends at the turn boundary", async () => {
  const { read, events, run } = fixture();
  const text = async () => (await read(scope)).rows[0].entries.map(e => e.text);
  for (const size of [450, 512]) {
    const tail = "を確認中".padEnd(size - 8, "。");
    run.latestText = "abcdefgh" + tail;
    assert.deepEqual(await text(), [tail]);
  }
  run.latestText = "Inspecting sk-ABC";
  assert.deepEqual(await text(), ["Inspecting"]);
  run.latestText = "Inspecting sk-ABC123456";
  assert.deepEqual(await text(), []);
  run.latestText = "漏洩".repeat(256);
  assert.deepEqual(await text(), []);
  run.latestKind = "message_completed";
  events.push(event(1, run.latestKind, run.latestText));
  assert.deepEqual(await text(), []);
  run.latestKind = "message_delta";
  run.latestText = "別の調査を開始";
  assert.deepEqual(await text(), [run.latestText]);
  run.latestKind = "tool_started";
  events.push(event(2, run.latestKind, "mm_git_diff"));
  assert.deepEqual(await text(), ["mm_git_diff"]);
});

test("A live activity scope rejects stale revisions, other instances and client-supplied session IDs", async () => {
  const { read, history } = fixture();
  for (const change of [{ project: "other" }, { workflowId: "other" }, { generation: null }, { generation: 3 },
    { revision: 5 }, { instance: "old" }, { sessionId: "private-bill" }, { revision: -1 }, { workflowId: "../pdf" }])
    await assert.rejects(read({ ...scope, ...change }));
  assert.equal(history.length, 0);
  const standalone = fixture("standalone");
  assert.equal((await standalone.read({ ...scope, generation: null })).rows.length, 1);
  await assert.rejects(standalone.read({ ...scope, generation: null, project: "other" }));
  await assert.rejects(fixture("demo").read(scope));
});

test("Exclude parked, stopping, superseded, cancelled, archived and other-workflow activity", async () => {
  const { read, run, runs, workflow, posts } = fixture();
  runs.push({ ...worker(), runId: "impl-bill-2" }, { ...worker(), seat: "planner", runId: "plan-a" },
    { ...worker(), workflowId: "other" });
  for (const state of [{ inputState: "waiting" }, { inputState: "queued" }, { abortRequested: 1 }]) {
    Object.assign(run, worker(), { inputState: null }, state);
    assert.deepEqual(await read(scope), { rows: [] });
  }
  run.abortRequested = 0;
  posts.push({ kind: "clarification", taskId: "bill", runId: run.runId });
  assert.deepEqual(await read(scope), { rows: [] });
  posts.pop();
  workflow.amendments.push({ targetTaskId: "bill", status: "planning", id: "a" });
  assert.deepEqual((await read(scope)).rows.map(r => r.runId), ["impl-bill-1", "plan-a"]);
  workflow.amendments[0].status = "cancelled";
  assert.deepEqual((await read(scope)).rows.map(r => r.runId), ["impl-bill-1"]);
  workflow.retiredTaskIds = ["bill"];
  assert.deepEqual(await read(scope), { rows: [] });
});

test("Only the matching reinspection or sealed QC appears, and active rows get the byte budget first", async () => {
  const { read, run, runs, workflow, events } = fixture();
  const bill = workflow.tasks.bill;
  bill.status = "awaiting_qc";
  bill.pendingWork = { attempt: 1 };
  run.seat = "qc";
  run.runId = recoveryRunId("qc-bill-1");
  assert.ok((await read(scope)).rows[0].live);
  bill.status = "passed";
  bill.lastQc = { runId: run.runId, attempt: 1 };
  run.phase = "sealed";
  run.evidenceRef = "private-evidence";
  run.latestKind = "agent_settled";
  assert.equal((await read(scope)).rows[0].live, false);
  bill.attempts++;
  assert.deepEqual(await read(scope), { rows: [] });
  bill.attempts--;
  for (let i = 1; i <= 40; i++) {
    const id = "copy-" + i;
    workflow.tasks[id] = task(id);
    const next = { ...worker(id), latestText: "あ".repeat(512) };
    runs.push(next);
    for (const n of [1, 2]) events.push(event(n, "message_completed", "書".repeat(512), next.sessionId));
  }
  const page = await read(scope);
  assert.ok(page.rows.length > 0 && page.rows.length <= 32);
  assert.ok(page.rows.every(r => r.live && r.entries.length === 3));
  assert.ok(Buffer.byteLength(JSON.stringify(page)) <= 128 * 1024);
});

test("A card can receive four tool calls with both start and finish receipts", async () => {
  const {read, events, run} = fixture();
  run.latestKind = "tool_finished";
  for (const [i, tool] of ["ls", "read", "edit", "write", "bash"].entries()) {
    events.push(event(2*i+1, "tool_started", tool), event(2*i+2, "tool_finished", tool + " finished"));
  }
  const entries = (await read(scope)).rows[0].entries;
  assert.equal(entries.length, 8);
  assert.deepEqual(entries.filter(e => e.kind === "tool_finished").map(e => e.text), ["read", "edit", "write", "bash"]);
});

test("Narration keeps a sealed implementation through QC without changing card rows or replaying older attempts", async () => {
  const { read, run, events, workflow } = fixture("workspace", true);
  Object.assign(run, { phase: "sealed", evidenceRef: "private", updatedAt: new Date().toISOString(), latestKind: "agent_settled" });
  Object.assign(workflow.tasks.bill, {status: "awaiting_qc", pendingWork: {attempt: 1}});
  events.push(event(1, "message_completed", "実装を確認しました。"));
  for (let n=2; n<14; n++) events.push(event(n, "tool_started", "read"));
  const result = await read(scope);
  assert.deepEqual(result.rows, []);
  assert.deepEqual(result.speech.map(r=>r.entries.map(e=>e.text)), [["実装を確認しました。"]]);
  run.abortRequested = true;
  assert.deepEqual((await read(scope)).speech, []);
  run.abortRequested = false;
  workflow.tasks.bill.attempts++;
  assert.deepEqual((await read(scope)).speech, []);
});

test("speech carries typed error receipts separately from prose, without diagnostic text", async () => {
  const { read, events } = fixture("workspace", true);
  events.push(event(1,"error","private diagnostic"), event(2,"error",""),
    event(3,"tool_finished","failed"),event(4,"error","other","wrong"));
  for(let id=5;id<16;id++) events.push(event(id,"message_completed","No errors. Approval requested."));
  const page=await read(scope);
  assert.deepEqual(page.speech[0].errors,[{id:1,at:t0+1},{id:2,at:t0+2}]);
  assert.equal(page.speech[0].entries.length,8);
  assert.equal(JSON.stringify(page).includes("private diagnostic"),false);
});
test("failed runs can alert after leaving the active graph without replaying old prose", async () => {
  const { read, run, events } = fixture("workspace", true);
  Object.assign(run,{phase:"failed",updatedAt:new Date().toISOString()});
  events.push(event(1,"message_completed","old"));
  const page=await read(scope);
  assert.deepEqual(page.speech[0].entries,[]);
  assert.equal(page.speech[0].errors.length,1);
  run.abortRequested=true;
  assert.deepEqual((await read(scope)).speech,[]);
});
