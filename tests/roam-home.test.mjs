import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { digest } from "../dist/automation/quality.js";
import { questions } from "../dist/automation/report-projection.js";
import { cascadeStop } from "../dist/automation/stop-record.js";
import { roamDashboard } from "../studio/roam.mjs";
import { fixture, scope, step, wait } from "./helpers/roam-node.mjs";

function reply({ revision, generation, cards }, choice, fields) {
  return { ...scope, revision, generation, id: cards[0].id, choice, ...fields };
}

test("Roam replies share the original Studio approval and durable decision across a restart", async (t) => {
  const x = await fixture(t);
  const current = () => wait(async () =>
    (await x.flow()).approvals[0]?.token && x.call("home.cards", scope));
  const first = await current();
  const card = first.cards[0];
  assert.equal(first.total, 2);
  assert.equal(card.kind, "permission");
  assert.equal(card.approval.action, "git.commit");
  assert.ok(card.approval.target);
  assert.match(card.requirements, /Support tabs[\s\S]+No publication/);
  assert.deepEqual(card.criteria.slice(0, step.criteria.length), step.criteria);
  assert.match(card.criteria.at(-1), /No out-of-scope changes/);
  assert.deepEqual(card.options.map((o) => o.id), ["approved", "rejected"]);
  assert.equal(card.planner, "faux/faux-1");
  assert.doesNotMatch(JSON.stringify(first), /history|session|token|sqlite/);

  await x.pause();
  const paused = await current();
  assert.equal(paused.enabled, false);
  assert.notEqual(first.generation, paused.generation);
  assert.equal(paused.cards[0].key, card.key);
  assert.notEqual(paused.cards[0].id, card.id);
  const decision = reply(paused, "rejected");
  for (const change of [{ choice: "extend" }, { choice: "select/a" }, { answer: "extra" },
    { taskId: "step-2" }, { generation: -1 }, { id: "invalid" }, { project: "other" }])
    assert.equal((await x.rpc("home.reply", { ...decision, ...change })).ok, false);
  for (const change of [{ generation: first.generation }, { revision: paused.revision + 1 },
    { id: card.id }, { id: card.key }, { choice: "resume" }])
    assert.deepEqual(await x.call("home.reply", { ...decision, ...change }), { status: "stale" });

  assert.deepEqual(await x.call("home.reply", decision), { status: "accepted" });
  await x.restart();
  const stopped = await wait(async () => {
    const r = await x.rpc("home.cards", scope);
    return r.ok && JSON.parse(r.value).cards[0]?.kind === "recovery" && JSON.parse(r.value);
  });
  assert.deepEqual(stopped.cards[0].options, []);
  assert.equal(stopped.complete, false);
  for (const choice of ["approved", "rejected"])
    assert.deepEqual(await x.call("home.reply", { ...decision, choice }), { status: "stale" });
  const data = (await x.engine.execute("overview", { activity: {} })).projects[0].tasks[0];
  assert.equal(data.declinedStep, "step-1");
  assert.equal(data.home.history.length, 1);
  assert.equal(data.enabled, false);
});

