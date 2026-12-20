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
  let w = await workspace(
    cfg,
    () => {},
    async () => ({ message: "ok", tasks }),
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
  await call("auto.permission.decide", { project: "alpha", ...decision });
  await w.close();
  w = await workspace(cfg, () => {});
  assert.deepEqual(
    (await call("overview")).projects.map((p) => p.tasks[0].approvals[0].state),
    ["rejected", "pending"],
  );
});
