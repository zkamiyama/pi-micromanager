import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { workspace } from "../../studio/workspace.mjs";
import { roamDashboard } from "../../studio/roam.mjs";
export const scope = { project: "alpha", workflowId: "wk-review-0" };
export const step = {
  title: "Read invoices", requirements: "Support tabs", constraints: "Local only",
  nonGoals: "No publication", criteria: ["Read tabs", "Handle a missing file"], after: [],
};
export async function fixture(t, models) {
  const dir = mkdtempSync(join(tmpdir(), "mm-node-"));
  const cfg = {
    projects: {}, newProjectRoot: join(dir, "projects"), state: join(dir, "state"),
    models: [{ provider: "faux", model: "faux-1" }], semanticMemory: false,
  };
  const old = ModelRuntime.create;
  if (models) ModelRuntime.create = async () => models;
  let engine, dashboard, instance;
  const open = async () => {
    engine = await workspace(cfg, () => {});
    dashboard = roamDashboard(engine, "workspace", () => {});
    instance = (await dashboard.snapshot()).instance;
  };
  t.after(async () => {
    try { await engine?.close(); }
    finally {
      ModelRuntime.create = old;
      rmSync(dir, { recursive: true, force: true });
    }
  });
  await open();
  const launch = await engine.execute("launch", {
    batch: "review", tasks: [{ project: scope.project, create: true, goal: "Read TSV",
      steps: [step, { ...step, after: [1] }] }],
  });
  assert.equal(launch.results[0].started, true);
  const flow = async () => (await dashboard.snapshot()).flows[0];
  const target = async () => {
    const { revision, generation } = await flow();
    return { ...scope, taskId: "step-1", revision, generation };
  };
  const rpc = (op, input) => dashboard.owner.request({ op, instance, payload: JSON.stringify(input) });
  const call = async (op, input) => {
    const response = await rpc(op, input);
    assert.ok(response.ok, response.error);
    return JSON.parse(response.value);
  };
  return {
    flow, rpc, call, target,
    get dashboard() { return dashboard; },
    get engine() { return engine; },
    state: join(cfg.state, "host-alpha"),
    async restart(populate) {
      await engine.close();
      engine = undefined;
      populate?.();
      await open();
    },
    pause: () => engine.execute("auto.pause", scope),
    info: (at) => call("node.info", at),
    act: (at, action) => call("node.act", { requestId: randomUUID(), ...at, ...action }),
  };
}

export async function wait(fn, timeout = 14000) {
  const end = Date.now() + timeout;
  do {
    const value = await fn();
    if (value) return value;
    await sleep(35);
  } while (Date.now() < end);
  assert.fail("Expected a live Roam task");
}
