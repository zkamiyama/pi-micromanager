import test from "node:test";
import assert from "node:assert/strict";
import { projectProfile } from "../studio/profiles.mjs";
import { definition, executionConfig, preflight } from "../application/workflow.mjs";
import { permissionDecision, PERMISSION_ACTIONS } from "../dist/core/permissions.js";

const config = {
  models: [{ provider: "openai", model: "example" }],
  profiles: { demo: { localYolo: true } },
};
const step = {
  title: "One", requirements: "Compute totals", constraints: "No deps",
  nonGoals: "No UI", criteria: ["Accept cents", "Reject negative values"],
};

test("local YOLO is project scoped and retains QC gates and external denials", () => {
  for (const project of ["demo", "other"]) {
    const profile = projectProfile(config, project);
    const def = definition("Sum", [step, { ...step, title: "Two", after: [1] }], "sum", profile);
    preflight(def, profile);
    assert.equal(def.tasks[1].dependsOn[0].gate, "qc_passed");
    assert.equal("localYolo" in executionConfig(profile, 4), false);
    for (const action of PERMISSION_ACTIONS) {
      const local = ["git.commit", "git.integrate"].includes(action);
      assert.equal(permissionDecision(def.permissions, action),
        local ? (project === "demo" ? "allow" : "ask") : "deny");
    }
  }
});
test("global and malformed local YOLO settings fail closed and policy changes invalidate review", () => {
  assert.throws(() => projectProfile({ ...config, defaults: { localYolo: true } }, "other"));
  assert.throws(() => projectProfile({ ...config, profiles: { demo: { localYolo: "true" } } }, "demo"));
  assert.notEqual(projectProfile(config, "demo").quality.profile, projectProfile(config, "other").quality.profile);
});

import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { localMode } from "../application/local-mode.mjs";
import { homeDesk } from "../application/home.mjs";

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), "local-mode-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

test("owner toggle survives restart, rejects stale input and cannot transfer to another checkout", t => {
  const dir = temp(t);
  const roots = new Map([["alpha", "/a"], ["beta", "/b"]]);
  const modes = localMode(dir, roots, {});
  const initial = modes.read("alpha");
  assert.equal(initial.enabled, false);
  assert.throws(() => modes.change({ ...initial, enabled: "true" }));
  assert.throws(() => modes.change({ ...initial, enabled: true, push: true }));
  const changed = modes.change({ ...initial, enabled: true });
  assert.throws(() => modes.change(initial));
  assert.equal(modes.read("beta").enabled, false);
  assert.equal(localMode(dir, roots, {}).apply({}).profiles.alpha.localYolo, true);
  assert.equal(localMode(dir, new Map([["alpha", "/changed"]]), {}).read("alpha").enabled, false);
  modes.change({ ...changed, enabled: false });
  assert.equal(localMode(dir, roots, {}).read("alpha").enabled, false);
});

for (const follow of [true, false]) test("Home completion follows the saved preference exactly once: " + follow, async t => {
  const state = temp(t);
  const workflowId = "wk-one", project = "demo";
  const status = { auto: { generation: 1, config: {} }, workflow: { definition: { id: workflowId }, revision: 1 }, delivered: 1 };
  const calls = [];
  const open = () => homeDesk({ state, roots: new Map([[project, state]]),
    hosts: new Map([[project, { request: async () => status }]]),
    available: () => true, notify() {}, consult: async payload => {
      calls.push(payload);
      return {message:"Verified both modules locally.",recommend:"none"};
    } });
  let home = open();
  const origin = home.origin("Build both", config.models[0]);
  home.prepare("batch", [{project,def:{id:workflowId}}], {origin, follow, tasks:[{goal:"Build both"}]}, () => state)();
  const receiver = home.receiver(project);
  const packet = { ...receiver.origin(workflowId), reportTo:"home", workflowId, history:[], sequence:1, revision:1, generation:1,
    posts:[{id:"complete-one",kind:"complete",revision:1,generation:1,options:[],results:[{taskId:"step-1",summary:"QC passed"}]}] };
  receiver.deliver(packet);
  receiver.deliver(packet);
  await home.drain();
  home.close();
  home = open();
  home.receiver(project).deliver(packet);
  await home.drain();
  assert.equal(calls.length, Number(follow));
  if (follow) {
    assert.equal(calls[0].originalRequest, "Build both");
    assert.equal(home.present(project, status).posts[0].brief.message, "Verified both modules locally.");
  }
  home.close();
});