test("Only an explicit question consults the original Home. Polls and recommendations never decide", async (t) => {
  const calls = [];
  const gate = Promise.withResolvers();
  let message = "Review the tests before approving.";
  const x = await fixture(t, {
    getModel: (provider, id) => ({ provider, id, input: ["text"] }),
    async completeSimple(model, turn) {
      calls.push({ model, tool: turn.tools[0].name, input: JSON.parse(turn.messages[0].content) });
      await gate.promise;
      if (!message) throw Error("private failure");
      return { role: "assistant", provider: model.provider, model: model.id, stopReason: "stop",
        content: [{ type: "text", text: JSON.stringify({ message, recommend: "approved" }) }] };
    },
  });
  const frame = await wait(async () => (await x.flow()).approvals[0]?.token && x.call("home.cards", scope));
  const ref = { ...scope, id: frame.cards[0].id, revision: frame.revision,
    generation: frame.generation, requestId: randomUUID() };
  const discussion = ["Owner: What is the next step?", "Home: Review the scope."];
  const ask = (extra) => x.call("home.ask", { ...ref, text: "What are the risks?", discussion, ...extra });
  const poll = () => x.call("home.advice", ref);
  assert.deepEqual(await poll(), { status: "unavailable" });
  assert.equal((await x.rpc("home.advice", { ...ref, text: "Do it" })).ok, false);
  assert.equal((await x.rpc("home.ask", { ...ref, text: "Do it", discussion, choice: "approved" })).ok, false);
  for (const input of [{ text: "" }, { text: "a ".repeat(501) }, { discussion: ["Bearer abc"] },
    { text: "api_key=never-send" }, { discussion: Array(5).fill("line") }])
    assert.deepEqual(await ask(input), { status: "withheld" });
  for (const input of [{ id: frame.cards[0].key }, { generation: ref.generation + 1 }, { revision: ref.revision + 1 }])
    assert.deepEqual(await ask(input), { status: "stale" });
  assert.equal(calls.length, 0);
  try {
    const pending = { status: "pending" };
    assert.deepEqual(await Promise.all([ask(), ask()]), [pending, pending]);
    await wait(() => calls.length);
    assert.deepEqual(await poll(), pending);
    assert.deepEqual(await ask({ text: "Other question" }), { status: "stale" });
    assert.deepEqual(await ask({ requestId: randomUUID() }), { status: "unavailable" });
  } finally { gate.resolve(); }
  await x.dashboard.owner.drain();
  const answer = { status: "answered", message, recommend: "approved" };
  assert.deepEqual(await poll(), answer);
  assert.deepEqual(await ask(), answer);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tool, "home_update");
  assert.equal(calls[0].input.ownerReply, "What are the risks?");
  assert.equal(calls[0].input.supervisorUpdate.operation, "git.commit");
  assert.deepEqual(calls[0].input.discussion, discussion);
  assert.equal(calls[0].model.id, "faux-1");
  assert.equal((await x.call("home.cards", scope)).cards[0].id, ref.id);

  for (const [response, status] of [["Bearer never-send", "withheld"], ["", "unavailable"]]) {
    message = response;
    const requestId = randomUUID();
    assert.deepEqual(await ask({ requestId }), { status: "pending" });
    await x.dashboard.owner.drain();
    assert.deepEqual(await x.call("home.advice", { ...ref, requestId }), { status });
    assert.deepEqual(await ask({ requestId }), { status });
  }
  assert.equal(calls.length, 3);
  await x.call("home.reply", reply(frame, "rejected"));
  assert.deepEqual(await poll(), { status: "stale" });
  assert.deepEqual(await ask(), { status: "stale" });
  assert.equal(calls.length, 3);
});

// Use the host's question projection. Supply only the public workspace commands
// so a test cannot accidentally depend on a native session or its transcript.
async function scenario() {
  const spec = { id: "step", kind: "implementation", title: "Timeout", description: "Verify units",
    acceptanceCriteria: ["Define the unit"], dependsOn: [] };
  const task = { spec, status: "running", attempts: 1, qcRounds: 0 };
  const workflow = { definition: { id: scope.workflowId, title: "Timeout", tasks: [spec], maxQcRounds: 2 },
    tasks: { step: task }, revision: 1, amendments: [] };
  const auto = { generation: 1, enabled: true, status: "", config: { maxAttempts: 3 } };
  const state = { workflow, auto, approvals: [], inputs: [] };
  const decisions = [];
  const calls = {
    reviewSources(...args) { return state.sources?.(...args); },
    execute(op, i) {
      if (op === "overview") {
        assert.deepEqual(i, { activity: {} });
        const { revision } = workflow, { generation, enabled } = auto;
        const posts = (state.posts ?? questions(state)).map((p) => ({
          ...p, id: digest(JSON.stringify([revision, generation, p])), revision, generation,
          previousAnswer: "private answer", planner: state.planner ?? "faux/faux-1",
        }));
        const data = { workflow, generation, enabled, status: auto.status, approvals: state.approvals, runs: state.runs,
          publication: state.publication, home: { posts, request: "private prompt" } };
        state.beforeRead?.(data);
        return { projects: [{ id: scope.project, tasks: [data] }] };
      }
      assert.equal(op, "home.decide");
      decisions.push(i);
      if (state.lost) throw Error("private error");
      return { recorded: true, choice: i.choice };
    },
    async node(op, i) {
      assert.equal(op, "node.info");
      assert.deepEqual(i, { ...scope, taskId: spec.id, revision: workflow.revision, generation: auto.generation });
      return state.review;
    },
  };
  const dashboard = roamDashboard(calls, "workspace", () => {});
  const { instance } = await dashboard.snapshot();
  const call = async (op, payload) => {
    const result = await dashboard.owner.request({ op, instance, payload: JSON.stringify(payload) });
    assert.ok(result.ok, result.error);
    return JSON.parse(result.value);
  };
  return { state, task, auto, decisions, dashboard, read: () => call("home.cards", scope), send: (i) => call("home.reply", i) };
}

