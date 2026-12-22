import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { openStudio } from "../studio/server.mjs";
const repo = () => mkdtempSync(join(tmpdir(), "studio-test-"));
test("Studio enforces local access, simulation isolation and revision checks", async (t) => {
  const app = await openStudio({});
  t.after(() => app.close());
  const req = (op, input = {}, headers = {}) =>
    app.inject({
      method: "POST",
      url: "/api/" + op,
      payload: input,
      headers: {
        host: app.authority,
        origin: "http://" + app.authority,
        authorization: "Bearer " + app.secret,
        ...headers,
      },
    });
  assert.equal(
    (await req("snapshot", {}, { authorization: "bad" })).statusCode,
    403,
  );
  assert.equal(
    (await req("snapshot", {}, { origin: "https://example.org" })).statusCode,
    403,
  );
  assert.equal(
    (await req("snapshot", {}, { host: "example.org" })).statusCode,
    403,
  );
  const state = (await req("snapshot")).json();
  assert.equal(state.demo, true);
  assert.equal(
    (await req("snapshot", { workflowId: "missing" })).json().workflow,
    undefined,
  );
  assert.equal((await req("auto.start")).statusCode, 400);
  const cmd = {
    workflowId: state.workflow.definition.id,
    expectedRevision: state.workflow.revision,
    commandId: randomUUID(),
    action: { type: "start", taskId: "api" },
  };
  assert.equal((await req("act", cmd)).statusCode, 200);
  assert.equal((await req("act", cmd)).statusCode, 200);
  assert.equal(
    (await req("act", { ...cmd, commandId: randomUUID() })).statusCode,
    400,
  );
  assert.equal(
    (await req("snapshot")).json().workflow.tasks.api.status,
    "running",
  );
});
test("Standalone host persists a workflow, resolves an owned Git worktree, and rejects simulated transitions", async (t) => {
  const root = repo(),
    project = join(root, "repo"),
    state = join(root, "state");
  const git = (...a) => execFileSync("/usr/bin/git", a);
  git("init", "-q", "-b", "main", project);
  writeFileSync(join(project, "file"), "seed");
  git("-C", project, "add", "file");
  git(
    "-C",
    project,
    "-c",
    "user.name=Demo",
    "-c",
    "user.email=test@example.org",
    "commit",
    "-qm",
    "seed",
  );
  const config = {
    project,
    state,
    models: [{ provider: "faux", model: "faux-1" }],
  };
  let app = await openStudio(config);
  t.after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });
  const req = async (op, input = {}) => {
    const r = await app.inject({
      method: "POST",
      url: "/api/" + op,
      payload: input,
      headers: {
        host: app.authority,
        origin: "http://" + app.authority,
        authorization: "Bearer " + app.secret,
      },
    });
    return r;
  };
  const def = {
    id: "task-flow",
    title: "Hello",
    maxQcRounds: 2,
    maxParallelByRole: {
      implementer: 1,
      planner: 1,
      architect: 1,
      reviewer: 1,
    },
    permissions: { default: "deny", actions: { "git.commit": "ask" } },
    tasks: [
      {
        id: "one",
        title: "First",
        kind: "implementation",
        role: "implementer",
        description: "demo",
        acceptanceCriteria: ["pass"],
        dependsOn: [],
      },
    ],
  };
  const a = await req("create", def);
  assert.equal(a.statusCode, 200, a.body);
  const scope = { workflowId: def.id };
  assert.equal(
    (
      await req("act", {
        ...scope,
        expectedRevision: 0,
        commandId: randomUUID(),
        action: { type: "start", taskId: "one" },
      })
    ).statusCode,
    400,
  );
  const plan = await req("auto.worktree.preview", { ...scope, taskId: "one" });
  assert.equal(plan.statusCode, 200, plan.body);
  const tree = await req("auto.worktree.create", {
    ...scope,
    planId: plan.json().id,
  });
  assert.equal(tree.statusCode, 200, tree.body);
  const w = await app.workspace(tree.json().path);
  assert.equal(w.isMain, false);
  await assert.rejects(app.workspace(project + "/other"));
  await app.close();
  app = await openStudio(config);
  assert.equal(
    (await req("snapshot", scope)).json().workflow.definition.title,
    "Hello",
  );
  const model = config.models[0];
  const settings = {
    runtime: "durable",
    workspaces: { one: w.id },
    managedWorktrees: true,
    models: { planner: model, implementer: model, qc: model, architect: model },
    test: {
      file: "node",
      args: ["--test"],
      timeoutMs: 10000,
      execution: "sandbox",
    },
    maxAttempts: 1,
  };
  const setup = await req("auto.configure", { ...scope, config: settings });
  assert.equal(setup.statusCode, 200, setup.body);
  assert.equal((await req("auto.start", scope)).statusCode, 400);
  const atSetup = setup.json().generation;
  const start = await req("auto.start", { ...scope, expectedGeneration: atSetup });
  assert.equal(start.statusCode, 200, start.body);
  let view;
  for (let i = 0; i < 40; i++) {
    view = (await req("snapshot", scope)).json();
    if (view.permissions.approvals.length) break;
    await new Promise((r) => setTimeout(r, 125));
  }
  const approval = view.permissions.approvals[0];
  assert.equal(approval?.state, "pending", view.auto.status);
  assert.equal(
    (
      await req("auto.permission.decide", {
        workflowId: "other",
        approvalId: approval.id,
        decision: "approved",
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await req("auto.permission.decide", {
        ...scope,
        approvalId: approval.id,
        decision: "rejected",
      })
    ).json().state,
    "rejected",
  );
  const reversal = await req("auto.permission.decide", {
    ...scope,
    approvalId: approval.id,
    decision: "approved",
  });
  assert.equal(reversal.statusCode, 400);
  assert.equal(
    (await req("snapshot", scope))
      .json()
      .permissions.approvals.find((a) => a.id === approval.id)?.state,
    "rejected",
  );
  assert.equal((await req("auto.pause", scope)).statusCode, 400);
  assert.equal((await req("auto.pause", { ...scope, expectedGeneration: atSetup })).statusCode, 400);
  const now = (await req("snapshot", scope)).json().auto;
  const paused = (await req("auto.pause", { ...scope, expectedGeneration: now.generation })).json();
  assert.equal(paused.enabled, false);
  assert.equal((await req("auto.start", { ...scope, expectedGeneration: now.generation })).statusCode, 400);
  assert.equal((await req("snapshot", scope)).json().auto.generation, paused.generation);
  assert.deepEqual((await req("snapshot", scope)).json().runs, []);
});
