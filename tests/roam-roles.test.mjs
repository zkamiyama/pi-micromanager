import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { modelChoices } from "../studio/model-choices.mjs";
import { rolesOperation } from "../studio/roam-roles.mjs";
import { workspace } from "../studio/workspace.mjs";

const models = ["one", "two", "three", "two"].map((model, index) => ({
  provider: "faux", model, effort: index === 3 ? "high" : "low",
}));
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "mm-roam-roles-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("Roam pins all five model roles, rejects inherited conflicts and restores the owner's project settings", async (t) => {
  const root = fixture(t);
  const config = {
    projects: {}, newProjectRoot: join(root, "projects"), state: join(root, "state"), models,
    defaults: { roles: { qc: { model: 1 } } },
    profiles: { alpha: { requireDistinctQc: true, roles: { planner: { model: 2 } } } },
  };
  let host = await workspace(config, () => {});
  try {
    const list = (project) => rolesOperation(host, "roles.list", { project });
    const defaults = await list("");
    const project = "alpha";
    const before = await list(project);
    assert.deepEqual(before.projectRoles, ["planner"]);
    assert.equal(before.roles.planner, 2);
    assert.deepEqual(Object.keys(before.models[0]), ["provider", "model"]);
    assert.doesNotMatch(JSON.stringify(before), /profiles|state|policies|auth/i);
    const same = {
      project: "", revision: defaults.revision, roles: { ...defaults.roles, implementer: 3 },
    };
    assert.deepEqual(await rolesOperation(host, "roles.check", same),
      { conflict: { project: "alpha", issue: "qc" } });
    await assert.rejects(rolesOperation(host, "roles.save", same), /conflict/);
    assert.deepEqual(await list(""), defaults);
    const roles = { home: null, planner: 1, implementer: 2, qc: 0, architect: 1, supervisor: 2 };
    const saved = await rolesOperation(host, "roles.save", { project, roles, revision: before.revision });
    assert.deepEqual(saved.roles, roles);
    assert.ok(saved.overridden);
    assert.deepEqual((await list("")).roles, defaults.roles);
    await host.close();
    host = await workspace(config, () => {});
    assert.deepEqual(await list(project), saved);
    await assert.rejects(rolesOperation(host, "roles.save", {
      project, roles: null, revision: before.revision,
    }), /changed/);
    assert.deepEqual(await list(project), saved);
    const reset = await rolesOperation(host, "roles.save", { project, roles: null, revision: saved.revision });
    assert.deepEqual(reset, before);
  } finally {
    await host.close();
  }
});

test("Roam accepts only complete catalog choices and never delegates an authentication request", async () => {
  const roles = { home: null, planner: 0, implementer: 0, qc: 0, architect: 0, supervisor: null };
  const revision = "v1";
  const request = { project: "", roles, revision };
  const host = {
    execute(op) {
      assert.equal(op, "pi.models");
      return { roles, revision, models: [...models, { provider: "agy", model: "default" }] };
    },
  };
  for (const extra of [
    null, [], { project: "constructor" }, { ...request, auth: "private" },
    ...[{ provider: "external" }, { planner: "0" }, { home: 4 }, { architect: null },
      { supervisor: 4 }, { qc: -1 }, { implementer: 0.5 }, { qc: 5 }]
      .map((edits) => ({ ...request, roles: { ...roles, ...edits } })),
    { ...request, roles: { planner: 0 } },
  ]) await assert.rejects(rolesOperation(host, "roles.save", extra), /Invalid/);
  await assert.rejects(rolesOperation(host, "roles.check", { ...request, roles: null }), /Invalid/);
  await assert.rejects(rolesOperation(host, "roles.auth", request), /Invalid/);
  await assert.rejects(rolesOperation(host, "roles.list", { project: "", path: "" }), /Invalid/);
  for (const model of [{ private: "value" }, "Bearer example", "github_pat_example"]) {
    const bad = { execute: () => ({ ...host.execute("pi.models"), models: [{ provider: "pi", model }] }) };
    await assert.rejects(rolesOperation(bad, "roles.list", { project: "" }), /Invalid model catalog/);
  }
});

