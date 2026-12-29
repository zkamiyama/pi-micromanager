import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { demoHost } from "../studio/demo.mjs";
import { localHost } from "../studio/host.mjs";
import { roamDashboard } from "../studio/roam.mjs";
import { workspace } from "../studio/workspace.mjs";

test("Roam shows current workspace run counts independently of truncated graph history", async () => {
  let running = 3;
  const dashboard = roamDashboard({
    execute: async () => ({ projects: Array.from({ length: 1025 }, (_, i) => ({ id: "p"+i, tasks: [] })) }),
    runUsage: () => ({ running, uncertain: 1, limit: 32 }),
  }, "workspace", () => {});
  const first = await dashboard.snapshot();
  assert.equal(first.truncated, true);
  assert.deepEqual(first.flows, []);
  assert.deepEqual(first.runUsage, { running: 3, uncertain: 1, limit: 32 });
  running = 0;
  assert.equal((await dashboard.snapshot()).runUsage.running, 0);
});

function command({ instance, flows: [f] }, action) {
  return {
    instance, project: f.project, workflowId: f.id, generation: f.generation,
    revision: f.revision, action,
    ...(["approve", "decline"].includes(action) && { token: f.approvals[0].token }),
  };
}

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "studio-roam-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return {
    project: join(root, "repo"),
    state: join(root, "state"),
    models: [{ provider: "faux", model: "faux-1" }],
  };
}

async function until(dashboard, check) {
  for (let i = 0; i < 200; i++) {
    const snap = await dashboard.snapshot();
    if (check(snap.flows[0])) return snap;
    await sleep(50);
  }
  assert.fail("Roam did not receive the current workflow");
}

test("Roam reads the running Studio demo without granting simulation commands", async (t) => {
  const engine = demoHost();
  t.after(() => engine.close());
  const dashboard = roamDashboard(engine, "demo", () => {});
  const first = await dashboard.snapshot();
  const f = first.flows[0];
  assert.equal(first.mode, "demo");
  assert.equal(first.runUsage, undefined);
  assert.equal(f.scheduling, "off");
  assert.equal(f.canPause || f.canResume, false);
  assert.equal(f.steps[0].qc.verdict, "pass");
  assert.deepEqual(f.steps[3].dependsOn, ["api", "ui"]);
  assert.equal(await dashboard.command(command(first, "pause")), "denied");
  engine.request("act", {
    workflowId: f.id, expectedRevision: f.revision, commandId: randomUUID(),
    action: { type: "start", taskId: "api" },
  });
  const next = await dashboard.snapshot();
  assert.equal(next.flows[0].revision, f.revision + 1);
  assert.equal(next.flows[0].steps[1].status, "running");
});