test("Home relays only recognized host control scopes, never infers them from a visible pause",async()=>{
 const {auto,state,read}=await scenario();
 auto.enabled=false;auto.status="Paused by operator";
 for(const mode of [undefined,"default",true,"siblings","yolo"]){
  state.beforeRead=data=>{data.localControl=mode;};
  assert.equal((await read()).localControl,["siblings","yolo"].includes(mode)?mode:undefined);
 }
});

test("Home shows provider sign-in guidance and keeps Resume available without exposing the error", async () => {
  const { state, auto, read, send, decisions } = await scenario();
  auto.enabled = false;
  auto.status = "Paused safely: Error: Pi Durable provider authentication failed for private-provider";
  const frame = await read();
  const [card] = frame.cards;
  assert.equal(card.kind, "recovery");
  assert.match(card.question, /authentication/);
  assert.match(card.advice, /model settings.*Never paste/);
  assert.doesNotMatch(JSON.stringify(frame), /private-provider|\[withheld\]/);
  assert.deepEqual(card.options.map((o) => o.id), ["resume"]);
  assert.deepEqual(decisions, []);
  assert.deepEqual(await send(reply(frame, "resume")), { status: "accepted" });
});

test("Clarifications follow a parked question, reject changed inputs and never echo private history", async () => {
  const { state, read, send, decisions } = await scenario();
  const q = { id: "input", runId: "run", taskId: "step", question: "Which units?", category: "missing",
    impact: "Timeout", alternative: "Use seconds", evidence: "Read README", criterion: 1 };
  state.inputs = [q];
  state.runs = [{ taskId: "step", runId: "run", phase: "running", sessionId: "private session", inputState: "waiting" }];
  const first = await read();
  assert.equal(first.running, 0);
  assert.doesNotMatch(JSON.stringify(first), /private|previousAnswer|session/);
  assert.equal(first.cards[0].question, q.question);
  assert.equal(first.cards[0].options[0].id, "clarify");
  const request = reply(first, "clarify", { answer: "minutes" });
  for (const answer of [" ", "a ".repeat(351), 1])
    assert.deepEqual(await send({ ...request, answer }), { status: "withheld", reason: "length" });
  const pathReply = "検証証跡は `_tmp/mm/wb2/evidence/qualification.md`。参照先: " +
    "https://github.com/example/renderer/tree/release/main/modules/imaging at " + "a".repeat(40);
  for (const answer of ["[withheld]", "a\0b"])
    assert.deepEqual(await send({ ...request, answer }), { status: "withheld", reason: "format" });
  state.workflow.revision++;
  assert.equal((await read()).cards[0].key, first.cards[0].key);
  assert.deepEqual(await send(request), { status: "stale" });
  const before = await read();
  q.id = "new-input";
  const next = await read();
  assert.notEqual(next.cards[0].key, before.cards[0].key);
  assert.deepEqual(await send(reply(before, "clarify", { answer: "minutes" })), { status: "stale" });
  assert.equal(decisions.length, 0);
  assert.deepEqual(await send(reply(next, "clarify", { answer: ` ${pathReply} ` })), { status: "accepted" });
  assert.deepEqual(decisions, [{ ...scope, id: next.cards[0].id, choice: "clarify", answer: pathReply }]);
  assert.doesNotMatch(JSON.stringify(await read()), /qualification|github\.com|a{40}/);
  state.lost = true;
  assert.deepEqual(await send(reply(next, "clarify", { answer: "minutes" })), { status: "unconfirmed" });
  q.evidence = "api_key=never-send";
  const blocked = await read();
  assert.doesNotMatch(JSON.stringify(blocked), /never-send/);
  assert.deepEqual(blocked.cards[0].options, []);
});

