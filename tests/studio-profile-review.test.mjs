import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { workspace } from "../studio/workspace.mjs";
test("a model change in a second tab invalidates the whole reviewed batch before creating projects", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "preview-"));
  const newProjectRoot = join(root, "projects");
  const w = await workspace(
    {
      state: join(root, "state"),
      projects: {},
      newProjectRoot,
      models: [
        { provider: "faux", model: "a" },
        { provider: "faux", model: "b" },
      ],
    },
    () => {},
  );
  t.after(async () => {
    await w.close();
    rmSync(root, { recursive: true, force: true });
  });
  const prev = (await w.execute("overview", {})).defaultProfile.version;
  const { revision, roles } = await w.execute("pi.models", { project: "" });
  await w.execute("pi.select", {
    project: "",
    revision,
    roles: { ...roles, qc: 1 },
  });
  const current = (await w.execute("overview", {})).defaultProfile.version;
  assert.notEqual(current, prev);
  const task = {
    project: "alpha",
    goal: "Run this",
    create: true,
    reviewedProfile: current,
    steps: [
      {
        title: "Check fixture",
        requirements: "Add a test",
        constraints: "No network",
        nonGoals: "No publish",
        criteria: ["Valid input succeeds", "Invalid input fails"],
        after: [],
      },
    ],
  };
  await assert.rejects(
    w.execute("launch", {
      batch: "one",
      tasks: [task, { ...task, project: "beta", reviewedProfile: prev }],
    }),
    /profile changed/,
  );
  assert.deepEqual(readdirSync(newProjectRoot), []);
});