test("Workspace uses Home receipts, enforces generations and rejects cross-project decisions", async (t) => {
  const { project, ...config } = setup(t);
  const projects = ["alpha", "beta"];
  const engine = await workspace(
    { ...config, projects: {}, newProjectRoot: project },
    () => {},
    async () => ({
      message: "Ready",
      tasks: projects.map((project) => ({
        project,
        goal: "Verify " + project,
        steps: [{
          title: "Scope", requirements: "Read local files", constraints: "Offline",
          nonGoals: "No releases", criteria: ["Reads files", "Preserves bytes"], after: [],
        }],
      })),
    }),
  );
  try {
    const plan = await engine.execute("plan", { text: "Never expose this conversation" });
    const { results } = await engine.execute("launch", {
      batch: "reviews", tasks: plan.tasks, origin: plan.origin, follow: false,
    });
    for (const result of results) assert.equal(result.started, true, result.error);
    let notifications = 0;
    const dashboard = roamDashboard(engine, "workspace", () => { notifications++; });
    const first = await until(dashboard, (f) => f.approvals[0]?.token);
    const f = first.flows[0];
    assert.equal(f.scheduling, "running");
    assert.equal(f.canPause, true);
    assert.equal(f.canResume, false);
    assert.equal(f.approvals[0].action, "git.commit");
    assert.equal(f.steps[0].brief, "Read local files");
    assert.equal(f.steps[0].active, 0);
    assert.equal(f.steps[0].qcBudget, 3);
    assert.match(f.steps[0].description, /No releases\nReads files\nPreserves bytes/);
    assert.doesNotMatch(JSON.stringify(first), /Never expose|summary|diagnostics|history|faux|sqlite/);
    const decline = command(first, "decline");
    for (const changes of [
      { project: projects.find((p) => p !== f.project) }, { instance: randomUUID() }, { workflowId: "unrelated" },
      { generation: f.generation + 1 }, { revision: f.revision + 1 }, { token: "other" },
    ]) assert.equal(await dashboard.command({ ...decline, ...changes }), "stale");
    for (const changes of [
      { action: "launch" }, { action: "pause" }, { extra: "unexpected" },
      { token: "" }, { generation: null }, { token: undefined },
    ]) assert.equal(await dashboard.command({ ...decline, ...changes }), "denied");
    assert.equal(notifications, 0);
    assert.equal(await dashboard.command(command(first, "pause")), "ok");
    const paused = await until(dashboard, (f) => f.canResume && f.approvals[0]?.token);
    assert.equal(paused.flows[0].scheduling, "paused");
    assert.notEqual(decline.token, paused.flows[0].approvals[0].token);
    assert.equal(await dashboard.command(decline), "stale");
    assert.equal(await dashboard.command(command(paused, "resume")), "ok");
    assert.equal(await dashboard.command(command(paused, "resume")), "stale");
    const resumed = await until(dashboard, (f) => f.canPause && f.approvals[0]?.token);
    assert.equal(await dashboard.command({ ...command(resumed, "decline"), token: decline.token }), "stale");
    const latest = command(resumed, "decline");
    assert.equal(await dashboard.command(latest), "ok");
    assert.equal(await dashboard.command(latest), "stale");
    const overview = await engine.execute("overview", {});
    const original = overview.projects.find((p) => p.id === f.project).tasks[0];
    assert.equal(original.home.history.length, 1);
    assert.equal(original.declinedStep, "step-1");
    assert.equal(original.enabled, false);
    const stopped = await dashboard.snapshot();
    assert.equal(stopped.flows.find((x) => x.project === f.project).canResume, false);
    assert.equal(notifications, 3);
  } finally {
    await engine.close();
  }
});

test("Standalone decisions follow the original approval and cannot launch a paid run while paused", async (t) => {
  const config = setup(t);
  const { project, models: [model] } = config;
  const git = (...args) => execFileSync("/usr/bin/git", args);
  git("init", "-q", "-b", "main", project);
  writeFileSync(join(project, "seed.txt"), "ready");
  git("-C", project, "add", ".");
  git("-C", project, "-c", "user.name=Demo", "-c", "user.email=demo@example.org",
    "commit", "-qm", "init");
  const engine = await localHost(config, () => {}, () => {});
  try {
    const scope = { workflowId: "verify" };
    await engine.request("create", {
      id: scope.workflowId, title: "Verify code", maxQcRounds: 2,
      maxParallelByRole: { implementer: 1, planner: 1, architect: 1, reviewer: 1 },
      permissions: { default: "deny", actions: { "git.commit": "ask" } },
      tasks: [{
        id: "one", title: "First", kind: "implementation", role: "implementer",
        description: "Review carefully", acceptanceCriteria: ["Local test"], dependsOn: [],
      }],
    });
    const { generation } = await engine.request("auto.configure", {
      ...scope, config: {
        runtime: "durable", workspaces: {}, managedWorktrees: true,
        models: { planner: model, implementer: model, qc: model, architect: model },
        test: { file: "node", args: ["--test"], timeoutMs: 10000, execution: "sandbox" },
        maxAttempts: 1,
      },
    });
    await engine.request("auto.start", { ...scope, expectedGeneration: generation });
    const dashboard = roamDashboard(engine, "standalone", () => {});
    const started = await until(dashboard, (f) => f.approvals[0]?.token);
    assert.equal(await dashboard.command(command(started, "pause")), "ok");
    const paused = await dashboard.snapshot();
    assert.equal(await dashboard.command(command(paused, "approve")), "ok");
    assert.equal(await dashboard.command(command(paused, "decline")), "stale");
    assert.equal((await engine.request("auto.permissions", scope)).approvals[0].state, "approved");
    assert.equal((await engine.request("auto.status", scope)).enabled, false);
    assert.deepEqual(await engine.request("agents.list", { view: "all" }), []);
  } finally {
    await engine.close();
  }
});

