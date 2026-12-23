import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { WorkflowStore } from "../dist/core/store.js";
import { digest } from "../dist/automation/quality.js";
import { internalRunId } from "../dist/core/identifiers.js";
import { nodeOperations } from "../studio/roam-node.mjs";
import { fixture, step } from "./helpers/roam-node.mjs";

test("Only the selected future implementation can reserve a QC investigation across a Studio restart", async (t) => {
  const x = await fixture(t);
  const previous = await x.target();
  await x.pause();
  const at = await x.target();
  const request = { action: "investigate", text: "Check tabs on a blank line" };
  assert.equal((await x.act(previous, request)).status, "stale");
  assert.equal((await x.act({ ...at, taskId: "absent" }, request)).status, "stale");
  assert.equal((await x.act(at, { ...request, text: "Bearer abc" })).status, "withheld");
  const info = await x.info(at);
  assert.deepEqual(info.actions, ["investigate"]);
  assert.deepEqual(info.criteria.slice(0, 2), step.criteria);
  assert.deepEqual(info.runs, []);
  assert.equal((await x.act({ ...at, taskId: "step-2" }, request)).status, "stale");
  for (const patch of [
    { workflowId: "other" }, { project: "other" }, { action: "start" },
    { commandId: "bypass" }, { target: "bogus" }, { sessionId: "other" },
    { text: "  " }, { text: "a".repeat(4001) }, { requestId: "bad" },
  ]) assert.equal((await x.rpc("node.act", { ...at, requestId: randomUUID(), ...request, ...patch })).ok, false);
  await assert.rejects(x.engine.execute("node.act", { ...at, requestId: randomUUID(), ...request }));
  assert.equal((await x.act(at, request)).status, "accepted");
  assert.equal((await x.act(at, request)).status, "stale");
  await x.restart();
  const scope2 = await x.target();
  const saved = await x.info(scope2);
  assert.equal(saved.amendment.status, "planning");
  assert.equal(saved.amendment.instruction, request.text);
  assert.deepEqual(saved.actions, ["cancel"]);
  const cancel = { action: "cancel", amendmentId: saved.amendment.id };
  assert.equal((await x.act(scope2, { ...cancel, amendmentId: "another" })).status, "stale");
  assert.equal((await x.act({ ...scope2, taskId: "step-2" }, cancel)).status, "stale");
  assert.equal((await x.act(scope2, cancel)).status, "accepted");
  assert.deepEqual((await x.info(await x.target())).actions, ["investigate"]);
  assert.equal((await x.flow()).scheduling, "paused");
});

