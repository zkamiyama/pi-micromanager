import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { workspace } from "../studio/workspace.mjs";
test("workspace model choices are scoped, revision-bound and checked against owner policy", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "roles-"));
  const cfg = {
    projects: {},
    newProjectRoot: join(root, "projects"),
    state: join(root, "state"),
    models: [
      { provider: "openai", model: "a" },
      { provider: "anthropic", model: "b" },
      { provider: "opencode", model: "c" },
    ],
    defaults: {
      roles: { implementer: { model: 0, effort: "high" }, qc: { model: 1 } },
    },
    profiles: { alpha: { requireDistinctQc: true } },
  };
  let w = await workspace(cfg, () => {});
  t.after(async () => {
    await w.close();
    rmSync(root, { recursive: true, force: true });
  });
  const get = (project = "") => w.execute("pi.models", { project });
  const all = await get();
  const save = (roles, project = "", revision = all.revision) =>
    w.execute("pi.select", { project, roles, revision });
  await assert.rejects(get("__proto__"));
  await assert.rejects(save({ ...all.roles, qc: 0 }), /quality/);
  for (const planner of [-1, 0.1, 3, "0", null])
    await assert.rejects(save({ ...all.roles, planner }));
  await assert.rejects(save({ ...all.roles, admin: 0 }));
  const alpha = await get("alpha");
  const changed = await save({ ...all.roles, implementer: 2, planner: 1 });
  await assert.rejects(save(alpha.roles, "alpha", alpha.revision), /changed/);
  const view = await w.execute("overview", {});
  assert.equal(view.model.provider, "anthropic");
  assert.equal(view.profiles.alpha.models.implementer.effort, "high");
  assert.equal(view.profiles.alpha.models.implementer.provider, "opencode");
  await save(
    { ...changed.roles, planner: 0 },
    "alpha",
    (await get("alpha")).revision,
  );
  assert.equal((await get()).roles.planner, 1);
  assert.equal(
    statSync(join(cfg.state, "role-models.json")).mode & 0o777,
    0o600,
  );
  await w.close();
  w = await workspace(cfg, () => {});
  assert.equal((await get("alpha")).roles.planner, 0);
  assert.equal((await get()).roles.planner, 1);
  await w.close();
  w = await workspace({ ...cfg, models: [...cfg.models].reverse() }, () => {});
  assert.equal((await get()).roles.planner, 0);
});

test("Project resets preserve owner role overrides and resume workspace inheritance", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "role-reset-"));
  const cfg = {
    projects: {},
    newProjectRoot: join(root, "projects"),
    state: join(root, "state"),
    models: [
      { provider: "openai", model: "a" },
      { provider: "anthropic", model: "b" },
      { provider: "opencode", model: "c" },
    ],
    profiles: { alpha: { roles: { qc: { model: 2 } } } },
  };
  const w = await workspace(cfg, () => {});
  t.after(async () => {
    await w.close();
    rmSync(root, { recursive: true, force: true });
  });
  const read = (project) => w.execute("pi.models", { project });
  const write = (project, revision, roles) =>
    w.execute("pi.select", { project, revision, roles });
  const alpha = await read("alpha");
  assert.equal(alpha.overridden, false);
  assert.deepEqual(alpha.projectRoles, ["qc"]);
  // Pin values identical to the defaults. Their provenance must survive.
  const pinned = await write("alpha", alpha.revision, alpha.roles);
  assert.equal(pinned.overridden, true);
  const original = await read("");
  await write("", original.revision, { ...original.roles, planner: 1, qc: 1 });
  await assert.rejects(write("alpha", pinned.revision, null), /changed/);
  const unchanged = await read("alpha");
  assert.deepEqual(unchanged.roles, alpha.roles);
  const restored = await write("alpha", unchanged.revision, null);
  assert.equal(restored.overridden, false);
  assert.equal(restored.roles.qc, 2);
  assert.equal(restored.roles.planner, 1);
  const defaults = await read("");
  assert.equal(defaults.overridden, true);
  await write("", defaults.revision, null);
  assert.deepEqual((await read("alpha")).roles, alpha.roles);
});

test("Planner answers and plans without dispatching to the retired Home model", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "home-start-"));
  const cfg = {
    projects: {},
    state: join(root, "state"),
    newProjectRoot: join(root, "projects"),
    models: [
      { provider: "faux", model: "faux-1" },
      { provider: "faux", model: "faux-2" },
    ],
  };
  const calls = [];
  let invalid = false;
  const open = () =>
    workspace(
      cfg,
      () => {},
      async (config, input, tool, system, frozen) => {
        calls.push([
          tool?.name,
          frozen?.model ??
            config.models[config.defaults.roles.planner.model].model,
        ]);
        if (input.request === "question") return {message:"Planner reply",tasks:[]};
        if (tool) return { message: "status", recommend: "none" };
        return {
          message: "DAG",
          tasks: [
            {
              project: "alpha",
              goal: "Create parser",
              steps: [
                {
                  title: "Parser",
                  requirements: "Read",
                  constraints: "Local",
                  nonGoals: "No publishing",
                  criteria: ["Read", "No writes"],
                  after: invalid ? [1] : [],
                },
              ],
            },
          ],
        };
      },
    );
  let w = await open();
  t.after(async () => {
    await w.close();
    rmSync(root, { recursive: true, force: true });
  });
  const previous = (await w.execute("overview", {})).defaultProfile.routing;
  const current = await w.execute("pi.models", { project: "" });
  await w.execute("pi.select", {
    project: "",
    revision: current.revision,
    roles: { ...current.roles, planner: 0 },
  });
  await w.close();
  w = await open();
  const settings = await w.execute("pi.models", { project: "" });
  assert.equal(Object.hasOwn(settings.roles,"home"),false);
  assert.equal(Object.hasOwn(settings.efforts,"home"),false);
  await assert.rejects(w.execute("pi.select", {project:"",revision:settings.revision,roles:{...settings.roles,home:1}}), /Invalid workspace model selection/);
  const ask = (text, autoStart = true) =>
    w.execute("plan", { text, autoStart, follow: false, requestId: crypto.randomUUID() });
  const routing = (await w.execute("overview", {})).defaultProfile.routing;
  assert.equal(routing, previous);
  await assert.rejects(w.execute("plan",{routing:"stale",text:"question",context:["private draft"]}),/Planner or conversation changed/);
  assert.equal(calls.length, 0);
  assert.deepEqual((await w.execute("plan", { text: "question", routing })).tasks, []);
  assert.deepEqual(calls, [[undefined, "faux-1"]]);
  invalid = true;
  await assert.rejects(ask("work"), /dependency/);
  invalid = false;
  const plan = await ask("work", false);
  assert.equal(plan.contact, "faux/faux-1");
  assert.equal((await w.execute("overview", {})).projects.length, 0);
  const result = await ask("work");
  assert.equal(result.launch.results[0].started, true);
  assert.deepEqual(calls,Array(4).fill([undefined,"faux-1"]));
  const info = await w.execute("dag.info", {
    project: "alpha",
    workflowId: result.launch.results[0].workflowId,
  });
  assert.equal(info.homePlanner, "faux/faux-1");
  assert.equal(info.planner.model, "faux-1");
});