test("Only complete local decisions and current QC pass the dashboard boundary", async (t) => {
  const engine = demoHost();
  t.after(() => engine.close());
  const seed = engine.request("list", null)[0];
  const target = JSON.stringify(["api", "destination", "a".repeat(40),
    "mm/1234567890abcdef/billing/api"]);
  const approval = {
    workflowId: "billing", taskId: "schema", target, id: randomUUID(),
    action: "git.integrate", state: "pending", headSha: "b".repeat(40), runId: "demo-qc",
  };
  seed.tasks.schema.lastQc.headSha = approval.headSha;
  seed.tasks.api.spec.description = "missing api_key=never-send";
  seed.tasks.ui.lastQc = { ...seed.tasks.schema.lastQc, attempt: 0 };
  seed.retiredTaskIds = ["tests"];
  const publication = { ...approval, action: "git.push", target: "private git URL" };
  const local = {
    label: "repo",
    request(op) {
      switch (op) {
        case "list": return [seed];
        case "agents.list": return [{ workflowId: "billing", taskId: "ui", phase: "running",
          runId: "worker", inputState: "waiting", sessionId: "private session" }];
        case "auto.status": return { enabled: false, generation: 2, config: {} };
        case "auto.permissions": return {
          approvals: [approval, publication, {
            ...approval, taskId: "api", action: "git.commit", target: "destination",
          }],
        };
        default: assert.fail(op);
      }
    },
  };
  const dashboard = roamDashboard(local, "standalone", () => {});
  const snapshot = await dashboard.snapshot();
  const f = snapshot.flows[0];
  assert.doesNotMatch(JSON.stringify(snapshot), /never-send|private git URL|private session/);
  assert.equal(f.steps.length, 3);
  assert.equal(f.steps[2].qc, undefined);
  assert.equal(f.steps[2].status, "waiting");
  assert.ok(f.approvals[0].token);
  assert.equal(f.approvals[0].target, target);
  assert.equal(f.approvals[1].token, undefined);
  assert.equal(f.approvals[2].token, undefined);
  const title = seed.definition.title;
  seed.definition.title = "Long workflow title ".repeat(26);
  assert.equal((await dashboard.snapshot()).flows[0].approvals[0].token, undefined);
  seed.definition.title = title;
  local.label = "private-key";
  assert.equal((await dashboard.snapshot()).flows[0].approvals[0].token, undefined);
  local.label = "repo";
  approval.target = JSON.stringify(["api", "destination", "c".repeat(40), "other"]);
  assert.equal(await dashboard.command(command(snapshot, "approve")), "stale");
  approval.target = "{}";
  assert.equal((await dashboard.snapshot()).flows[0].approvals[0].token, undefined);
});

test("Snapshot budget counts UTF-8 bytes and never transports half a graph", async (t) => {
  const engine = demoHost();
  t.after(() => engine.close());
  const seed = engine.request("list", null)[0];
  seed.tasks.schema.spec.description = "日".repeat(4000);
  const entries = Array.from({ length: 60 }, (_, i) => ({
    workflow: { ...seed, definition: { ...seed.definition, id: "flow-" + i } },
    approvals: [], runs: [], home: { posts: [] },
  }));
  const local = {
    execute(op, i) {
      assert.equal(op, "overview");
      assert.deepEqual(i.activity, {});
      return { projects: [{ id: "large", tasks: entries }] };
    },
  };
  const dashboard = roamDashboard(local, "workspace", () => {});
  const result = await dashboard.snapshot();
  assert.ok(result.truncated);
  assert.ok(result.flows.length && result.flows.length < entries.length);
  assert.ok(result.flows.every((f) => f.steps.length === 4));
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 512 * 1024);
});

test("The graph and original conversation drop cancelled planners and superseded attempts together", async () => {
  const spec = { id: "tax", title: "Calculate tax", kind: "implementation", role: "implementer", dependsOn: [] };
  const task = { spec, status: "running", attempts: 2, qcRounds: 1 };
  const amendment = { id: "review", targetTaskId: "tax", status: "planning" };
  const workflow = { definition: { id: "billing", title: "Bill", tasks: [spec], maxQcRounds: 3 },
    tasks: { tax: task }, revision: 3, amendments: [amendment] };
  const writer = { workflowId: "billing", taskId: "tax", phase: "running", requestId: "auto:job",
    runId: "impl-tax-2", seat: "implementer", sessionId: "current" };
  const planner = { ...writer, runId: "plan-review", seat: "planner", sessionId: "planning" };
  const runs = [planner, writer];
  const data = { workflow, approvals: [], enabled: false, generation: 2, runs, home: { posts: [] } };
  const dashboard = roamDashboard({
    execute: () => ({ projects: [{ id: "app", tasks: [data] }] }),
  }, "workspace", () => assert.fail("Read issued a command"));
  async function check(count, status, role) {
    const { instance, flows: [flow] } = await dashboard.snapshot();
    const [step] = flow.steps;
    assert.deepEqual([step.active, step.status, step.role], [count, status, role]);
    const result = await dashboard.owner.request({ instance, op: "home.cards",
      payload: JSON.stringify({ project: "app", workflowId: "billing" }) });
    assert.equal(JSON.parse(result.value).running, count);
  }
  await check(2, "running", "implementer");
  runs.reverse();
  await check(2, "running", "implementer");
  amendment.status = "cancelled";
  await check(1, "running", "implementer");
  runs.push({ ...writer, runId: "impl-tax-1", inputState: "waiting" });
  await check(1, "running", "implementer");
  writer.inputState = "queued";
  await check(0, "queued", "implementer");
  writer.abortRequested = 1;
  await check(0, "stopping", "implementer");
  writer.phase = "settled";
  await check(0, "running", "implementer");
});

