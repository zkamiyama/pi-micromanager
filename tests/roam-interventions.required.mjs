// Real workspace, Git, sandbox and Pi Durable. Only the model responses are scripted.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { regressionPath } from "../dist/automation/quality.js";
import { fixture, scope, wait } from "./helpers/roam-node.mjs";

for (const action of ["steer", "followUp"]) test("Durable worker receives " + action + " once and rejects late instructions after abort", async (t) => {
  const models = createModels();
  const faux = fauxProvider({ tokensPerSecond: 100000 });
  models.setProvider(faux.provider);
  const first = Promise.withResolvers(), finish = Promise.withResolvers();
  let transcript = "";
  faux.setResponses([
    async () => { await first.promise; return fauxAssistantMessage("Checking invoices"); },
    async ({ messages }) => {
      transcript = JSON.stringify(messages.filter((m) => m.role === "user"));
      await finish.promise;
      return fauxAssistantMessage("Done");
    },
  ]);
  try {
    const x = await fixture(t, models);
    const f = await wait(async () => {
      const flow = await x.flow();
      return flow.approvals[0]?.token && flow;
    });
    const { instance } = await x.dashboard.snapshot();
    assert.equal(await x.dashboard.command({ instance, ...scope, action: "approve", token: f.approvals[0].token,
      revision: f.revision, generation: f.generation }), "ok");
    await wait(() => faux.state.callCount === 1);
    if (action === "steer") {
      const project = scope.project;
      const before = await x.call("repository.get", { project });
      const source = join(x.state, "..", "..", "future");
      execFileSync("git", ["clone", "-q", before.source, source]);
      const git = (path) => execFileSync("git", ["-C",path,"worktree","list"], {encoding:"utf8"});
      const active = git(before.source);
      assert.match(active, /wk-review-0/);
      const saved = await x.call("repository.set", {project,source,version:before.version});
      assert.equal(saved.source,source);
      assert.equal(git(before.source),active);
      assert.doesNotMatch(git(source), /wk-review-0/);
    }
    const at = await x.target();
    const info = await x.info(at);
    assert.deepEqual(info.actions, ["steer", "followUp", "abort", "investigate"]);
    const [r] = info.runs;
    assert.equal(r.seat, "implementer");
    assert.match(r.model, /faux-1/);
    assert.ok(r.target);
    assert.doesNotMatch(JSON.stringify(info), /sessionId|durable:|prompt|privateDiagnostic/);
    const input = { action, requestId: randomUUID(), text: "Verify the boundary case", target: r.target };
    assert.equal((await x.act(at, { ...input, target: "f".repeat(64) })).status, "stale");
    assert.equal((await x.act({ ...at, taskId: "step-2" }, input)).status, "stale");
    assert.equal((await x.act(at, input)).status, "accepted");
    assert.equal((await x.act(at, input)).status, "accepted");
    first.resolve();
    await wait(() => transcript);
    assert.equal(transcript.match(/Verify the boundary case/g)?.length, 1);
    const current = await x.info(at);
    assert.ok(current.activity.some((m) => m.kind === "message_completed"));
    const abort = x.act(at, { action: "abort", target: r.target });
    await wait(async () => !(await x.info(await x.target())).runs[0].target);
    finish.resolve();
    assert.equal((await abort).status, "accepted");
    assert.equal((await x.act(at, { ...input, action: "followUp" })).status, "stale");
  } finally {
    first.resolve();
    finish.resolve();
  }
});

