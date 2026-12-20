import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { workspace } from "../studio/workspace.mjs";

test("Recover an interrupted batch without restarting a paused project", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "batch-recovery-"));
  const cfg = {
    modelAuthFile: join(dir, "auth.json"),
    projects: {},
    state: join(dir, "state"),
    newProjectRoot: join(dir, "projects"),
    models: [{ provider: "faux", model: "faux-1" }],
  };
  writeFileSync(cfg.modelAuthFile, "{}", { mode: 0o600 });
  const batch = "retry";
  const tasks = ["alpha", "beta"].map((project) => ({
    create: true,
    project,
    goal: "Create fixture " + project,
    steps: [
      {
        title: "Add fixture",
        requirements: "Create a fixture file",
        constraints: "No network",
        nonGoals: "No publish",
        criteria: ["File exists", "Content is stable"],
      },
    ],
  }));
  let host;
  t.after(async () => {
    await host?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  // Simulate a process crash at the first filesystem operation of project two.
  // No return from launch, shutdown hook or test-only branch in Studio.
  const run = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    import { workspace } from "./studio/workspace.mjs";
    const { cfg, batch, tasks } = JSON.parse(process.argv[1]);
    const host = await workspace(cfg, () => {});
    const mkdir = fs.mkdirSync;
    fs.mkdirSync = (path, ...rest) => {
      if (path === cfg.newProjectRoot + "/beta") process.exit(75);
      return mkdir(path, ...rest);
    };
    syncBuiltinESMExports();
    await host.execute("launch", {batch, tasks});
    await host.close();
  `,
      JSON.stringify({ cfg, batch, tasks }),
    ],
    {
      encoding: "utf8",
      cwd: new URL("..", import.meta.url),
      timeout: 30000,
    },
  );
  assert.equal(run.status, 75, run.stderr);
  const open = async (config) => {
    await host?.close();
    host = await workspace(config, () => {});
  };
  const call = (op, input = {}) => host.execute(op, input);
  await open(cfg);
  const first = (await call("overview")).projects[0].tasks[0];
  assert.equal(first.enabled, true);
  await call("auto.pause", { project: "alpha", workflowId: "wk-retry-0" });
  const paused = (await call("overview")).projects[0].tasks[0];
  await open({ ...cfg, defaults: { tdd: "off" } });
  const overview = await call("overview");
  assert.equal(overview.batches.length, 1);
  assert.deepEqual(
    overview.batches[0].items.map((x) => x.project),
    ["alpha", "beta"],
  );
  await assert.rejects(
    call("launch", {
      batch,
      tasks: [tasks[0], { ...tasks[1], project: "gamma" }],
    }),
    /different/,
  );
  await assert.rejects(
    call("launch", { batch, tasks: [tasks[1], tasks[0]] }),
    /different/,
  );
  await assert.rejects(
    call("launch", {
      batch,
      tasks: [tasks[0], { ...tasks[1], goal: "Change scope" }],
    }),
    /different/,
  );
  assert.equal(existsSync(join(cfg.newProjectRoot, "gamma")), false);
  const drift = await call("launch.retry", { batch });
  assert.equal(drift.results[0].enabled, false);
  assert.match(drift.results[1].error, /profile changed/);
  assert.equal(existsSync(join(cfg.newProjectRoot, "beta")), false);
  await open(cfg);
  const {
    results: [existing, started],
  } = await call("launch.retry", { batch });
  assert.equal(existing.started, false);
  assert.equal(existing.existing, true);
  assert.equal(existing.enabled, false);
  assert.equal(existing.status, paused.status);
  assert.equal(started.started, true, started.error);
  assert.equal(started.workflowId, "wk-retry-1");
  await open(cfg);
  const recovered = await call("overview");
  assert.deepEqual(recovered.batches, []);
  assert.deepEqual(
    recovered.projects.map((p) => p.tasks.length),
    [1, 1],
  );
  assert.equal(recovered.projects[0].tasks[0].version, paused.version);
  assert.equal(recovered.projects[0].tasks[0].enabled, false);
  assert.equal(recovered.projects[1].tasks[0].enabled, true);
  await assert.rejects(call("launch.retry", { batch }), /No incomplete batch/);
  const replay = await call("launch", { batch, tasks });
  assert.deepEqual(
    replay.results.map((x) => [x.started, x.existing, x.enabled]),
    [
      [false, true, false],
      [false, true, true],
    ],
  );
  await assert.rejects(
    call("launch", { batch, tasks: tasks.slice(0, 1) }),
    /different/,
  );
});
