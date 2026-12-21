import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { workspace } from "../studio/workspace.mjs";
test("Cross-project plan, launch, approval isolation and restart", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "multi-"));
  const modelAuthFile = join(dir, "auth.json");
  writeFileSync(modelAuthFile, "{}", { mode: 0o600 });
  const cfg = {
    modelAuthFile,
    projects: {},
    state: join(dir, "state"),
    newProjectRoot: join(dir, "projects"),
    models: [{ provider: "faux", model: "faux-1" }],
  };
  const spec = {
    requirements: "Add fixture",
    constraints: "No network",
    nonGoals: "No publish",
  };
  const tasks = ["alpha", "beta"].map((project) => ({
    project,
    goal: "Make a fixture",
    steps: [
      {
        ...spec,
        title: "Create fixture",
        criteria: ["fixture exists", "Contents are stable"],
      },
      {
        ...spec,
        title: "Document fixture",
        criteria: ["readme exists", "References fixture"],
        after: [1],
      },
    ],
  }));
  let summaries;
  let w = await workspace(
    cfg,
    () => {},
    async (_, request) => {
      summaries = request.projects;
      return { message: "ok", tasks };
    },
  );
  t.after(async () => {
    await w.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const call = (op, input = {}) => w.execute(op, input);
  const plan = await call("plan", { text: "create both" });
  await assert.rejects(
    call("launch", {
      batch: "one",
      tasks: [{ ...plan.tasks[0], project: "../escape" }],
    }),
  );
  assert.equal((await call("overview")).projects.length, 0);
  const batch = { batch: "one", tasks: plan.tasks };
  const r = await call("launch", batch);
  assert.ok(
    r.results.every((x) => x.started),
    JSON.stringify(r),
  );
  assert.ok((await call("launch", batch)).results.every((x) => !x.started));
  let items;
  for (let n = 0; n < 40; n++) {
    items = (await call("overview")).projects.map((p) => p.tasks[0]);
    if (items.every((t) => t.approvals.length)) break;
    await new Promise((f) => setTimeout(f, 150));
  }
  assert.ok(
    items.every((t) => t.approvals.length),
    JSON.stringify(items.map((t) => t.status)),
  );
  const decision = {
    workflowId: items[0].workflow.definition.id,
    approvalId: items[0].approvals[0].id,
    decision: "rejected",
  };
  await assert.rejects(
    call("auto.permission.decide", { project: "beta", ...decision }),
  );
  await call("plan", { text: "What's pending?" });
  assert.deepEqual(summaries, items.map((t, i) => ({
    project: tasks[i].project,
    tasks: [{
      id: t.workflow.definition.id,
      title: t.workflow.definition.title,
      enabled: t.enabled,
      status: t.status,
      pending: 1,
    }],
  })));
  await call("auto.permission.decide", { project: "alpha", ...decision });
  await call("plan", { text: "Check again" });
  assert.deepEqual(summaries.map(p => p.tasks[0].pending), [0, 1]);
  await w.close();
  w = await workspace(cfg, () => {});
  assert.deepEqual(
    (await call("overview")).projects.map((p) => p.tasks[0].approvals[0].state),
    ["rejected", "pending"],
  );
});

test("Replaying a launch after restart preserves the operator pause and saved profile", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "multi-replay-"));
  const modelAuthFile = join(dir, "auth.json");
  writeFileSync(modelAuthFile, "{}", { mode: 0o600 });
  const cfg = {
    modelAuthFile,
    projects: {},
    state: join(dir, "state"),
    newProjectRoot: join(dir, "projects"),
    models: [{ provider: "faux", model: "faux-1" }],
  };
  const batch = {
    batch: "one",
    tasks: [
      {
        project: "alpha",
        create: true,
        goal: "Make a fixture",
        steps: [
          {
            title: "Create fixture",
            requirements: "Add fixture",
            constraints: "No network",
            nonGoals: "No publish",
            criteria: ["Fixture exists", "Contents are stable"],
          },
        ],
      },
    ],
  };
  let w = await workspace(cfg, () => {});
  t.after(async () => {
    await w.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const current = async () =>
    (await w.execute("overview")).projects[0].tasks[0];
  const {
    results: [first],
  } = await w.execute("launch", batch);
  assert.equal(first.started, true, first.error);
  const scope = { project: first.project, workflowId: first.workflowId };
  await w.execute("auto.pause", scope);
  const paused = await current();
  assert.equal(paused.enabled, false);
  await w.close();
  w = await workspace({ ...cfg, defaults: { tdd: "off" } }, () => {});
  const {
    results: [retry],
  } = await w.execute("launch", batch);
  assert.equal(retry.started, false);
  assert.match(retry.error, /already configured/);
  const saved = await current();
  assert.equal(saved.enabled, false);
  assert.equal(saved.status, paused.status);
  assert.equal(saved.version, paused.version);
  assert.equal(saved.tdd, "node");
  await w.execute("auto.start", scope);
  assert.equal((await current()).enabled, true);
});
