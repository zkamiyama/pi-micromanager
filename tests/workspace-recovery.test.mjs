import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { projectProfile } from "../studio/profiles.mjs";
import { workspace } from "../studio/workspace.mjs";
import { digest } from "../dist/automation/quality.js";
import { AutopilotLedger } from "../dist/automation/ledger.js";

const models = [
  { provider: "faux", model: "faux-1" },
  { provider: "opencode", model: "expert" },
  { provider: "openai", model: "supervisor" },
];
const explicit = { architect: { model: 1, effort: "high" } };

test("Advice requires an owner-selected Architect with isolated context and keeps explicit budgets", () => {
  const profile = (roles, attempts) =>
    projectProfile({ models, defaults: { roles, attempts } }, "");
  const baseline = profile({});
  assert.equal(baseline.maxAttempts, 3);
  assert.equal(baseline.recovery, undefined);
  assert.equal(profile({ qc: { model: 1 } }).recovery, undefined);
  assert.ok(profile({ architect: { model: 0 } }).recovery);
  assert.ok(profile({architect:{model:0},supervisor:{model:0}}).recovery);
  const advised = profile(explicit);
  assert.deepEqual(advised.recovery.supervisor, {
    ...models[1],
    effort: "high",
  });
  assert.equal(advised.maxAttempts, 6);
  assert.equal(advised.recovery.architectAfter, 3);
  assert.equal(advised.recovery.supervisorAfter, 5);
  const custom = (a, b) =>
    projectProfile(
      {
        models,
        defaults: { roles: explicit, architectAfter: a, supervisorAfter: b },
      },
      "",
    );
  const early = custom(1, 3);
  assert.equal(early.recovery.architectAfter, 1);
  assert.equal(early.recovery.supervisorAfter, 3);
  assert.notEqual(early.quality.version, advised.quality.version);
  assert.throws(() => custom(3, 3), /thresholds/);
  assert.equal(profile(explicit, 2).maxAttempts, 2);
  const separate = profile({ ...explicit, supervisor: { model: 2 } });
  assert.deepEqual(separate.recovery.supervisor, models[2]);
  assert.notEqual(separate.quality.version, advised.quality.version);
  const disabled = profile({ ...explicit, supervisor: null });
  assert.equal(disabled.recovery, undefined);
  assert.equal(disabled.maxAttempts, 3);
  assert.throws(() => profile({ supervisor: { model: 2 } }), /Architect/);
  assert.throws(() => profile({ ...explicit, supervisor: {} }));
  assert.throws(() => profile({ ...explicit, supervisor: { model: -1 } }));
  assert.throws(() =>
    projectProfile(
      {
        models: [...models, { provider: "agy", model: "default" }],
        agyWorker: "/trusted/agy",
        defaults: { roles: { ...explicit, supervisor: { model: 3 } } },
      },
      "",
    ),
  );
});

test("Previously pinned four-role choices never enable paid recovery on upgrade", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "old-recovery-roles-"));
  const config = {
    state: root,
    projects: {},
    newProjectRoot: join(root + "-projects"),
    models,
  };
  const source = digest(JSON.stringify([models, undefined, undefined]));
  const pinned = { planner: 0, implementer: 0, qc: 0, architect: 1 };
  writeFileSync(
    join(root, "role-models.json"),
    JSON.stringify({ source, entries: [["", pinned]] }),
  );
  const w = await workspace(config, () => {});
  t.after(async () => {
    await w.close();
    rmSync(root, { recursive: true, force: true });
    rmSync(config.newProjectRoot, { recursive: true, force: true });
  });
  const { defaultProfile: profile } = await w.execute("overview");
  assert.equal(profile.maxAttempts, 3);
  assert.equal(profile.recovery, undefined);
  const {
    models: frozen,
    test,
    maxAttempts,
    quality,
  } = projectProfile(
    {
      ...config,
      defaults: { roles: { architect: { model: 1 }, supervisor: null } },
    },
    "",
  );
  const previous = digest(
    JSON.stringify({ protocol: 3, models: frozen, test, maxAttempts }),
  );
  assert.equal(quality.profile, previous);
  assert.equal(quality.version, profile.version);
  assert.deepEqual((await w.execute("pi.models", { project: "" })).roles, {
    ...pinned,
    home:null,
    supervisor: null,
  });
});

