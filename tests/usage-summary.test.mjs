import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { installUsage, reserveUsage } from "../dist/security/model-usage.js";
import { openStudio } from "../studio/server.mjs";
import { beginPlannerUsage, routingUsage } from "../studio/planner-usage.mjs";
import { executionUsage } from "../studio/usage-summary.mjs";

function directory(t) {
  const dir = mkdtempSync(join(tmpdir(), "mm-usage-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const base = {
  projectId: "p",
  orchestraWorkspaceId: "main",
  workflowId: "alpha",
  provider: "local",
  model: "small",
  seat: "qc",
  kind: "qc",
};
const counts = { input: 5, output: 2, cacheRead: 1, cacheWrite: 0 };
const cost = {
  input: 0.25,
  output: 0.125,
  cacheRead: 0.125,
  cacheWrite: 0,
  total: 0.5,
};

function record(dir, scopes) {
  const db = new DatabaseSync(join(dir, "run-safety.sqlite"));
  try {
    installUsage(db);
    for (const [n, { lost, unpriced, ...fields }] of scopes.entries()) {
      const scope = { ...base, ...fields };
      const complete = reserveUsage(db, "private-run-" + n, 1, scope);
      if (!lost)
        complete({
          role: "assistant",
          provider: scope.provider,
          model: scope.model,
          usage: { ...counts, cost: unpriced ? undefined : cost },
        });
    }
  } finally {
    db.close();
  }
}

test("Execution usage groups scoped calls without completing partial measurements or prices", (t) => {
  const dir = directory(t);
  record(dir, [
    {},
    { seat: "implementer", kind: "implementation" },
    { workflowId: "beta", lost: true },
    { model: "large" },
    { model: "large", unpriced: true },
    { provider: "other" },
    { projectId: "different" },
    { orchestraWorkspaceId: "old" },
    { kind: "studio-routing" },
  ]);
  const full = {
    provider: "local",
    model: "small",
    requests: 2,
    measured: 2,
    priced: 2,
    input: 10,
    output: 4,
    cacheRead: 2,
    cacheWrite: 0,
    estimatedUsd: 1,
  };
  const unpriced = { ...full, model: "large", priced: 1, estimatedUsd: null };
  const other = {
    ...full,
    provider: "other",
    requests: 1,
    measured: 1,
    priced: 1,
    ...counts,
    estimatedUsd: 0.5,
  };
  assert.deepEqual(executionUsage(dir, "p", "main", "alpha"), [
    unpriced,
    full,
    other,
  ]);
  assert.deepEqual(executionUsage(dir, "p", "main"), [
    unpriced,
    {
      ...full,
      requests: 3,
      input: null,
      output: null,
      cacheRead: null,
      cacheWrite: null,
      estimatedUsd: null,
    },
    other,
  ]);
  assert.deepEqual(executionUsage(dir, "p", "main", "no-data"), []);
});

test("Usage never creates a missing ledger or follows a linked one", (t) => {
  const dir = directory(t);
  const ledger = join(dir, "run-safety.sqlite");
  const read = () => executionUsage(dir, "p", "main");
  assert.throws(read, { message: "Execution usage unavailable" });
  assert.equal(existsSync(ledger), false);
  const other = directory(t);
  record(other, [{}]);
  symlinkSync(join(other, "run-safety.sqlite"), ledger);
  assert.throws(read, { message: "Execution usage unavailable" });
});

test("Home usage requires owner authentication and a mounted scope", async (t) => {
  const dir = directory(t);
  const state = join(dir, "state"),
    newProjectRoot = join(dir, "projects");
  const modelAuthFile = join(dir, "auth.json");
  writeFileSync(modelAuthFile, "{}", { mode: 0o600 });
  const app = await openStudio({
    projects: {},
    state,
    newProjectRoot,
    modelAuthFile,
    models: [{ provider: "faux", model: "faux-1" }],
  });
  try {
    const post = (op, payload, auth = true) =>
      app.inject({
        method: "POST",
        url: "/api/" + op,
        payload,
        headers: {
          host: app.authority,
          ...(auth ? { authorization: "Bearer " + app.secret } : {}),
        },
      });
    const project = "demo";
    assert.equal(
      (await post("home.usage", { project }, false)).statusCode,
      403,
    );
    assert.equal((await post("home.usage", { project })).statusCode, 400);
    const launch = await post("launch", {
      batch: "test",
      tasks: [
        {
          project,
          create: true,
          goal: "Test usage",
          steps: [
            {
              title: "Fixture",
              requirements: "Add a fixture",
              constraints: "Offline",
              nonGoals: "No publishing",
              criteria: ["File exists", "Tests pass"],
            },
          ],
        },
      ],
    });
    const [{ workflowId, started }] = launch.json().results;
    assert.equal(started, true);
    const projectId = createHash("sha256")
      .update(join(newProjectRoot, project))
      .digest("hex")
      .slice(0, 16);
    record(join(state, "host-demo"), [
      { projectId, workflowId },
      { projectId, workflowId: "other" },
    ]);
    const scoped = await post("home.usage", { project, workflowId });
    assert.equal(scoped.statusCode, 200);
    assert.equal(Object.hasOwn(scoped.json(), "routing"), false);
    assert.equal(
      scoped.json().rows.find((r) => r.provider === "local").requests,
      1,
    );
    const all = await post("home.usage", { project });
    assert.deepEqual(all.json().routing, { home: 0, planner: 0, estimatedUsd: null });
    assert.equal(
      all.json().rows.find((r) => r.provider === "local").requests,
      2,
    );
    for (const bad of [
      { workflowId: null },
      { workflowId: "other" },
      { workspace: "old" },
    ])
      assert.equal(
        (await post("home.usage", { project, ...bad })).statusCode,
        400,
      );
  } finally {
    await app.close();
  }
});

test("Routing totals count reservations and distinguish unsafe state from no calls", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mm-routing-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  for (const seat of ["planner", "home", "planner"])
    beginPlannerUsage(dir, "local", "test", seat).close();
  assert.deepEqual(routingUsage(dir), { home: 1, planner: 2, estimatedUsd: null });
  const file = join(dir, "planner-usage.sqlite");
  linkSync(file, file + ".other");
  assert.equal(routingUsage(dir), null);
});
