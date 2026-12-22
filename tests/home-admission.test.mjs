import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
} from "@earendil-works/pi-ai/providers/faux";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { WorkflowReports } from "../dist/automation/workflow-reports.js";
import { ManagedWorktreeProvisioner } from "../dist/automation/worktree-provisioner.js";
import { workspace } from "../studio/workspace.mjs";

const task = {
  project: "alpha",
  goal: "Review the examples",
  steps: [
    {
      title: "Review",
      requirements: "Check examples",
      constraints: "Local only",
      nonGoals: "No release",
      criteria: ["Readable", "No writes"],
      after: [],
    },
  ],
};
const proposal = { message: "Ready", tasks: [task] };
const request = (more = {}) => ({
  text: task.goal,
  requestId: crypto.randomUUID(),
  autoStart: true,
  ...more,
});

async function setup(t, planner, separate = false) {
  const root = mkdtempSync(join(tmpdir(), "home-admission-"));
  const config = {
    projects: {},
    state: join(root, "state"),
    newProjectRoot: join(root, "projects"),
    models: [{ provider: "faux", model: "faux-1" }],
    semanticMemory: false,
    ...(separate ? { defaults: { roles: { home: { model: 0 } } } } : {}),
  };
  const open = () => workspace(config, () => {}, planner);
  let app = await open();
  t.after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });
  return {
    call: (op, input = {}) => app.execute(op, input),
    async restart() {
      await app.close();
      app = await open();
    },
  };
}

test("Automatic approval belongs to one preference revision at each paid handoff and launch", async (t) => {
  const calls = [];
  let at, entered, release;
  const { call, restart } = await setup(
    t,
    async (_config, _input, tool) => {
      const stage = tool ? "home" : "planner";
      calls.push(stage);
      if (stage === at) {
        entered.resolve();
        await release.promise;
      }
      return tool
        ? { delegate: true, message: "Check the examples" }
        : proposal;
    },
    true,
  );
  const prefs = (changes) => call("launch.preferences", changes);
  let current = await prefs();
  const original = current.version;
  for (const [stage, setting, restore] of [
    ["home", "autoStart", false],
    ["home", "autoFollow", true],
    ["planner", "autoStart", true],
  ]) {
    at = stage;
    calls.length = 0;
    entered = Promise.withResolvers();
    release = Promise.withResolvers();
    const pending = call("plan", request({ follow: true }));
    await entered.promise;
    current = await prefs({ ...current, [setting]: false });
    if (restore) current = await prefs({ ...current, [setting]: true });
    release.resolve();
    await assert.rejects(pending, /preferences changed/);
    assert.deepEqual(calls, stage === "home" ? ["home"] : ["home", "planner"]);
    assert.deepEqual((await call("overview")).projects, []);
    if (!restore) current = await prefs({ ...current, [setting]: true });
  }
  at = null;
  calls.length = 0;
  await assert.rejects(
    call("plan", request({ preferenceVersion: original })),
    /preferences changed/,
  );
  assert.deepEqual(calls, []);
  const input = request({ preferenceVersion: current.version });
  const result = await call("plan", input);
  assert.ok(result.launch.results[0].started);
  await prefs({ ...current, autoStart: false });
  await restart();
  const replay = await call("plan", input);
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.launch, result.launch);
  assert.deepEqual(
    await call("plan.receipt", { requestId: input.requestId }),
    replay,
  );
  assert.deepEqual(calls, ["home", "planner"]);
  const preview = await call(
    "plan",
    request({ autoStart: false, preferenceVersion: original }),
  );
  assert.equal(preview.launch, undefined);
  assert.equal(preview.tasks.length, 1);
  assert.deepEqual(calls, ["home", "planner", "home", "planner"]);
});