// Insert simulated, sealed model reports into an offline test workspace. The
// workflow, Home report, Git lookup, release decision and CAS all run normally.
const synthesisText = "Reviewed missing input. ".repeat(35) + "Check the final exception.";
function held(x, verdict, proof, exhausted = false) {
  const db = (name) => join(x.state, name + ".sqlite");
  const ledger = new AutopilotLedger(db("autopilot"));
  const agents = new AgentRegistry(db("agents"));
  const store = new WorkflowStore(db("workflows"));
  try {
    const [{ projectId, orchestraWorkspaceId, workflowId, config }] = ledger.list();
    const ids = [projectId, orchestraWorkspaceId, workflowId];
    const graph = () => store.get(...ids);
    const act = (a, key = randomUUID()) => store.act(...ids, graph().revision, key, a);
    const interventionId = graph().amendments[0].id;
    const taskId = "step-1";
    const root = join(x.state, "managed-worktrees");
    const path = join(root, readdirSync(root)[0], workflowId, taskId);
    const git = (...args) => execFileSync("git", args, { cwd: path, encoding: "utf8", stdio: "pipe" }).trim();
    writeFileSync(join(path, "tsv.mjs"), "export const parse = s => s.split('\\t');\n");
    git("add", "tsv.mjs");
    git("-c", "user.name=test", "-c", "user.email=test@example.org", "commit", "-qm", "Add TSV");
    const headSha = git("rev-parse", "HEAD");
    const seal = (seat, kind, action) => {
      const qc = seat === "qc";
      const runId = qc ? action.runId : internalRunId("task", action.taskId, 1);
      const p = { projectId, orchestraWorkspaceId, workflowId, runId, seat, kind,
        workspaceId: qc ? config.workspaces[taskId] : orchestraWorkspaceId, taskId: action.taskId,
        model: config.models[seat], prompt: "do not expose the system prompt", ...(qc && { headSha }) };
      ledger.recordLaunch(p);
      const r = { ...p, requestId: "auto:" + runId };
      agents.reserve(r);
      const b = agents.assign(r, "durable:" + digest(JSON.stringify([...ids, runId])));
      agents.update(b, "running", p.model);
      agents.record(b, { at: Date.now(), sequence: 1, kind: "message_completed", text: "Bearer private-text" });
      agents.record(b, { at: Date.now(), sequence: 2, kind: "message_completed", text: "Verifying tabs" });
      agents.update(b, "settled");
      ledger.recordReport(b, qc ? { kind: "qc", runId, at: Date.now(), verdict, summary: "Tab review",
        counterexample: "private diagnostic", checks: [{ id: 1, verdict, file: "tsv.mjs", line: 1, evidence: "Tab separator" }] }
        : { kind: "task", runId, at: Date.now(), summary: synthesisText });
      const details = "privateDiagnostic=do-not-copy";
      ledger.prepareTransition(b, kind, action, details);
      const receipt = ledger.sealEvidence(b, kind, details);
      act(action, "auto:complete:" + runId);
      agents.seal(projectId, orchestraWorkspaceId, b.sessionId, receipt.ref);
    };
    const attempt = exhausted ? config.maxAttempts : 1;
    for (let i = 1; i < attempt; ++i) {
      act({ type: "start", taskId });
      act({ type: "implementation_finished", taskId, headSha, criteriaRevision: 0, testsPassed: false });
    }
    act({ type: "start", taskId });
    act({ type: "implementation_finished", taskId, headSha, criteriaRevision: 0, testsPassed: true });
    act({ type: "plan_intervention", interventionId, rationale: "Independent audit",
      agents: [{ id: "audit", title: "Audit", role: "architect", model: "faux/faux-1" }] });
    seal("qc", "qc", { type: "qc_finalized", taskId, runId: internalRunId("qc", taskId, attempt), headSha, criteriaRevision: 0, attempt, verdict });
    const diagnosis = Object.values(graph().tasks).find((t) => t.spec.kind === "diagnosis").spec.id;
    act({ type: "start", taskId: diagnosis });
    act({ type: "complete", taskId: diagnosis });
    const synthesis = graph().amendments[0].synthesisTaskId;
    act({ type: "start", taskId: synthesis });
    const complete = { type: "complete", taskId: synthesis };
    if (proof) seal("planner", "synthesis", complete);
    else act(complete);
  } finally {
    store.close();
    agents.close();
    ledger.close();
  }
}

for (const [verdict, proof, action] of [
  ["pass", true, "accept_pass"], ["fail", true, "rework"], ["pass", false, undefined],
]) test("Roam checks a held " + verdict + " before " + (action ?? "withholding an unproved release"), async (t) => {
  const x = await fixture(t);
  await x.pause();
  await x.act(await x.target(), { action: "investigate", text: "Review missing input" });
  await x.restart(() => held(x, verdict, proof));
  const at = await x.target();
  const info = await x.info(at);
  assert.deepEqual((await x.flow()).steps.slice(0, 2).map((s) => s.status), ["held", "blocked"]);
  assert.equal(info.amendment.status, "activated");
  assert.doesNotMatch(JSON.stringify(info), /private-text|privateDiagnostic|do-not-copy|system prompt|sessionId|durable:/);
  assert.deepEqual(info.activity.map((a) => a.text), ["[withheld]", "Verifying tabs"]);
  assert.equal(info.runs[0].verdict, verdict);
  assert.equal(info.runs[0].checks[0].evidence, "Tab separator");
  assert.deepEqual(info.runs[0].files, ["tsv.mjs"]);
  assert.equal(info.runs[0].headSha, (await x.flow()).steps[0].qc.headSha);
  assert.doesNotMatch(JSON.stringify(info), /export const parse/);
  const amendmentId = info.amendment.id;
  const decide = (action) => x.act(at, { action, amendmentId });
  assert.equal((await decide("cancel")).status, "stale");
  if (verdict === "fail" || !proof) assert.equal((await decide("accept_pass")).status, "stale");
  if (!proof) {
    assert.equal((await decide("rework")).status, "stale");
    return;
  }
  assert.equal(info.amendment.summary, synthesisText);
  assert.ok(info.actions.includes(action));
  assert.equal((await decide(action)).status, "accepted");
  assert.equal((await decide(action)).status, "stale");
  const f = await x.flow();
  assert.equal(f.steps[0].status, action === "accept_pass" ? "passed" : "ready");
  assert.equal(f.steps[0].qcRounds, 1);
  assert.equal(f.scheduling, "paused");
});

