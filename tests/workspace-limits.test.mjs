import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { workspace } from "../studio/workspace.mjs";
import { productionPolicy } from "../dist/security/policy.js";
import { DEFAULT_LIMITS } from "../dist/security/run-safety.js";

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "multi-limits-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const modelAuthFile = join(dir, "auth.json");
  writeFileSync(modelAuthFile, "{}", { mode: 0o600 });
  return {
    modelAuthFile,
    projects: {},
    state: join(dir, "state"),
    newProjectRoot: join(dir, "projects"),
    models: [{ provider: "faux", model: "faux-1" }],
  };
}

test("Studio rejects invalid limits before creating workspace directories or hosts", async (t) => {
  const config = setup(t);
  for (const limits of [
    null,
    [],
    { maxRequests: 5 },
    { maxModelRequests: 0 },
    { maxToolCalls: 2001 },
    { maxRunMs: 999 },
    { maxConcurrentRuns: 1.5 },
    { maxConcurrentRuns: 0 },
    { maxConcurrentRuns: 33 },
  ]) {
    await assert.rejects(
      workspace({ ...config, limits }, () => {}),
      /Unknown production budget field|Invalid run budget/,
    );
    assert.equal(existsSync(config.state), false);
    assert.equal(existsSync(config.newProjectRoot), false);
  }
});

test("New and restored project hosts enforce the workspace limits snapshot", async (t) => {
  const config = setup(t);
  const requested = {
    maxModelRequests: 1,
    maxToolCalls: 2000,
    maxRunMs: 1000,
    maxConcurrentRuns: 1,
  };
  const limits = { ...requested };
  const w = await workspace({ ...config, limits }, () => {});
  const policy = (id) => productionPolicy(join(config.state, "host-" + id));
  try {
    assert.deepEqual(w.runUsage(), { running: 0, uncertain: 0, limit: 1 });
    limits.maxModelRequests = 500;
    const { results } = await w.execute("launch", {
      batch: "bounded",
      tasks: ["alpha", "beta"].map((project) => ({
        project,
        create: true,
        goal: "Create a fixture",
        steps: [
          {
            title: "Add the fixture",
            requirements: "Write a fixture",
            constraints: "No network",
            nonGoals: "No publication",
            criteria: ["File exists", "Contents are stable"],
          },
        ],
      })),
    });
    assert.ok(
      results.every((r) => r.started),
      JSON.stringify(results),
    );
    for (const id of ["alpha", "beta"]) {
      assert.deepEqual(policy(id).limits, { ...DEFAULT_LIMITS, ...requested });
      assert.ok(Object.isFrozen(policy(id).limits));
    }
    assert.notEqual(policy("alpha").limits, policy("beta").limits);
  } finally {
    await w.close();
  }

  const restored = await workspace(
    { ...config, limits: { maxRunMs: 14400000 } },
    () => {},
  );
  try {
    assert.equal(DEFAULT_LIMITS.maxConcurrentRuns, 32);
    assert.equal(restored.runUsage().limit, 32);
    for (const id of ["alpha", "beta"])
      assert.deepEqual(policy(id).limits, {
        ...DEFAULT_LIMITS,
        maxConcurrentRuns: 32,
        maxRunMs: 14400000,
      });
  } finally {
    await restored.close();
  }
});