test("Rework in Home and the DAG refers to the same pending attempt and invalidates stale decisions", async () => {
  const { state, task, read, send, decisions, dashboard } = await scenario();
  task.status = "ready";
  task.qcRounds = 1;
  task.lastQc = { runId: "qc-step-1", attempt: 1, verdict: "fail", criteriaRevision: 0, headSha: "a".repeat(40) };
  const rework = { attempt: 2, reason: "Empty input produced one record." };
  const approval = { workflowId: scope.workflowId, taskId: "step", target: "checkout", id: "ask", state: "pending",
    action: "git.commit", headSha: "pre-commit", runId: "impl-step-2", rework };
  state.approvals = [approval];
  const first = await read();
  assert.deepEqual(first.cards[0].approval.rework, rework);
  const { instance, flows: [flow] } = await dashboard.snapshot();
  assert.deepEqual(flow.approvals[0].rework, rework);
  const command = { ...scope, instance, action: "approve", generation: flow.generation,
    revision: flow.revision, token: flow.approvals[0].token };
  assert.ok(command.token);
  state.posts = questions(state);
  approval.rework = { attempt: 2, reason: "" };
  assert.equal((await dashboard.snapshot()).flows[0].approvals[0].token, undefined);
  assert.deepEqual((await read()).cards[0].options, []);
  delete state.posts;
  assert.equal(await dashboard.command(command), "stale");
  assert.deepEqual(await send(reply(first, "approved")), { status: "stale" });
  assert.equal(decisions.length, 0);
  const refreshed = await read();
  assert.deepEqual(refreshed.cards[0].approval.rework, approval.rework);
  assert.deepEqual(await send(reply(refreshed, "approved")), { status: "accepted" });
});

test("Integration requires a readable local target and the original review", async () => {
  const { state, task, read, send, decisions } = await scenario();
  const target = JSON.stringify(["next", "workspace", "a".repeat(40), "mm/1234567890abcdef/wk-review-0/next"]);
  const approval = { workflowId: scope.workflowId, taskId: "step", target, id: "ask", state: "pending",
    action: "git.integrate", headSha: "b".repeat(40), runId: "qc-step" };
  state.approvals = [approval];
  const first = await read();
  assert.equal(first.cards[0].approval.target, target);
  assert.equal(first.cards[0].approval.headSha, approval.headSha);
  const approve = reply(first, "approved");
  state.publication = true;
  assert.deepEqual(await send(approve), { status: "stale" });
  state.publication = false;
  approval.target = JSON.stringify(["next", "api_key=never-send", "a".repeat(40), "branch"]);
  const hidden = await read();
  assert.deepEqual(hidden.cards[0].options, []);
  assert.doesNotMatch(JSON.stringify(hidden), /never-send/);
  assert.equal(decisions.length, 0);
  approval.target = target;
  state.posts = questions(state);
  task.spec.acceptanceCriteria.push("New condition");
  assert.deepEqual(await send(approve), { status: "stale" });
  task.spec.acceptanceCriteria.pop();
  assert.deepEqual(await send(approve), { status: "accepted" });
});

test("Large conversations omit whole questions and cannot answer a missing card", async () => {
  const { state, read, send, decisions } = await scenario();
  const post = (i) => ({ kind: "clarification", taskId: "step", title: "Timeout", question: "Units?",
    advice: "日".repeat(2400), inputId: "input-" + i, runId: "run-" + i,
    options: [{ id: "clarify", label: "Answer" }] });
  state.posts = [post(32)];
  const last = await read();
  state.posts = Array.from({ length: 33 }, (_, i) => post(i));
  const partial = await read();
  assert.equal(partial.truncated, true);
  assert.ok(partial.cards.length > 0 && partial.cards.length < 32);
  assert.ok(partial.cards.every((c) => c.advice.length === 2400));
  assert.deepEqual(await send(reply(last, "clarify", { answer: "seconds" })), { status: "stale" });
  assert.equal(decisions.length, 0);
});

test("An authorized retry with a private title leaves a task-bound pause and only scheduler authority", async () => {
  const { state, task, auto, read, dashboard, decisions } = await scenario();
  auto.enabled = false;
  auto.status = cascadeStop(task.spec.id);
  state.canExtend = true;
  task.status = "ready";
  task.cascade = { limit: 1, ceiling: 3, permit: 2 };
  const visible = await read();
  assert.deepEqual(visible.cards.map(c => [c.kind, c.taskId, c.options.map(o => o.id)]),
    [["paused", "step", ["resume"]]]);
  state.workflow.definition.title = "Compare " + "a".repeat(40);
  const hidden = await read();
  assert.equal(hidden.title, "[withheld]");
  assert.deepEqual(hidden.cards.map(c => [c.kind, c.taskId, c.options]), [["paused", "step", []]]);
  const [flow] = (await dashboard.snapshot()).flows;
  assert.equal(flow.canResume, true);
  assert.equal(flow.scheduling, "paused");
  assert.equal(task.cascade.permit, 2);
  assert.deepEqual(decisions, []);
});