test("An old session, different attempt, queued answer or lost receipt never silently redirects owner input", async () => {
  const at = { project: "alpha", workflowId: "review", taskId: "root", revision: 1, generation: 2 };
  const worker = { workflowId: "review", taskId: "root", sessionId: "old", runId: "impl-root-1",
    phase: "running", seat: "implementer", requestId: "auto:worker", model: "writer", provider: "faux" };
  const task = { spec: { id: "root", kind: "implementation", title: "Read invoices" },
    status: "running", attempts: 1, qcRounds: 0 };
  const workflow = { definition: { id: "review", title: "TSV", maxQcRounds: 3 }, revision: 1, tasks: { root: task },
    amendments: [{ id: "extra", targetTaskId: "root", status: "planning", instruction: "Audit" }] };
  const state = { workflow, auto: { generation: 2, enabled: true }, approvals: [] };
  const planner = { ...worker, runId: "plan-extra", seat: "planner", sessionId: "planner" };
  const sent = [];
  let response;
  const host = {
    async request(op, input) {
      if (op === "agents.list") return [planner, worker];
      if (op === "auto.report.state") return state;
      if (op === "agents.history") return [];
      assert.equal(op, "agents.command");
      sent.push(input);
      return response;
    },
    async inspect() {
      return { spec: task.spec, generation: 2, runs: [planner, worker].map(r => ({ ...r, id: r.runId })) };
    },
  };
  const node = nodeOperations(new Map([["alpha", host]]), { present: () => ({ posts: [] }) }, () => false, () => {});
  const info = await node("node.info", at);
  assert.ok(info.runs.every(r => r.target));
  assert.ok(info.actions.includes("cancel"));
  workflow.amendments[0].instruction = "Bearer abc";
  assert.ok(!(await node("node.info", at)).actions.includes("cancel"));
  workflow.amendments[0].instruction = "Audit";
  const request = { ...at, action: "steer", text: "Check tabs", target: info.runs[1].target, requestId: randomUUID() };
  const send = () => node("node.act", request);
  worker.sessionId = "replacement";
  assert.equal((await send()).status, "stale");
  worker.sessionId = "old";
  task.attempts++;
  assert.equal((await send()).status, "stale");
  task.attempts--;
  worker.inputState = "queued";
  assert.equal((await send()).status, "stale");
  delete worker.inputState;
  assert.equal(sent.length, 0);
  response = { status: "ok", requestId: "other" };
  assert.equal((await send()).status, "unconfirmed");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].sessionId, "old");
  assert.equal(sent[0].runId, worker.runId);
});