test("Preparing a worktree is not a paused workflow that can be started again", async (t) => {
  const { call } = await setup(t, () => proposal);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const proto = ManagedWorktreeProvisioner.prototype;
  const ensure = proto.ensure;
  t.mock.method(proto, "ensure", async function (...args) {
    entered.resolve();
    await release.promise;
    return ensure.apply(this, args);
  });
  const launch = call("plan", request({ follow: false }));
  const read = async () => (await call("overview")).projects[0].tasks[0];
  try {
    await Promise.race([entered.promise, launch.then(() => assert.fail("No worktree preparation"))]);
    const pending = await read();
    assert.equal(pending.starting, true);
    assert.equal(pending.enabled, false);
    const scope = { project: "alpha", workflowId: pending.workflow.definition.id };
    assert.deepEqual(pending.home.posts, []);
    await assert.rejects(
      call("home.decide", { ...scope, id: "early", choice: "resume" }),
      /already starting/,
    );
    const inspected = await call("inspect", {
      ...scope, taskId: Object.keys(pending.workflow.tasks)[0],
    });
    assert.equal(inspected.starting, true);
    await assert.rejects(
      call("auto.start", { ...scope, expectedGeneration: pending.generation }),
      /already starting/,
    );
  } finally {
    release.resolve();
    await launch;
  }
  assert.ok((await launch).launch.results[0].started);
  assert.equal((await read()).starting, undefined);
});

test("Failed startup shows the latest Home question even after worktree identities were saved", async (t) => {
  const { call } = await setup(t, () => proposal);
  const proto = AutopilotLedger.prototype;
  const save = proto.save;
  t.mock.method(proto, "save", function (...args) {
    const saved = save.apply(this, args);
    if (Object.keys(saved.config.workspaces).length)
      throw Error("Interrupted after provisioning");
    return saved;
  });
  const input = request({ follow: false });
  const result = await call("plan", input);
  assert.match(result.launch.results[0].error, /Interrupted after provisioning/);
  const view = (await call("overview")).projects[0].tasks[0];
  assert.equal(view.starting, undefined);
  assert.equal(view.enabled, false);
  assert.equal(view.home.reconciling, false);
  assert.ok(view.home.posts.some(p => p.generation === view.generation &&
    p.options.some(o => o.id === "resume")));
  assert.equal((await call("plan", input)).replayed, true);
  assert.equal(proto.save.mock.callCount(), 2);
});

test("A suspended scheduler cannot acknowledge a start or spend a worktree", async (t) => {
  const { call } = await setup(t, () => proposal);
  t.mock.method(WorkflowReports.prototype, "restore", async () => {
    throw Error("Unavailable during restore");
  });
  const ensure = t.mock.method(ManagedWorktreeProvisioner.prototype, "ensure");
  const result = await call("plan", request({ follow: false }));
  assert.equal(result.launch.results[0].started, false);
  assert.match(result.launch.results[0].error, /scheduler unavailable/i);
  assert.equal(ensure.mock.callCount(), 0);
  assert.equal((await call("overview")).projects[0].tasks[0].enabled, false);
});

test("A Home draft expires even when no one opens Drafts before Send", async (t) => {
  let calls = 0;
  const { call } = await setup(t, () => {
    calls++;
    return { message: "Answer", tasks: [] };
  });
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const { retentionVersion } = await call("drafts.settings", {
    days: 1, reviewed: [], retentionVersion: (await call("drafts.list")).retentionVersion,
  });
  const { version } = await call("drafts.put", {
    retentionVersion,
    key: "home/",
    value: { text: task.goal },
    version: null,
  });
  now += 86400000 - 1;
  await call("plan", request({ draftVersion: version, autoStart: false }));
  now++;
  await assert.rejects(
    call("plan", request({ draftVersion: version })),
    /expired/,
  );
  assert.equal(calls, 1);
  assert.deepEqual((await call("drafts.list")).items, []);
});