test("Retry requires a fully screened contract; a Git reference needs the pinned repository on every read", async () => {
  const {state, task, auto, read, send, decisions} = await scenario();
  auto.enabled = false;
  task.status = "needs_human";
  task.cascade = { limit: 1, ceiling: 3 };
  state.canExtend = true;
  const head = "a".repeat(40), file = "project/reference/check_measurements.md";
  state.workflow.definition.title = "Compare " + head;
  task.spec.description = "Compare " + head + " with " + file;
  task.spec.acceptanceCriteria.push("Verify the result. ".repeat(20));
  assert.deepEqual((await read()).cards[0].options, []);
  state.sources = (p,w,sha,paths) => p===scope.project && w===scope.workflowId && sha===head &&
    paths.length===1 && paths[0]===file;
  const visible = await read();
  assert.ok(visible.cards[0].options.some(o=>o.id==="continue"));
  assert.deepEqual(visible.cards[0].criteria,task.spec.acceptanceCriteria);
  assert.match(visible.cards[0].requirements,/project \/ reference \/ check_measurements.md/);
  assert.doesNotMatch(JSON.stringify(visible),/\[withheld\]|a{40}/);
  for(const suffix of [" password: never-send"," never-send"+"x".repeat(40)," [withheld]"," token"," "+"b".repeat(40)]){
    task.spec.description+=" "+suffix;
    const frame=await read();
    assert.deepEqual(frame.cards[0].options,[]);
    assert.doesNotMatch(JSON.stringify(frame),/never-send/);
    task.spec.description=task.spec.description.slice(0,-suffix.length-1);
  }
  state.sources=()=>false;
  assert.deepEqual(await send(reply(visible,"continue")),{status:"stale"});
  assert.equal(decisions.length,0);
});

test("Only a verified diagnosis or an eligible paused retry receives an action", async () => {
  const { state, auto, task, read, send } = await scenario();
  auto.enabled = false;
  task.status = "needs_human";
  task.cascade = { limit: 1, ceiling: 3 };
  state.canExtend = true;
  const retry = await read();
  assert.ok(retry.cards[0].options.some((o) => o.id === "continue"));
  assert.deepEqual(await send(reply(retry, "continue")), { status: "accepted" });
  auto.enabled = true;
  assert.deepEqual((await read()).cards[0].options, []);
  task.status = "held";
  const summary = "Verified. ".repeat(90) + "Final caveat.";
  state.posts = [{ kind: "intervention", taskId: "step", title: "Timeout", question: "Release?",
    advice: "Check the result", amendment: "case", report: { summary: summary.slice(0, 750) },
    options: [{ id: "accept_pass", label: "Accept" }, { id: "extend", label: "Extend" }] }];
  state.review = { actions: ["extend", "accept_pass"], amendment: { id: "case", instruction: "Check", summary } };
  const held = await read();
  assert.equal(held.cards[0].report, summary);
  assert.deepEqual(held.cards[0].options.map((o) => o.id), ["accept_pass"]);
  state.review.actions = [];
  assert.deepEqual(await send(reply(held, "accept_pass")), { status: "stale" });
});

test("Progress alone never implies completion. The host's verified result reaches the owner.", async () => {
  const { state, auto, task, read, dashboard } = await scenario();
  const graph = async () => (await dashboard.snapshot()).flows[0];
  state.runs = [{ taskId: "step", runId: "run", phase: "running" }];
  assert.equal((await read()).running, 1);
  state.runs = [];
  const qc = { runId: "qc-step", headSha: "a".repeat(40), attempt: 1, verdict: "pass" };
  Object.assign(task, { status: "passed", lastQc: qc });
  const running = await read();
  assert.equal(running.passed, 1);
  assert.equal(running.complete, false);
  assert.equal((await graph()).complete, undefined);
  assert.deepEqual(running.cards, []);
  auto.enabled = false;
  auto.status = "Paused by operator";
  const paused = await read();
  assert.equal(paused.complete, false);
  assert.equal((await graph()).complete, undefined);
  assert.equal(paused.cards[0].options[0].id, "resume");
  state.results = [{ taskId: "step", ...qc, summary: "private diagnostic" }];
  const completed = await read();
  assert.equal(completed.complete, true);
  const verified = await graph();
  assert.equal(verified.complete, true);
  assert.equal(verified.canResume, false);
  assert.doesNotMatch(JSON.stringify(verified), /diagnostic|private|summary/);
  assert.deepEqual(completed.cards[0].results, [{ taskId: "step", headSha: qc.headSha, summary: "[withheld]" }]);
  assert.deepEqual(completed.cards[0].options, []);
});