test("A replacement QC accepts owner controls for its own attempt but cannot receive the original reviewer's answer", async () => {
  const { recoveryRunId } = await import("../dist/automation/report-recovery.js");
  const { currentInputRun } = await import("../dist/automation/engine.js");
  const at = { project: "alpha", workflowId: "review", taskId: "root", revision: 1, generation: 2 };
  const runId = recoveryRunId("qc-root-1");
  const reviewer = { workflowId: "review", taskId: "root", runId, projectId: "alpha", orchestraWorkspaceId: "studio",
    sessionId: "durable:" + digest(JSON.stringify(["alpha", "studio", "review", runId])),
    phase: "running", seat: "qc", requestId: "auto:replacement", model: "review", provider: "faux" };
  const task = { spec: { id: "root", kind: "implementation", title: "Read invoices" },
    status: "awaiting_qc", attempts: 1, qcRounds: 0, pendingWork: { attempt: 1, headSha: "a".repeat(40), criteriaRevision: 1 } };
  const workflow = { definition: { id: "review", title: "TSV", maxQcRounds: 3 }, revision: 1,
    tasks: { root: task }, amendments: [] };
  const sent = [];
  const host = {
    async request(op, input) {
      if (op === "agents.list") return [reviewer];
      if (op === "auto.report.state") return { workflow, auto: { generation: 2, enabled: true }, approvals: [] };
      if (op === "agents.history") return [];
      assert.equal(op, "agents.command");
      sent.push(input);
      return { status: "ok", requestId: input.requestId };
    },
    async inspect() { return { spec: task.spec, generation: 2, runs: [{ ...reviewer, id: runId }] }; },
  };
  const node = nodeOperations(new Map([["alpha", host]]), { present: () => ({ posts: [] }) }, () => false, () => {});
  const info = await node("node.info", at);
  assert.equal(currentInputRun(workflow, reviewer), false);
  assert.ok(info.actions.includes("abort"));
  const target = info.runs[0].target;
  assert.ok(target);
  const send = action => node("node.act", { ...at, action, target, requestId: randomUUID(),
    ...(action !== "abort" && { text: "Check tabs" }) });
  for (const action of ["steer", "followUp", "abort"]) assert.equal((await send(action)).status, "accepted");
  assert.ok(sent.every(r => r.sessionId === reviewer.sessionId && r.runId === runId));
  task.attempts++;
  task.pendingWork.attempt++;
  assert.equal((await send("abort")).status, "stale");
  assert.equal((await node("node.info", at)).runs[0].target, undefined);
  assert.equal(sent.length, 3);
});

test("Inspector retains current controls beyond the history limit and withdraws them if the run just ended", async () => {
  const scope = { project: "app", workflowId: "billing", taskId: "tax", revision: 5, generation: 2 };
  const spec = { id: "tax", title: "Calculate tax", kind: "implementation", role: "implementer" };
  const workflow = { definition: { id: "billing", title: "Bill", maxQcRounds: 4 }, revision: 5, amendments: [],
    tasks: { tax: { spec, status: "running", attempts: 2 } } };
  const writer = { ...scope, phase: "running", requestId: "auto:worker", runId: "impl-tax-2",
    seat: "implementer", sessionId: "current" };
  const current = { id: writer.runId, phase: "running", seat: "implementer" };
  const settled = Array.from({ length: 30 }, (_, i) => ({ id: "plan-old-" + i, phase: "sealed", seat: "planner" }));
  const host = {
    async request(op) {
      if (op === "agents.list") return [writer];
      if (op === "auto.report.state") return { workflow, auto: { generation: 2 }, approvals: [] };
      if (op === "agents.history") return [];
      assert.fail(op);
    },
    async inspect() { return { spec, generation: 2, runs: [...settled, current] }; },
  };
  const node = nodeOperations(new Map([["app", host]]), { present: () => ({ posts: [] }) }, () => false, () => {});
  const info = await node("node.info", scope);
  assert.equal(info.runs.length, 24);
  assert.ok(info.runs.find(r => r.runId === writer.runId)?.target);
  assert.ok(info.actions.includes("abort"));
  // The second registry read is newer than the first.
  current.phase = "settled";
  const latest = await node("node.info", scope);
  assert.equal(latest.runs.some(r => r.target), false);
  assert.equal(latest.actions.includes("abort"), false);
  settled.length = 0;
  const history = await node("node.info", scope);
  assert.equal(history.runs[0].phase, "settled");
  assert.equal(history.runs[0].target, undefined);
});

