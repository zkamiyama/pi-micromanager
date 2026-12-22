import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { workspace } from "../studio/workspace.mjs";
import { AutopilotEngine } from "../dist/automation/engine.js";
import { digest } from "../dist/automation/quality.js";
test("Home rejection recorded while the other branch is being verified", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mm-homerace-"));
  const cfg = {
    projects: {},
    modelAuthFile: join(dir, "auth.json"),
    newProjectRoot: join(dir, "projects"),
    state: join(dir, "state"),
    models: [{ provider: "faux", model: "faux-1" }],
  };
  writeFileSync(cfg.modelAuthFile, "{}", { mode: 0o600 });
  const gate = Promise.withResolvers(),
    entered = Promise.withResolvers(),
    launches = [];
  const step = AutopilotEngine.prototype.step;
  let settle, app;
  t.after(async () => {
    gate.resolve();
    await app?.close();
    AutopilotEngine.prototype.step = step;
    rmSync(dir, { recursive: true, force: true });
  });
  // Stub only worker execution and its verification result. Keep Studio, control plane,
  // report and permission code, scheduler, SQLite and linked Git checkouts.
  AutopilotEngine.prototype.step = async function (record) {
    const agents = this.agents;
    this.port.launch = async (job) => {
      launches.push(job.runId);
      const {
        projectId,
        orchestraWorkspaceId,
        workflowId,
        taskId,
        runId,
        workspaceId,
        seat,
      } = job;
      const r = {
        projectId,
        orchestraWorkspaceId,
        workflowId,
        taskId,
        runId,
        workspaceId,
        seat,
        requestId: "auto:" + runId,
      };
      agents.reserve(r);
      agents.assign(r, "durable:" + digest(runId));
      const b = agents.update(
        agents.getRun(projectId, orchestraWorkspaceId, workflowId, runId),
        "running",
      );
      settle = () =>
        agents.record(b, {
          kind: "agent_settled",
          sequence: 1,
          at: Date.now(),
          text: "Agent settled",
        });
      return b;
    };
    this.port.assertCompleted = (b) => assert.equal(b.phase, "settled");
    this.port.verify = async () => {
      entered.resolve();
      await gate.promise;
      return {
        headSha: "1".repeat(40),
        clean: true,
        testsPassed: true,
        testsCompleted: true,
        details: "ok",
      };
    };
    return step.call(this, record);
  };
  const tasks = [
    {
      project: "alpha",
      goal: "Two independent changes",
      steps: ["A", "B"].map((title) => ({
        title,
        requirements: "Build fixture",
        constraints: "Offline",
        nonGoals: "No publishing",
        criteria: ["Exists", "Tested"],
        after: [],
      })),
    },
  ];
  app = await workspace(
    cfg,
    () => {},
    async () => ({ message: "ok", tasks }),
  );
  const call = (op, body = {}) => app.execute(op, body);
  const plan = await call("plan", { text: "Implement both" });
  const {
    results: [result],
  } = await call("launch", {
    batch: "parallel",
    tasks: plan.tasks,
    origin: plan.origin,
    follow: false,
  });
  assert.equal(result.started, true, result.error);
  const scope = { project: "alpha", workflowId: result.workflowId };
  const read = async () => (await call("overview")).projects[0].tasks[0];
  async function wait(check) {
    let item;
    for (let i = 0; i < 350; i++) {
      item = await read();
      const value = check(item);
      if (value) return value;
      await sleep(40);
    }
    throw Error("Timed out: " + item.status);
  }
  const getApproval = (id) =>
    wait((x) => x.home.posts.find((p) => p.approval?.runId === id));
  const a = await getApproval("impl-step-1-1");
  await call("home.decide", { ...scope, id: a.id, choice: "approved" });
  const b = await getApproval("impl-step-2-1");
  assert.deepEqual(launches, ["impl-step-1-1"]);
  settle();
  // The production scheduler unrefs its poller. Keep the fixture alive until
  // verification actually reaches the gate, including on a quiet Node 22 host.
  let timer;
  try {
    await Promise.race([
      entered.promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("Verification did not start")), 15000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  const receipt = await call("home.decide", {
    ...scope,
    id: b.id,
    choice: "rejected",
  });
  assert.equal(receipt.recorded, true);
  assert.equal((await read()).enabled, false);
  gate.resolve();
  const end = await wait(
    (x) =>
      x.workflow.tasks["step-1"].status === "awaiting_qc" &&
      x.home.posts.some(
        (p) => p.taskId === "step-2" && p.kind === "recovery",
      ) &&
      x,
  );
  assert.equal(end.enabled, false);
  assert.equal(end.declinedStep, "step-2");
  assert.deepEqual(launches, ["impl-step-1-1"]);
  assert.deepEqual(
    end.approvals
      .filter((x) => x.runId === "impl-step-2-1")
      .map((x) => x.state),
    ["rejected"],
  );
  assert.equal(end.workflow.tasks["step-2"].attempts, 0);
  await app.close();
  app = await workspace(
    cfg,
    () => {},
    async () => ({ message: "ok", tasks }),
  );
  const restored = await read();
  assert.equal(restored.enabled, false);
  assert.equal(restored.declinedStep, "step-2");
  assert.deepEqual(restored.home.posts[0].options, []);
  await assert.rejects(
    call("auto.start", { ...scope, expectedGeneration: restored.generation }),
    /declin|refus/i,
  );
  assert.equal((await read()).enabled, false);
  assert.deepEqual(launches, ["impl-step-1-1"]);
});