test("A reservation holds the real QC pass until synthesis and an explicit owner's decision", async (t) => {
  const models = createModels(), faux = fauxProvider({ tokensPerSecond: 100000 });
  models.setProvider(faux.provider);
  const first = Promise.withResolvers();
  const testFile = regressionPath("node", scope.workflowId, "step-1", 1);
  const source = "invoices.mjs";
  const testBody = [
    'import test from "node:test";',
    'import assert from "node:assert/strict";',
    'import {existsSync} from "node:fs";',
    'test("invoice fields", async () => {',
    '  assert.ok(existsSync("invoices.mjs"));',
    '  const {read} = await import("../invoices.mjs");',
    '  assert.deepEqual(read("A\\t4"), ["A", "4"]);',
    '  assert.deepEqual(read(), []);',
    '});',
  ].join("\n") + "\n";
  const sourceBody = 'export const read = (text) => text ? text.split("\\t") : [];\n';
  const respond = async ({ messages }) => {
    const names = new Set(messages.filter(m => m.role === "system").flatMap(m => m.toolsAdded ?? []).map(t => t.name));
    const calls = messages.filter(m => m.role === "assistant").flatMap(m => m.content ?? []).filter(c => c.type === "toolCall");
    const called = (name, path) => calls.some(c => c.name === name && (!path || c.arguments.path === path));
    const use = (name, args) => fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
    if (names.has("mm_git_commit")) {
      await first.promise;
      if (!called("write", testFile)) return use("write", { path: testFile, content: testBody });
      if (!called("mm_red")) return use("mm_red", {});
      if (!called("write", source)) return use("write", { path: source, content: sourceBody });
      if (!called("mm_git_commit")) return use("mm_git_commit", { message: "test: implement TSV parsing" });
    } else if (names.has("mm_plan_intervention")) {
      if (!called("mm_plan_intervention")) return use("mm_plan_intervention", {
        summary: "Inspect tab boundaries.",
        agents: [{ id: "audit", title: "Read missing input case", role: "architect", model: "faux/faux-1" }],
      });
    } else if (names.has("mm_qc_report")) {
      for (const path of [source, testFile]) if (!called("read", path)) return use("read", { path });
      if (!called("mm_qc_report")) return use("mm_qc_report", {
        summary: "Regression coverage for both input cases.", verdict: "pass",
        counterexample: "Missing input returns an empty array.",
        checks: ["Splits tabs", "No file returns no rows", "No external dependencies"].map((evidence, n) =>
          ({ id: n + 1, verdict: "pass", file: source, line: 1, evidence })),
      });
    } else if (names.has("mm_task_report")) {
      if (!called("mm_task_report")) return use("mm_task_report", { summary: "No further changes required." });
    } else throw Error("Unexpected tool set");
    return fauxAssistantMessage("Review complete.");
  };
  faux.setResponses(Array.from({ length: 40 }, () => respond));
  const x = await fixture(t, models);
  try {
    const f = await wait(async () => {
      const flow = await x.flow();
      return flow.approvals[0]?.token && flow;
    });
    const { instance } = await x.dashboard.snapshot();
    assert.equal(await x.dashboard.command({ instance, ...scope, action: "approve", token: f.approvals[0].token,
      revision: f.revision, generation: f.generation }), "ok");
    await wait(() => faux.state.callCount === 1);
    const ticket = await x.act(await x.target(), { action: "investigate", text: "Check missing input and tabs" });
    assert.equal(ticket.status, "accepted");
    first.resolve();
    const ready = await wait(async () => {
      const flow = await x.flow();
      if (!flow.steps.some(s => s.id.startsWith("synthesis-") && s.status === "done")) return;
      const data = await x.rpc("node.info", await x.target());
      const info = data.ok && JSON.parse(data.value);
      return info && info.actions.includes("accept_pass") && info;
    }, 60000);
    const { steps } = await x.flow();
    assert.equal(steps.find(s => s.id === "step-1").status, "held");
    assert.equal(steps.find(s => s.id === "step-2").status, "blocked");
    assert.equal(ready.amendment.status, "activated");
    assert.equal(ready.amendment.summary, "No further changes required.");
    assert.ok(ready.actions.includes("rework"));
    const qc = ready.runs.find(r => r.seat === "qc");
    assert.equal(qc.verdict, "pass");
    assert.equal(qc.checks.length, 3);
    assert.deepEqual(qc.files.sort(), [source, testFile].sort());
    const at = await x.target();
    const approval = { action: "accept_pass", amendmentId: ready.amendment.id };
    assert.equal((await x.act(at, approval)).status, "accepted");
    assert.equal((await x.act(at, approval)).status, "stale");
    assert.equal((await x.flow()).steps.find(s => s.id === "step-1").status, "passed");
  } catch (error) {
    const { projects } = await x.engine.execute("overview", { activity: {} });
    const task = projects[0].tasks[0];
    t.diagnostic(JSON.stringify({ status: task.status, steps: (await x.flow()).steps.map(s => [s.id, s.status]),
      calls: faux.state.callCount, phases: task.runs.map(r => [r.seat, r.phase]) }));
    throw error;
  } finally {
    first.resolve();
  }
});