test("Home and the Task Graph require the same current, exact completion evidence", async () => {
  const { state, auto, task, read, dashboard } = await scenario();
  const qc = { runId: "qc-step", headSha: "a".repeat(40), attempt: 1, verdict: "pass" };
  Object.assign(task, { status: "passed", lastQc: qc });
  auto.enabled = false;
  state.results = [{ taskId: "step", ...qc, summary: "Reviewed" }];
  const graph = async () => (await dashboard.snapshot()).flows[0];
  for (const [name, corrupt] of Object.entries({
    revision: (p) => p.revision++,
    generation: (p) => p.generation++,
    invalid: (p) => p.id = "bad",
    run: (p) => p.results[0].runId = "other",
    commit: (p) => p.results[0].headSha = "b".repeat(40),
    other: (p) => p.results[0].taskId = "tax",
    missing: (p) => delete p.results,
    duplicate: (p) => p.results.push(p.results[0]),
    active: (_p, data) => data.runs = [{ taskId: "step", runId: "worker", phase: "running" }],
    parked: (_p, data) => data.runs = [{ taskId: "step", runId: "worker", phase: "running", inputState: "waiting" }],
    unsealed: (_p, data) => data.runs = [{ taskId: "step", runId: "worker", phase: "failed" }],
    starting: (_p, data) => data.starting = true,
    settling: (_p, data) => data.settling = true,
    reconciling: (_p, data) => data.home.reconciling = true,
    running: (_p, data) => data.enabled = true,
  })) {
    state.beforeRead = (data) => corrupt(data.home.posts[0], data);
    assert.equal((await graph()).complete, undefined, name);
    await assert.rejects(read(), undefined, name);
  }
  state.beforeRead = undefined;
  task.status = "held";
  assert.equal((await graph()).complete, undefined);
  await assert.rejects(read());
  task.status = "integrated";
  assert.equal((await graph()).complete, true);
  assert.equal((await read()).complete, true);
});

test("Technical words allow a complete review, never approval of a hidden criterion", async () => {
  const { state, task, dashboard, read, send, decisions } = await scenario();
  task.spec.title = "Tokenizer";
  task.spec.description = "Parse the secretary's task-scheduler export.";
  state.approvals = [{ workflowId: scope.workflowId, taskId: "step", target: "local", id: "ask",
    state: "pending", action: "git.commit", headSha: "pre-commit", runId: "run" }];
  const first = await read();
  assert.equal(first.cards[0].requirements, task.spec.description);
  assert.deepEqual(first.cards[0].options.map((o) => o.id), ["approved", "rejected"]);
  assert.ok((await dashboard.snapshot()).flows[0].approvals[0].token);

  task.spec.acceptanceCriteria.push("Tokenizer uses accessToken=never-send");
  const hidden = await read();
  assert.deepEqual(hidden.cards[0].options, []);
  assert.doesNotMatch(JSON.stringify(hidden), /never-send/);
  assert.equal((await dashboard.snapshot()).flows[0].approvals[0].token, undefined);
  assert.deepEqual(await send(reply(first, "approved")), { status: "stale" });
  assert.deepEqual(decisions, []);
});

test("Graph and Home invalidate the same approval when the reviewed scope changes", async () => {
  const { state, task, dashboard, decisions, read } = await scenario();
  state.approvals = [{ workflowId: scope.workflowId, taskId: "step", target: "local", id: "ask",
    state: "pending", action: "git.commit", headSha: "pre-commit", runId: "run" }];
  state.posts = questions(state);
  const { instance, flows: [flow] } = await dashboard.snapshot();
  const original = flow.approvals[0].token;
  assert.ok(original);
  const command = { instance, ...scope, revision: flow.revision, generation: flow.generation,
    action: "approve", token: original };
  for (const field of ["title", "description", "acceptanceCriteria"]) {
    const value = task.spec[field];
    task.spec[field] = Array.isArray(value) ? [...value, "New condition"] : value + " changed";
    assert.equal((await dashboard.snapshot()).flows[0].approvals[0].token, undefined, field);
    assert.deepEqual((await read()).cards[0].options, []);
    assert.equal(await dashboard.command(command), "stale");
    task.spec[field] = value;
  }
  assert.deepEqual(decisions, []);
  assert.equal(await dashboard.command(command), "ok");
  assert.equal(decisions.length, 1);
});
