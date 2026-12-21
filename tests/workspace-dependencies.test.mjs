import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { workspace } from "../studio/workspace.mjs";

function task(project, dependencies) {
  return {
    project,
    create: true,
    goal: "Build a fixture",
    steps: dependencies.map((after, index) => ({
      title: "Part " + (index + 1),
      requirements: "Add a fixture",
      constraints: "Local only",
      nonGoals: "No publishing",
      criteria: ["Fixture exists", "Empty input works"],
      after,
    })),
  };
}

async function fixture(t, tasks) {
  const dir = mkdtempSync(join(tmpdir(), "workspace-deps-"));
  const modelAuthFile = join(dir, "auth.json");
  writeFileSync(modelAuthFile, "{}", { mode: 0o600 });
  const newProjectRoot = join(dir, "projects");
  const app = await workspace(
    {
      projects: {},
      state: join(dir, "state"),
      newProjectRoot,
      modelAuthFile,
      models: [{ provider: "faux", model: "faux-1" }],
    },
    () => {},
    async () => ({ message: "Review the plan.", tasks }),
  );
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { call: app.execute, newProjectRoot };
}

test("Studio previews the QC edges required by a join and starts exactly that graph", async (t) => {
  const proposal = task("alpha", [[], [], [1, 2]]);
  const { call, newProjectRoot } = await fixture(t, [proposal]);
  const plan = await call("plan", { text: "Join two steps" });
  assert.deepEqual(readdirSync(newProjectRoot), []);
  assert.deepEqual(proposal.steps[1].after, []);
  const edges = plan.tasks[0].steps.map((s) => s.after);
  assert.deepEqual(edges, [[], [1], [1, 2]]);
  const { results } = await call("launch", {
    batch: "join",
    tasks: plan.tasks,
  });
  assert.equal(results[0].started, true, results[0].error);
  const [project] = (await call("overview")).projects;
  const saved = project.tasks[0].workflow.definition;
  assert.deepEqual(
    saved.tasks.map((s) => s.dependsOn),
    edges.map((parents) =>
      parents.map((id) => ({ taskId: "step-" + id, gate: "qc_passed" })),
    ),
  );
  assert.equal(saved.permissions.actions["git.integrate"], "ask");
});

test("Studio preserves valid fan-out and rejects unreviewed joins before creating any project", async (t) => {
  const fanOut = task("alpha", [[], [1], [1]]);
  const { call, newProjectRoot } = await fixture(t, [fanOut]);
  const plan = await call("plan", { text: "Keep sibling steps independent" });
  assert.deepEqual(plan.tasks, [fanOut]);
  await assert.rejects(
    call("launch", {
      batch: "bad",
      tasks: [fanOut, task("beta", [[], [], [1, 2]])],
    }),
    { code: "unsupported_fan_in" },
  );
  assert.deepEqual(readdirSync(newProjectRoot), []);
  assert.deepEqual((await call("overview")).projects, []);
});
