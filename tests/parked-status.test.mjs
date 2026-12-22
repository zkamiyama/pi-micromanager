import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import test from "node:test";
import { WorkflowStore } from "../dist/core/store.js";
import { AgentRegistry } from "../dist/runtime/registry.js";
import {
  RunSafetyLedger,
  DEFAULT_LIMITS,
} from "../dist/security/run-safety.js";
import { messageTarget } from "../packages/renderer/workspace-state.js";
import { overviewRows } from "../packages/renderer/overview.js";
import { workspace } from "../studio/workspace.mjs";
import {
  fixture,
  model,
  workflow,
} from "./helpers/production-server-fixture.mjs";

test("Studio projects parked, queued and stopping runs even without a Home card", async (t) => {
  const x = fixture();
  const host = await workspace(
    { projects: { app: x.project }, state: x.state, models: [model] },
    () => {},
  );
  const file = (name) => join(x.state, "host-app", name + ".sqlite");
  const store = new WorkflowStore(file("workflows"));
  const agents = new AgentRegistry(file("agents"));
  const safety = new RunSafetyLedger(file("run-safety"));
  t.after(async () => {
    safety.close();
    agents.close();
    store.close();
    await host.close();
    await x.close();
  });

  const digest = (s) => createHash("sha256").update(s).digest("hex");
  const projectId = digest(x.project).slice(0, 16);
  const scope = [projectId, "main", workflow.id];
  const taskId = "task",
    runId = "impl-task-1";
  const key = digest(JSON.stringify([...scope, runId]));
  const reservation = {
    projectId,
    orchestraWorkspaceId: "main",
    workflowId: workflow.id,
    taskId,
    runId,
    seat: "implementer",
    workspaceId: "worker",
    requestId: "auto:" + runId,
  };
  store.create(projectId, "main", workflow);
  store.act(...scope, 0, "start", { type: "start", taskId });
  agents.reserve(reservation);
  const binding = agents.assign(reservation, "durable:" + key);
  agents.update(binding, "running");
  safety.reserve(key, "fixture", DEFAULT_LIMITS, Date.now());
  const check = async (inputState, running, queued, stopping) => {
    const { projects } = await host.execute("overview", { activity: null });
    const item = projects[0].tasks[0];
    const run = item.runs[0];
    assert.equal(run.inputState, inputState);
    assert.doesNotMatch(JSON.stringify(run), /private question|private answer/);
    assert.equal(messageTarget(item, taskId), running ? run : undefined);
    const rows = overviewRows(projects, { project: "app" });
    assert.equal(rows.agents.length, running);
    for (const row of [rows.projects[0], rows.workflows[0]]) {
      assert.equal(row.waiting, inputState === "waiting" ? 1 : 0);
      assert.deepEqual(
        [row.running, row.queued, row.stopping],
        [running, queued, stopping],
      );
    }
  };
  await check(undefined, 1, 0, 0);
  safety.questions.draft(key, { id: "question", question: "private question" });
  safety.questions.park(key);
  await check("waiting", 0, 0, 0);
  safety.questions.answer(key, "question", "private answer");
  await check("queued", 0, 1, 0);
  safety.questions.take(key, "question");
  await check(undefined, 1, 0, 0);
  agents.requestAbort(binding);
  await check(undefined, 0, 0, 1);
});