test("Start checks the saved plan at first admission, including concurrent edits, deletion and expiry", async (t) => {
  const { call } = await setup(t);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const { retentionVersion } = await call("drafts.settings", {
    days: 1, reviewed: [], retentionVersion: (await call("drafts.list")).retentionVersion,
  });
  const key = "plan/proof";
  const save = async (version = null, value = { tasks: [task] }) =>
    (await call("drafts.put", { key, version, value, retentionVersion })).version;
  const start = (planVersion, input = task) =>
    call("launch", {
      batch: "proof",
      planVersion,
      tasks: [{ ...input, create: true }],
    });
  const first = await save();
  const second = await save(first);
  await assert.rejects(start(first), /Draft changed/);
  await save(second, null);
  await assert.rejects(start(second), /Draft changed/);
  const third = await save();
  now += 86400000;
  await assert.rejects(start(third), /expired/);
  const last = await save();
  await assert.rejects(
    start(last, { ...task, goal: "Different goal" }),
    /Draft changed/,
  );
  const before = await call("overview");
  assert.deepEqual([before.batches, before.projects], [[], []]);
  const result = await start(last);
  assert.equal(result.results[0].started, true);
  assert.deepEqual((await call("drafts.list")).items, []);
  assert.equal((await start(last)).results[0].existing, true);
});

test("A different batch creating the proposed project invalidates the entire new-project review", async (t) => {
  const { call } = await setup(t);
  const create = { ...task, create: true };
  const first = { batch: "first", tasks: [create] };
  assert.ok((await call("launch", first)).results[0].started);
  const stale = {
    batch: "second",
    tasks: [{ ...create, project: "beta" }, create],
  };
  await assert.rejects(call("launch", stale), /[Pp]roject.*changed/);
  const before = await call("overview");
  assert.deepEqual(
    before.projects.map((p) => [p.id, p.tasks.length]),
    [["alpha", 1]],
  );
  assert.deepEqual(before.batches, []);
  assert.equal((await call("launch", first)).results[0].existing, true);
  const reviewed = {
    ...stale,
    tasks: [stale.tasks[0], { ...task, create: false }],
  };
  assert.ok((await call("launch", reviewed)).results.every((r) => r.started));
});

for (const project of ["", "alpha"])
  test(`A fresh native chat for ${project || "all projects"} cannot inherit a pending plan or its transcript`, async (t) => {
    const models = createModels();
    const faux = fauxProvider({ tokensPerSecond: 100000 });
    models.setProvider(faux.provider);
    t.mock.method(ModelRuntime, "create", async () => models);
    const { call, restart } = await setup(t);
    const entered = Promise.withResolvers(),
      release = Promise.withResolvers();
    const seen = [];
    faux.setResponses([
      async () => {
        entered.resolve();
        await release.promise;
        return fauxAssistantMessage(JSON.stringify(proposal));
      },
      (ctx) => {
        seen.push(ctx.messages);
        return fauxAssistantMessage(
          JSON.stringify({ message: "Fresh answer", tasks: [] }),
        );
      },
    ]);
    if (project) {
      const first = await call("launch", {
        batch: "seed",
        tasks: [{ ...task, create: true }],
      });
      assert.ok(first.results[0].started);
    }
    const selected = (overview) =>
      project ? overview.profiles[project] : overview.defaultProfile;
    const before = await call("overview");
    const { routing } = selected(before);
    const old = call(
      "plan",
      request({ current: project, routing, text: "old-private-task" }),
    );
    await entered.promise;
    let fresh;
    try {
      fresh = await call("home.new", { project, routing, confirm: true });
      assert.notEqual(fresh.routing, routing);
      await assert.rejects(
        call("home.new", { project, routing, confirm: true }),
        /changed/,
      );
    } finally {
      release.resolve();
    }
    await assert.rejects(old, /changed/);
    await restart();
    const overview = await call("overview");
    assert.deepEqual(
      overview.projects.flatMap((p) =>
        p.tasks.map((t) => t.workflow.definition.id),
      ),
      project ? ["wk-seed-0"] : [],
    );
    assert.equal(selected(overview).routing, fresh.routing);
    if (project)
      assert.equal(
        before.defaultProfile.routing,
        overview.defaultProfile.routing,
      );
    const next = { project, routing: fresh.routing };
    assert.deepEqual((await call("home.history", next)).turns, []);
    await call("plan", {
      current: project,
      text: "new question",
      routing: fresh.routing,
    });
    assert.equal(seen.length, 1);
    assert.doesNotMatch(JSON.stringify(seen), /old-private-task/);
    assert.deepEqual(
      (await call("home.history", next)).turns.map((x) => x.text),
      ["new question", "Fresh answer"],
    );
  });
