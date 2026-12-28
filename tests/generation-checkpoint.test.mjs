import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import {
  inspectGeneration,
  stopReceipt,
  treeSeal,
  inspectStoredGeneration,
} from "../dist/runtime/generation-checkpoint.js";
import { DurableRunHost } from "../dist/runtime/durable-runner.js";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { DEFAULT_LIMITS, RunSafetyLedger } from "../dist/security/run-safety.js";
import { parseProductionPolicy, installProductionPolicy } from "../dist/security/policy.js";
const hash = (v) => createHash("sha256").update(v).digest("hex");
const key = hash("logical run"),
  proof = hash("model-only");

test("one continuation segment charges interrupted work, parks questions and keeps original uncertainty", () => {
  const dir = mkdtempSync(join(tmpdir(), "generation-")),
    file = join(dir, "safety.sqlite");
  const s = new RunSafetyLedger(file),
    now = Date.now(),
    limits = { ...DEFAULT_LIMITS, maxModelRequests: 2 };
  try {
    s.reserve(key, "contract", limits, now - 2000);
    s.trackInput(key, "mm:" + key);
    s.consume(key, "model");
    s.consume(key, "tool");
    assert.throws(() => s.continueGeneration(key, proof, now - 1500));
    s.finish(key, "uncertain");
    assert.equal(s.occupied(), 1);
    for (const at of [now - 3000, now + 5000, NaN])
      assert.throws(() => s.continueGeneration(key, proof, at, now));
    const segment = s.continueGeneration(key, proof, now - 1500, now);
    assert.equal(segment.deadline, now + limits.maxRunMs - 500);
    assert.equal(segment.requests, 1);
    assert.equal(segment.tools, 1);
    assert.throws(() => s.continueGeneration(key, proof, now));
    s.questions.draft(key, { id: "question", question: "Which test?", criterion: 1 });
    s.questions.park(key);
    assert.equal(s.occupied(), 0);
    s.questions.answer(key, "question", "Use the first one.");
    s.questions.take(key, "question");
    assert.equal(s.occupied(), 1);
    s.consume(key, "model");
    assert.throws(() => s.consume(key, "model"), /budget/);
    assert.equal(s.get(key).outcome, "failed");
    assert.equal(s.occupied(), 0);
    assert.throws(() => s.finish(key, "completed"));
    const db = new DatabaseSync(file, { readOnly: true });
    assert.equal(db.prepare("SELECT outcome FROM safety_runs").get().outcome, "uncertain");
    db.close();
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("refuse tools in flight, mismatched or extra inputs, incomplete results and prior side effects", async () => {
  const record = {
    kind: "pi.generation",
    id: 5,
    conversationId: 1,
    background: false,
    abortRequested: false,
    state: {
      status: "pending",
      checkpoint: { phase: "request", attempt: 1, model: { provider: "p", modelId: "m" }, cutoff: 4 },
    },
  };
  const input = {
    id: 1,
    entry: 2,
    requestId: "mm:" + key,
    type: "input",
    status: "placed",
    conversationId: 1,
  };
  const spec = { key, provider: "p", model: "m", tools: 1, requests: 2 };
  const base = { scheduling: "paused", tasks: [{ record }], submissions: [input] };
  const entries = [
    { id: 2, kind: "pi.user" },
    {
      id: 3,
      kind: "pi.assistant",
      byTaskId: 11,
      model: [
        { role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", id: "a", name: "bash" }] },
      ],
    },
    {
      id: 4,
      kind: "pi.tool-result",
      byTaskId: 12,
      model: [{ role: "toolResult", toolCallId: "a", toolName: "bash", isError: true }],
    },
  ];
  const check = (view, items = entries, params = spec) =>
    inspectGeneration(
      {
        inspect: async () => view,
        commit: async (f) =>
          f({
            scanEntries: async () => ({ items }),
            task: async (id) => ({
              id,
              conversationId: 1,
              kind: id === 11 ? "pi.generation" : "pi.tool",
              input: { assistant: 3, callId: "a" },
              owner: 11,
              state: { status: "terminal", outcome: { status: "completed" } },
            }),
          }),
      },
      params,
    );
  assert.match(await check(base), /^[a-f0-9]{64}$/);
  for (const patch of [
    { scheduling: "running" },
    { tasks: [{ record }, { record }] },
    { submissions: [input, input] },
    { submissions: [{ ...input, status: "done" }] },
    ...[
      { kind: "pi.tool" },
      { abortRequested: true },
      { background: true },
      { state: { status: "pending", checkpoint: { phase: "execute" } } },
    ].map((p) => ({ tasks: [{ record: { ...record, ...p } }] })),
  ])
    await assert.rejects(check({ ...base, ...patch }));
  await assert.rejects(check(base, entries.slice(0, -1)));
  await assert.rejects(check(base, entries, { ...spec, tools: 2 }));
  for (const name of ["mm_windows_build", "mm_windows_stage_c", "mm_windows_stage_c_evidence", "mm_git_commit", "mm_task_report", "mm_request_input"]) {
    const fake = structuredClone(entries);
    fake[1].model[0].content[0].name = name;
    fake[2].model[0].toolName = name;
    await assert.rejects(check(base, fake));
  }
});
if (process.env.MM_REQUIRE_SANDBOX === "1")
  test("real Pi generation interrupted after sandboxed write resumes once without replay", async () => {
    const dir = mkdtempSync(join(tmpdir(), "resume-model-")),
      data = join(dir, "state"),
      cwd = join(dir, "writer");
    mkdirSync(data, { mode: 0o700 });
    const main = join(dir, "project");
    mkdirSync(main);
    const git = (...args) => execFileSync("/usr/bin/git", ["-C", main, ...args], { stdio: "pipe" });
    git("init", "-q");
    git(
      "-c",
      "user.name=fixture",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--allow-empty",
      "-m",
      "base",
    );
    git("worktree", "add", "-b", "mm/" + hash('["p","main"]').slice(0, 16) + "/wf/a", cwd);
    const b = {
      projectId: "p",
      orchestraWorkspaceId: "main",
      workflowId: "wf",
      taskId: "a",
      runId: "impl-a-1",
      workspaceId: "wt",
      seat: "implementer",
      requestId: "auto:impl-a-1",
    };
    const model = { provider: "faux", model: "faux-1" },
      prompt = "Record the result once.";
    const agents = new AgentRegistry(join(data, "agents.sqlite")),
      ledger = new AutopilotLedger(join(data, "ledger.sqlite"));
    ledger.recordLaunch({
      ...b,
      kind: "implementation",
      dialogue: { native: true, attempt: 1 },
      model,
      prompt,
    });
    const policy = parseProductionPolicy({ mode: "local-owner", projectRoots: [main], models: [model] });
    const uninstall = installProductionPolicy(data, policy);
    const f = fauxProvider({ tokensPerSecond: 250 }),
      models = createModels();
    models.setProvider(f.provider);
    let stopped;
    const callbacks = {
      dataDirectory: data,
      agents,
      ledger,
      models,
      activity: (b, e) => agents.record(b, e),
      changed() {},
      wake() {},
      report() {},
      modelStop(r, c) {
        stopped = stopReceipt(r, 1, 2, treeSeal(c, r, policy.maxWorkspaceBytes));
        ledger.recordQuality(r, "host-stop", JSON.stringify(stopped));
      },
    };
    const make = () => new DurableRunHost(callbacks),
      current = () => agents.getRun("p", "main", "wf", "impl-a-1");
    const wait = async (f) => {
      const end = Date.now() + 12000;
      while (!f()) {
        if (Date.now() > end) throw Error("Timeout");
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    let h = make();
    try {
      f.setResponses([
        fauxAssistantMessage([fauxToolCall("bash", { command: "echo done >> result" }, { id: "once" })], {
          stopReason: "toolUse",
        }),
        fauxAssistantMessage("delayed ".repeat(5000)),
      ]);
      await h.launch({ reservation: b, kind: "implementation", cwd, model, prompt });
      await wait(() => f.state.callCount === 2);
      await h.close();
      const old = current();
      assert.equal(old.phase, "uncertain");
      assert.equal(old.abortRequested, 1);
      assert.ok(stopped);
      const path = join(data, "durable-runs", old.sessionId.slice(8) + ".sqlite");
      const spec = {
        key: old.sessionId.slice(8),
        provider: model.provider,
        model: model.model,
        tools: 1,
        requests: 2,
      };
      assert.match(await inspectStoredGeneration(path, spec), /^[0-9a-f]{64}$/);
      h = make();
      f.setResponses([fauxAssistantMessage("done")]);
      const activate = () => () => {};
      await assert.rejects(
        h.continueModel(old, cwd, { ...stopped, tree: "a".repeat(64) }, undefined, activate),
        /worktree changed/,
      );
      await h.continueModel(old, cwd, stopped, undefined, activate);
      await wait(() => current().phase === "settled");
      h.assertProvedCompleted(current());
      assert.equal(current().sessionId, old.sessionId);
      assert.equal(readFileSync(join(cwd, "result"), "utf8"), "done\n");
      assert.equal(h.usage([current()]).requests, 3);
      await assert.rejects(h.continueModel(old, cwd, stopped, undefined, activate));
    } finally {
      await h.close();
      uninstall();
      ledger.close();
      agents.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