test("A final unsuccessful QC without cascade can be closed once from the Roam inspector after restart", async (t) => {
  const x = await fixture(t);
  await x.pause();
  await x.act(await x.target(), { action: "investigate", text: "Review missing input" });
  await x.restart(() => held(x, "fail", true, true));
  const at = await x.target();
  const info = await x.info(at);
  assert.deepEqual(info.actions, ["close_failed"]);
  const amendmentId = info.amendment.id;
  const decide = (action) => x.act(at, { action, amendmentId });
  assert.equal((await decide("rework")).status, "stale");
  assert.equal((await decide("accept_pass")).status, "stale");
  assert.equal((await decide("close_failed")).status, "accepted");
  await x.restart();
  assert.equal((await decide("close_failed")).status, "stale");
  const flow = await x.flow();
  assert.deepEqual(flow.steps.slice(0, 2).map((s) => s.status), ["needs_human", "blocked"]);
  assert.equal(flow.steps[0].qcRounds, 1);
  assert.equal(flow.scheduling, "paused");
});

test("Changed paths follow the sealed review of this attempt even outside the history window", async () => {
  const scope = { project: "app", workflowId: "billing", taskId: "tax", revision: 5, generation: 2 };
  const spec = { id: "tax", title: "Calculate tax", kind: "implementation", role: "implementer" };
  const lastQc = { runId: "qc-tax-2", verdict: "pass", headSha: "b".repeat(40), attempt: 2, criteriaRevision: 1 };
  const task = { spec, status: "passed", attempts: 2, lastQc };
  const workflow = { definition: { id: "billing", title: "Bill", maxQcRounds: 4 }, revision: 5,
    amendments: [], tasks: { tax: task } };
  const review = (qc) => ({ id: qc.runId, phase: "sealed", seat: "qc",
    evidence: { runId: qc.runId, kind: "qc" },
    action: { ...qc, taskId: "tax", type: "qc_finalized" } });
  const current = review(lastQc);
  const old = review({ ...lastQc, runId: "qc-tax-1", headSha: "a".repeat(40), attempt: 1 });
  const history = Array.from({ length: 28 }, (_, i) => ({ id: "audit-" + i, phase: "sealed", seat: "planner" }));
  let paths = ["src/invoice.ts", ".env"];
  const reads = [];
  const host = {
    async request(op) {
      if (op === "agents.list") return [];
      if (op === "auto.report.state") return { workflow, auto: { generation: 2 }, approvals: [] };
      assert.fail(op);
    },
    async inspect() { return { spec, generation: 2, runs: [old, ...history, current] }; },
    async diff(...args) {
      reads.push(args);
      if (!paths) throw Error("Worktree retired");
      return paths;
    },
  };
  const node = nodeOperations(new Map([["app", host]]), { present: () => ({ posts: [] }) }, () => false, () => {});
  const load = async () => (await node("node.info", scope)).runs;
  const runs = await load();
  assert.deepEqual(reads, [["billing", lastQc.runId, true]]);
  assert.equal(runs.length, 24);
  assert.equal(runs.find(r => r.runId === old.id).files, undefined);
  assert.deepEqual(runs.find(r => r.runId === current.id).files, ["src/invoice.ts", "[withheld]"]);
  paths = [];
  assert.deepEqual((await load()).find(r => r.runId === current.id).files, []);
  paths = undefined;
  assert.equal((await load()).find(r => r.runId === current.id).files, undefined);
  reads.length = 0;
  history.length = 0;
  for (const patch of [{ headSha: old.action.headSha }, { attempt: 1 }, { verdict: "fail" }, { criteriaRevision: 2 }]) {
    current.action = { ...review(lastQc).action, ...patch };
    const mismatched = await load();
    assert.ok(mismatched.every(run => run.files === undefined));
    assert.equal(mismatched.find(r => r.runId === current.id).verdict, undefined);
  }
  current.action = review(lastQc).action;
  task.attempts++;
  await load();
  assert.deepEqual(reads, []);
});