test("Home and graph withhold Resume during settlement, manual reconciliation and incomplete evidence", async () => {
  const spec = { id: "tax", title: "Calculate", role: "implementer", kind: "implementation", dependsOn: [] };
  const workflow = { definition: { title: "Invoices", id: "invoice", tasks: [spec], maxQcRounds: 2 },
    tasks: { tax: { spec, attempts: 1, qcRounds: 0, status: "running" } }, revision: 2, amendments: [] };
  const { questions } = await import("../dist/automation/report-projection.js");
  const auto = { enabled: false, generation: 3, config: { maxAttempts: 3 }, status: "Paused by operator" };
  const state = { workflow, auto, approvals: [] };
  const engine = { execute(op) {
    assert.equal(op, "overview");
    const posts = questions(state);
    return { projects: [{ id: "app", tasks: [{ ...state, ...auto, home: { posts } }] }] };
  } };
  const dashboard = roamDashboard(engine, "workspace", () => assert.fail("Unexpected dispatch"));
  const original = command(await dashboard.snapshot(), "resume");
  async function blocked() {
    assert.equal((await dashboard.snapshot()).flows[0].canResume, false);
    assert.ok(questions(state).every(p => p.options.every(o => o.id !== "resume")));
    assert.equal(await dashboard.command(original), "denied");
  }
  auto.settling = true;
  await blocked();
  delete auto.settling;
  auto.status = "Paused safely: Error: Run x requires manual reconciliation";
  await blocked();
  auto.status = "Paused after supervisor review of tax. Check elsewhere for manual reconciliation.";
  assert.equal((await dashboard.snapshot()).flows[0].canResume, true);
  state.unverified = true;
  await blocked();
});

test("Lane enrollment survives withdrawal of Windows trust on restart and explicit Start",async t=>{
  const config=setup(t),{project,models:[model]}=config;
  execFileSync("git",["init","-q","-b","main",project]);
  execFileSync("git",["-C",project,"-c","user.name=Fixture","-c","user.email=fixture@example.org","commit","--allow-empty","-qm","initial"]);
  const open=guarded=>localHost({...config,requireVerificationLanes:guarded},()=>{},()=>{});
  const scope={workflowId:"legacy"},def={id:scope.workflowId,title:"Before enrollment",maxQcRounds:2,
    maxParallelByRole:{implementer:1,planner:1,architect:1,reviewer:1},
    permissions:{default:"deny",actions:{"git.commit":"ask"}},
    tasks:[{id:"old",title:"Legacy",kind:"implementation",role:"implementer",dependsOn:[]}]};
  const first=await open(false);
  try{
    await first.request("create",def);
    const {generation}=await first.request("auto.configure",{...scope,config:{runtime:"durable",workspaces:{},managedWorktrees:true,
      models:{planner:model,implementer:model,qc:model,architect:model},test:{file:"node",args:["--test"],timeoutMs:10000,execution:"sandbox"},maxAttempts:1}});
    await first.request("auto.start",{...scope,expectedGeneration:generation});
    await until(roamDashboard(first,"standalone",()=>{}),f=>f.approvals[0]?.token);
  } finally {await first.close();}
  const next=await open(true);
  try{
    const current=await next.request("auto.status",scope);
    assert.equal(current.enabled,false);assert.match(current.status,/Legacy workflow/);
    await assert.rejects(next.request("auto.start",{...scope,expectedGeneration:current.generation}),/Legacy workflow/);
    await assert.rejects(next.request("create",{...def,id:"untagged"}),/Legacy workflow/);
    assert.deepEqual(await next.request("agents.list",{view:"all"}),[]);
  }finally{await next.close();}
});
