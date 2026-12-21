import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { openStudio } from "../studio/server.mjs";
import { WorkflowStore } from "../dist/core/store.js";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import {
  fixture,
  model,
  runGit,
  workflow,
} from "./helpers/production-server-fixture.mjs";

test("Studio diff stays bound to the requested sealed QC attempt", async (t) => {
  const x = fixture();
  const app = await openStudio({
    project: x.project,
    state: x.state,
    models: [model],
  });
  const store = new WorkflowStore(join(x.state, "workflows.sqlite"));
  const agents = new AgentRegistry(join(x.state, "agents.sqlite"));
  const ledger = new AutopilotLedger(join(x.state, "autopilot.sqlite"));
  t.after(async () => {
    ledger.close();
    agents.close();
    store.close();
    await app.close();
    await x.close();
  });
  const call = async (op, payload, status = 200) => {
    const r = await app.inject({
      method: "POST",
      url: "/api/" + op,
      payload,
      headers: {
        host: app.authority,
        origin: "http://" + app.authority,
        authorization: "Bearer " + app.secret,
      },
    });
    assert.equal(r.statusCode, status, r.body);
    return r.json();
  };
  await call("create", workflow);
  const workflowId = workflow.id,
    taskId = "task";
  const plan = await call("auto.worktree.preview", { workflowId, taskId });
  const { path } = await call("auto.worktree.create", {
    workflowId,
    planId: plan.id,
  });
  const { id: workspaceId, projectId } = await app.workspace(path);
  const scope = [projectId, "main", workflowId];
  const act = (key, action) =>
    store.act(...scope, store.get(...scope).revision, key, action);
  const base = {
    projectId,
    orchestraWorkspaceId: "main",
    workflowId,
    taskId,
    workspaceId,
    seat: "qc",
  };

  // The repository and worktree are real. Seed the two reviews through the
  // same persistence interfaces used by the scheduler, without model calls.
  const review = (attempt, verdict) => {
    writeFileSync(join(path, "README.fixture"), "version " + attempt + "\n");
    runGit(path, "commit", "-am", "Attempt " + attempt);
    const headSha = execFileSync(
      "/usr/bin/git",
      ["-C", path, "rev-parse", "HEAD"],
      { encoding: "utf8" },
    ).trim();
    act("start-" + attempt, { type: "start", taskId });
    act("finish-" + attempt, {
      type: "implementation_finished",
      taskId,
      headSha,
      criteriaRevision: 0,
      testsPassed: true,
    });
    const runId = "qc-task-" + attempt;
    const reservation = { ...base, runId, requestId: "auto:" + runId };
    agents.reserve(reservation);
    const sessionId = "durable:" + String(attempt).repeat(64);
    const run = agents.assign(reservation, sessionId);
    agents.update(run, "settled");
    const action = {
      type: "qc_finalized",
      taskId,
      runId,
      headSha,
      criteriaRevision: 0,
      attempt,
      verdict,
    };
    const details = "QC " + verdict + " " + headSha;
    ledger.prepareTransition(run, "qc", action, details);
    const evidence = ledger.sealEvidence(run, "qc", details);
    act("auto:complete:" + runId, action);
    agents.seal(projectId, "main", sessionId, evidence.ref);
    return action;
  };
  const first = review(1, "fail");
  const latest = review(2, "pass");
  const diff = async (run) =>
    (await call("diff", { workflowId, runId: run.runId })).text;
  assert.ok((await diff(latest)).startsWith("commit " + latest.headSha));
  assert.ok((await diff(first)).startsWith("commit " + first.headSha));

  const pending = { ...base, runId: "pending", requestId: "auto:pending" };
  agents.reserve(pending);
  await call("diff", { workflowId, runId: pending.runId }, 400);
  const binding = agents.assign(pending, "durable:" + "a".repeat(64));
  agents.update(binding, "settled");
  ledger.prepareTransition(
    binding,
    "qc",
    { ...first, runId: pending.runId },
    "Wrong session",
  );
  const evidence = ledger.sealEvidence(
    { ...binding, sessionId: "durable:" + "b".repeat(64) },
    "qc",
    "Wrong session",
  );
  agents.seal(projectId, "main", binding.sessionId, evidence.ref);
  await call("diff", { workflowId, runId: pending.runId }, 400);
  await call("diff", { workflowId: "other", runId: first.runId }, 400);
  agents.reserve({ ...pending, projectId: "other", runId: "foreign" });
  await call("diff", { workflowId, runId: "foreign" }, 400);

  // The project's activity list only exposes its most recent 200 runs.
  for (let n = 0; n < 200; n++)
    agents.reserve(
      { ...base, seat: "planner", runId: "new-" + n, requestId: "new-" + n },
      "2099-01-01T00:00:00Z",
    );
  assert.ok((await diff(first)).startsWith("commit " + first.headSha));
});