test("Review recovery before launch, freeze roles and budgets, reject stale previews", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "recovery-roles-"));
  const config = {
    state: join(root, "state"),
    projects: {},
    newProjectRoot: join(root, "projects"),
    models,
  };
  const w = await workspace(config, () => {});
  t.after(async () => {
    await w.close();
    rmSync(root, { recursive: true, force: true });
  });
  const current = () => w.execute("pi.models", { project: "" });
  const save = async (changes) => {
    const { roles, revision } = await current();
    return w.execute("pi.select", {
      project: "",
      revision,
      roles: { ...roles, ...changes },
    });
  };
  await save({ supervisor: 1 });
  assert.ok((await w.execute("overview")).defaultProfile.recovery);
  await save({ architect: 1, supervisor: 1 });
  const old = (await w.execute("overview")).defaultProfile;
  await save({ supervisor: 2 });
  const reviewed = (await w.execute("overview")).defaultProfile;
  assert.deepEqual(reviewed.recovery.supervisor, models[2]);
  assert.equal(reviewed.maxAttempts, 6);
  const task = {
    project: "alpha",
    create: true,
    goal: "Review fixture",
    steps: [
      {
        title: "Test",
        requirements: "Create fixture",
        constraints: "Local only",
        nonGoals: "No publish",
        criteria: ["Fixture exists", "Test passes"],
      },
    ],
  };
  const launch = () => w.execute("launch", { batch: "advice", tasks: [task] });
  await assert.rejects(launch(), /Review/);
  task.reviewedProfile = old.version;
  await assert.rejects(launch(), /Review/);
  assert.equal((await w.execute("overview")).projects.length, 0);
  task.reviewedProfile = reviewed.version;
  const {
    results: [started],
  } = await launch();
  assert.equal(started.started, true, started.error);
  await save({ supervisor: null });
  const overview = await w.execute("overview");
  assert.equal(overview.defaultProfile.recovery, undefined);
  const saved = overview.projects[0].tasks[0];
  assert.equal(saved.version, reviewed.version);
  assert.equal(saved.workflow.definition.maxQcRounds, 6);
  const audit = await w.execute("inspect", {
    project: "alpha",
    workflowId: started.workflowId,
    taskId: "step-1",
  });
  assert.deepEqual(audit.recovery.supervisor, models[2]);
  assert.equal(audit.maxAttempts, 6);
  assert.deepEqual(audit.recoveryHistory, []);
});

test("An unfinished legacy batch keeps its reviewed three-attempt profile on upgrade", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "legacy-recovery-"));
  const cfg = {
    state: join(root, "state"),
    projects: {},
    newProjectRoot: join(root, "projects"),
    models,
    defaults: { roles: explicit },
  };
  // Before recovery supported this role the profile contained no advisor,
  // even when its diagnostic Architect differed from QC.
  let w = await workspace(
    { ...cfg, defaults: { roles: { ...explicit, supervisor: null } } },
    () => {},
  );
  t.after(async () => {
    await w.close();
    rmSync(root, { recursive: true, force: true });
  });
  const old = (await w.execute("overview")).defaultProfile;
  const path = join(cfg.newProjectRoot, "alpha");
  mkdirSync(path);
  const task = {
    project: "alpha",
    create: true,
    goal: "Recover fixture",
    steps: [
      {
        title: "Test",
        requirements: "Create fixture",
        constraints: "Local only",
        nonGoals: "No publish",
        criteria: ["Fixture exists", "Test passes"],
      },
    ],
  };
  const batch = "previous";
  const response = await w.execute("launch", { batch, tasks: [task] });
  assert.equal(response.results[0].started, false);
  assert.equal((await w.execute("overview")).batches.length, 1);
  await w.close();
  rmSync(path, { recursive: true });
  w = await workspace(cfg, () => {});
  assert.equal((await w.execute("overview")).defaultProfile.maxAttempts, 6);
  const {
    results: [started],
  } = await w.execute("launch.retry", { batch });
  assert.equal(started.started, true, started.error);
  const resumed = (await w.execute("overview")).projects[0].tasks[0];
  assert.equal(resumed.workflow.definition.maxQcRounds, 3);
  assert.equal(resumed.version, old.version);
  const audit = await w.execute("inspect", {
    project: "alpha",
    workflowId: started.workflowId,
    taskId: "step-1",
  });
  assert.equal(audit.maxAttempts, 3);
  assert.equal(audit.recovery, undefined);
});