// Same oracle and finite domain as formal/role-selection.mjs. The Linux contracts job
// supplies the pinned toolchain. The ordinary Studio installation does not require Lean.
if (process.env.MM_LEAN_ROOT) test("Roam's policy checks match every Lean role transition", async (t) => {
  const rows = execFileSync(join(process.env.MM_LEAN_ROOT, "bin/lean"),
    ["-DwarningAsError=true", "--run", "RoleSelection.lean"],
    { cwd: new URL("../formal/", import.meta.url), encoding: "utf8" }).trim().split("\n");
  const initial = { implementer: { model: 0 }, qc: { model: 1 }, architect: { model: 2 }, supervisor: { model: 2 } };
  const overrides = [{}, {}, ...Object.entries(initial).map(([k, v]) => ({ [k]: v })),
    { supervisor: null }, { architect: { effort: "high" } }];
  const root = fixture(t);
  const choices = new Map();
  for (const row of rows) {
    const [k, scope, n, valid] = row.split(" ");
    const key = k + "/" + scope;
    if (!choices.has(key)) {
      const alpha = {
        roles: overrides[scope], requireDistinctQc: !!(k & 1), cascade: k & 2 ? [{ model: 2 }] : false,
      };
      const defaults = { roles: scope === "7" ? { ...initial, supervisor: null } : initial };
      choices.set(key, modelChoices({ models, defaults, profiles: { alpha } }, root, (id) => id === "alpha"));
    }
    const settings = choices.get(key);
    const project = scope === "0" ? "alpha" : "";
    const current = settings.list(project);
    const engine = { execute: (op, input) => {
      assert.equal(op, "pi.models");
      return settings.list(input.project);
    } };
    const roles = {
      ...current.roles, home:null, implementer: n & 3, qc: (n >> 2) & 3, architect: (n >> 4) & 3, supervisor: n & 64 ? 2 : null,
    };
    const { conflict } = await rolesOperation(engine, "roles.check", { project, roles, revision: current.revision });
    assert.equal(!conflict, valid === "true", row);
  }
  assert.equal(rows.length, 3584);
});

test("role effort follows the selected Pi model, survives restart and reaches all five seats", async t => {
  const root = fixture(t);
  const cfg = {
    projects: {}, newProjectRoot: join(root, "projects"), state: join(root, "state"),
    models: ["gpt-6-luna", "gpt-5", "gpt-4o"].map(model => ({provider:"openai",model})),
    profiles: { alpha: {}, bravo: {} },
  };
  let host = await workspace(cfg, () => {});
  t.after(() => host.close());
  const call = (op, payload) => rolesOperation(host, "roles." + op, payload);
  const project = "alpha";
  const before = await call("list", {project});
  assert.ok(before.levels[0].includes("max") && !before.levels[0].includes("minimal"));
  assert.ok(before.levels[1].includes("minimal") && !before.levels[1].includes("off"));
  assert.deepEqual(before.levels[2], ["off"]);
  const roles = {home:null,planner:0,implementer:0,qc:1,architect:0,supervisor:0};
  const efforts = {home:null,planner:"off",implementer:"high",qc:"minimal",architect:"xhigh",supervisor:"max"};
  const input = {project, revision:before.revision, roles, efforts};
  for (const op of ["save","check"]) {
    for (const invalid of [{qc:"max"}, {planner:"minimal"}, {extra:"low"}, {qc:0}, {home:""}])
      await assert.rejects(call(op, {...input, efforts:{...efforts,...invalid}}), /effort/);
    await assert.rejects(call(op, {...input, roles:{...roles, supervisor:null}}), /effort/);
  }
  assert.deepEqual(await call("list",{project}), before);
  const saved = await call("save",input);
  assert.deepEqual(saved.efforts,efforts);
  await assert.rejects(call("save",input),/changed/);
  await host.close();
  host = await workspace(cfg, () => {});
  assert.deepEqual(await call("list",{project}), saved);
  const {profiles} = await host.execute("overview",{});
  const {home,models,recovery}=profiles.alpha;
  for(const role of ["planner","implementer","qc","architect"]) assert.equal(models[role].effort,efforts[role]);
  assert.equal(home.effort,efforts.planner);
  assert.equal(recovery.supervisor.effort,efforts.supervisor);
  assert.equal(profiles.bravo.models.implementer.effort, undefined);
  const updated = await call("save",{...input,revision:saved.revision,efforts:{...efforts,qc:"high"}});
  assert.notEqual(updated.revision,saved.revision);
  assert.deepEqual(await call("save",{project,roles:null,revision:updated.revision}),before);
});