test("Studio preserves recovery evidence and rejects stale restarts through the secure host", async () => {
  const root = mkdtempSync(join(tmpdir(), "studio-recovery-smoke-"));
  const cfg = {
    state: join(root, "state"),
    projects: {},
    newProjectRoot: join(root, "projects"),
    models: [
      { provider: "faux", model: "faux-1" },
      { provider: "faux", model: "faux-2" },
    ],
    defaults: { roles: { architect: { model: 1 } } },
  };
  const spec = {
    title: "Synthetic",
    requirements: "Create fixture",
    constraints: "Local only",
    nonGoals: "No publish",
    criteria: ["Fixture exists", "Test passes"],
  };
  let w;
  try {
    w = await workspace(cfg, () => {});
    const { defaultProfile } = await w.execute("overview");
    assert.equal(defaultProfile.maxAttempts, 6);
    const task = {
      project: "alpha",
      create: true,
      goal: "Review fixture",
      steps: [spec, { ...spec, title: "Other", after: [1] }],
      reviewedProfile: defaultProfile.version,
    };
    const {
      results: [started],
    } = await w.execute("launch", { batch: "smoke", tasks: [task] });
    assert.equal(started.started, true, started.error);
    const scope = { project: "alpha", workflowId: started.workflowId };
    const audit = () => w.execute("inspect", { ...scope, taskId: "step-1" });
    const initial = await audit();
    await w.execute("auto.pause", {
      ...scope,
      expectedGeneration: initial.generation,
    });
    assert.equal((await audit()).enabled, false);
    await assert.rejects(
      w.execute("auto.start", {
        ...scope,
        expectedGeneration: initial.generation,
      }),
      /generation changed/i,
    );
    await assert.rejects(
      w.execute("auto.pause", {
        ...scope,
        expectedGeneration: initial.generation,
      }),
      /generation changed/i,
    );
    const graph = (await w.execute("overview")).projects[0].tasks[0].workflow;
    await w.close();
    w = undefined;
    const ledger = new AutopilotLedger(
      join(cfg.state, "host-alpha", "autopilot.sqlite"),
    );
    try {
      // A stopped private host lets the test seed recovery receipts without
      // starting a model or requiring an isolated worker.
      const [record] = ledger.list();
      // A Supervisor consultation requires a workflow free of pending permissions.
      const permissions = new DatabaseSync(
        join(cfg.state, "host-alpha", "workflow-permissions.sqlite"),
      );
      permissions.exec("DELETE FROM workflow_approvals");
      permissions.close();
      const incident = {
        role: "supervisor",
        taskId: "step-1",
        reason: "silent",
        runId: "synthetic",
        reminders: 2,
      };
      ledger.recovery.reminder(
        { ...record, taskId: "step-1", runId: "synthetic" },
        1,
      );
      ledger.recovery.reminder(
        { ...record, taskId: "step-1", runId: "synthetic" },
        2,
      );
      ledger.recovery.reminder(
        { ...record, taskId: "step-2", runId: "other" },
        1,
      );
      ledger.recovery.claim(record, graph, incident);
      ledger.recovery.finish(record, incident, {
        action: "pause",
        advice: "Check the fixture.",
      });
      ledger.setStatus(
        record.projectId,
        record.orchestraWorkspaceId,
        record.workflowId,
        false,
        "Paused after supervisor review of step-1. Check the fixture.",
      );
    } finally {
      ledger.close();
    }
    w = await workspace({ ...cfg, defaults: {} }, () => {});
    const overview = await w.execute("overview");
    assert.equal(overview.defaultProfile.recovery, undefined);
    assert.equal(overview.projects[0].tasks[0].recoveryHistory.length, 5);
    const actual = await audit();
    assert.equal(actual.enabled, false);
    assert.equal(actual.maxAttempts, 6);
    assert.equal(actual.recovery.supervisor.model, "faux-2");
    assert.deepEqual(
      actual.recoveryHistory.map((e) => e.event),
      ["pause", "review", "nudge", "nudge"],
    );
    assert.equal(actual.recoveryOutcomes.intervened, 2);
    assert.equal(actual.recoveryOutcomes.verifiedPassed, 0);
    assert.equal(
      actual.recoveryHistory.every((e) => e.taskId === "step-1"),
      true,
    );
    const [post] = overview.projects[0].tasks[0].home.posts;
    assert.equal(post.kind, "recovery");
    assert.equal(post.report.role, "supervisor");
    assert.match(post.report.summary, /Check the fixture/);
    await w.execute("home.decide", { ...scope, id: post.id, choice: "resume" });
    assert.equal((await audit()).enabled, true);
    const info = await w.execute("dag.info", scope);
    assert.match(info.homeDecisions.at(-1), /step-1.*Resume scheduling/);
  } finally {
    await w?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("cascade requires explicit bounded model selections and cannot silently change the old routing",()=>{
 const profile=(cascade,attempts=8,roles=explicit)=>projectProfile({models,defaults:{roles,cascade,attempts}},"");
 const config=profile([{model:2,effort:"medium"},{model:1,effort:"low"}]);
 assert.deepEqual(config.recovery.cascade,[{...models[2],effort:"medium"},{...models[1],effort:"low"}]);
 assert.notEqual(config.quality.profile,profile(undefined).quality.profile);
 for(const list of [[],[{model:3}],Array(4).fill({model:1})])assert.throws(()=>profile(list));
 assert.throws(()=>profile([{model:2}],4));
 assert.throws(()=>profile([{model:2}],8,{}));
});

test("new eligible profiles default to the configured supervisor in a separate audit session",()=>{
  const roles={...explicit,supervisor:{model:2,effort:"high"}};
  const profile=defaults=>projectProfile({models,defaults:{roles,...defaults}},"");
  assert.deepEqual(profile({}).recovery.cascade,[{...models[2],effort:"high"}]);
  assert.equal(profile({cascade:false}).recovery.cascade,undefined);
  assert.equal(profile({attempts:4}).recovery.cascade,undefined);
  assert.equal(profile({}).maxAttempts,6);
});
