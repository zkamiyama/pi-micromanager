import { ownerPolicy } from "./verification-fixture.mjs";
import { ownerProjectChecks } from "../application/project-checks.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ManagedWorktreeProvisioner } from "../dist/automation/worktree-provisioner.js";
import { workspace } from "../studio/workspace.mjs";
import { roamDashboard } from "../studio/roam.mjs";
import { launchProgress } from "../studio/roam-goals.mjs";

const step = {
  title: "Prepare statements", requirements: "Review examples", constraints: "Keep local",
  nonGoals: "No export", criteria: ["Reports totals", "Keeps original invoices"], after: [],
};

async function fixture(t, { project = "alpha", target = project, separateHome = false, single = false, allowNew = false, verification = false, owner = false, respond } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "roam-goals-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const projects = {};
  for (const p of single ? [project] : [project, "bravo"]) {
    const path = projects[p] = join(dir, p);
    execFileSync("git", ["init", "-q", "-b", "main", path]);
    execFileSync("git", ["-C", path, "-c", "user.name=Demo", "-c", "user.email=user@example.org",
      "commit", "--allow-empty", "-qm", "initial"]);
  }
  const state = join(dir, "state");
  const verificationSettings=verification?{verificationProjects:[project],
    [verification==="pending"?"pendingVerificationProjects":"trustedWindowsProjects"]:
      {[project]:ownerPolicy(dir,project,projects[project]).binding}}:{};
  const calls = [];
  const open = async ({beforeEnrollment = false} = {}) => {
    const engine = await workspace({ state, projects, ...(!beforeEnrollment && verificationSettings), models: [{ provider: "faux", model: "faux-1" }],
      ...(allowNew && { newProjectRoot: join(dir, "new-projects") }),
      ...(separateHome && { defaults: { roles: { home: { model: 0 } } } }),
      semanticMemory: false }, () => {}, async (_cfg, input, tool, instructions) => {
      calls.push({ input, tool, instructions });
      assert.notEqual(tool?.name, "home_intake");
      if (respond) return respond(input);
      if (input.request === "question") return { message: "Please clarify", tasks: [] };
      return { message: "Ready", tasks: [{ project: target, goal: input.request, steps: [step] }] };
    }, undefined, owner ? ownerProjectChecks(state) : undefined);
    const dashboard = roamDashboard(engine, "workspace", () => {});
    const { instance } = await dashboard.snapshot();
    const { request, drain } = dashboard.owner;
    const rpc = (op, input, id = instance) => request({ op, instance: id, payload: JSON.stringify(input) });
    async function call(op, input) {
      const data = await rpc(op, input);
      assert.ok(data.ok, data.error);
      return JSON.parse(data.value);
    }
    async function goal(text = "Prepare all statements") {
      const { autoStart, routing, version } = await call("goal.context", { project });
      const { revision } = await call("knowledge.list", { project });
      const { memoryDigest } = await call("knowledge.preview", { project, text, revision });
      return { project, version, routing, memoryDigest, autoStart, text, requestId: randomUUID() };
    }
    return { goal, dashboard, engine, call, rpc, drain, close: async () => { await drain(); await engine.close(); } };
  };
  return { open, calls, state };
}

// The original Luna request was misclassified as a request to edit a selected workflow.
const originalRequest = "Implement now in the existing project example only. Return exactly one task containing one implementation step with after=[]. Fix the bug in inc.mjs where the exported inc function subtracts 1. It must add one. Preserve the named export, use node:test regression tests for inc(0) === 1 and inc(-2) === -1, and no dependencies or unrelated changes. Use the host TDD workflow. Do not create a project, merge, push, or publish.";

for (const separateHome of [false, true]) {
  test(`Roam New goal sends an unchanged implementation request to Planner with ${separateHome ? "separate" : "shared"} Home`, async t => {
    const project = "example";
    const { open, calls } = await fixture(t, { project, separateHome, allowNew: true });
    const host = await open();
    t.after(() => host.close());
    const { engine, call, rpc, goal, drain, dashboard } = host;
    const text = "Remember the private testing convention";
    const { revision } = await call("knowledge.list", { project });
    await call("knowledge.save", { project, revision, text, pinned: true });
    const input = await goal(originalRequest);
    assert.equal((await rpc("goal.submit", { ...input, intent: "chat" })).ok, false);
    await call("goal.submit", input);
    await drain();
    const result = await call("goal.status", { requestId: input.requestId });
    assert.equal(result.phase, "complete");
    assert.equal(result.results[0].started, true);
    assert.equal(calls.length, 1);
    for (const turn of calls) {
      assert.equal(turn.input.intent, "new-goal");
      assert.equal(turn.input.current, project);
      assert.equal(turn.input.request, originalRequest);
      assert.equal(turn.input.allowNew, false);
    }
    assert.equal(calls[0].input.projectMemory[0].text, text);
    const planner = calls.at(-1);
    assert.equal(planner.input.homeHandoff, undefined);
    assert.equal(planner.tool.name, "propose_workspace_plan");
    assert.equal(planner.tool.parameters.properties.tasks.minItems, 1);
    assert.deepEqual(planner.input.capabilities.allowed, ["propose_workspace_plan"]);
    assert.match(planner.input.scheduling, /Maximize safe parallelism/);
    assert.match(planner.input.scheduling, /disjoint files/);
    assert.match(planner.input.scheduling, /after only for genuine prerequisites or conflicting edits/);
    assert.equal(planner.input.capabilities.unavailable.edit, undefined);
    assert.match(planner.instructions, /new DAG/i);
    const { flows } = await dashboard.snapshot();
    assert.equal(flows.length, 1);
    assert.equal(flows[0].project, project);
    assert.equal(flows[0].steps[0].attempts, 0);
    assert.deepEqual(flows[0].approvals.map(a => a.action), ["git.commit"]);
  });
}

test("Roam dispatches through Home once, recovers a lost receipt after restart and refuses other methods", async t => {
  const { open, calls } = await fixture(t);
  let host = await open();
  t.after(() => host.close());
  const input = await host.goal();
  assert.equal(input.autoStart, true);
  const { requestId } = input;
  const initial = await host.dashboard.snapshot();
  assert.deepEqual(initial.projects, ["alpha", "bravo"]);
  for (const [op, payload, instance] of [
    ["pi.auth", {}], ["launch", {}], ["goal.submit", { ...input, follow: true }],
    ["goal.submit", { ...input, memoryDigest: undefined }], ["goal.submit", input, "old"],
    ["goal.submit", { ...input, query: "private" }], ["goal.submit", { ...input, homeUpdates: "yes" }],
  ]) assert.equal((await host.rpc(op, payload, instance)).ok, false);
  assert.equal(calls.length, 0);
  const send = () => host.call("goal.submit", input);
  const same = Object.fromEntries(Object.entries(input).reverse());
  assert.deepEqual(await Promise.all([send(),host.call("goal.submit", same)]), [{ phase: "planning" },{ phase: "planning" }]);
  assert.equal((await host.rpc("goal.submit", {...input,text:"different"})).ok, false);
  await host.drain();
  const status = () => host.call("goal.status", { requestId });
  const received = await status();
  assert.deepEqual(received, { phase: "complete", results: [
    { project: "alpha", workflowId: "wk-b" + requestId + "-0", started: true, existing: false },
  ] });
  await host.close();
  host = await open();
  assert.deepEqual(await status(), received);
  assert.equal((await host.rpc("goal.submit",input,initial.instance)).ok, false);
  await send();
  await host.drain();
  assert.deepEqual(await status(), received);
  assert.equal(calls.length,1);
  assert.equal((await host.dashboard.snapshot()).flows.length,1);
});

test("Only explicitly selected Chat updates make a Studio explanation eligible, with Git approval still pending", async t => {
  const { open, calls } = await fixture(t);
  const host = await open();
  t.after(() => host.close());
  const { call, goal, engine, drain, rpc } = host;
  const context = await call("goal.context", { project: "alpha" });
  assert.equal(context.autoFollow, true);
  for (const [autoStart, selected, reviewed, expected] of [
    [true, undefined, undefined, false], // older client
    [true, false, undefined, false],
    [true, true, undefined, true],
    [false, true, true, true],
    [false, true, false, false],
    [false, true, undefined, false],
    [false, false, false, false],
  ]) {
    const input = { ...await goal(), autoStart, homeUpdates: selected };
    const { requestId } = input;
    await call("goal.submit", input);
    await drain();
    if (!autoStart) {
      const review = await call("goal.status", { requestId });
      assert.equal(review.phase, "review");
      assert.equal(review.updatesHome, selected ? context.home : undefined);
      const start = { requestId, ticket: review.ticket, steps: [review.tasks[0].steps] };
      if (!selected) assert.equal((await rpc("goal.start", { ...start, homeUpdates: true })).ok, false);
      await call("goal.start", { ...start, homeUpdates: reviewed });
      await drain();
    }
    const result = await call("goal.status", { requestId });
    assert.equal(result.phase, "complete");
    const { projects } = await engine.execute("overview", { activity: {} });
    const task = projects[0].tasks.find(t => t.workflow.definition.id === result.results[0].workflowId);
    const approval = task.home.posts.find(p => p.kind === "permission");
    assert.equal(approval.approval.action, "git.commit");
    assert.equal(approval.automatic, expected);
    assert.equal(task.workflow.tasks["step-1"].attempts, 0);
  }
  assert.equal(calls.length, 7); // Roam never requests a Studio explanation on its own.
});

test("Home update consent must remain current through a reviewed launch", async t => {
  const { open, calls } = await fixture(t);
  const host = await open();
  t.after(() => host.close());
  const { call, goal, engine, dashboard, drain } = host;
  const input = { ...await goal(), autoStart: false, homeUpdates: true };
  const { requestId, version } = input;
  await call("goal.submit", input);
  await drain();
  const review = await call("goal.status", { requestId });
  const pref = await engine.execute("launch.preferences", { version, autoStart: true, autoFollow: false });
  assert.equal((await call("goal.context", { project: "alpha" })).autoFollow, false);
  const forced = { ...await goal(), homeUpdates: true };
  await call("goal.submit", forced);
  await drain();
  assert.equal((await call("goal.status", { requestId: forced.requestId })).phase, "failed");
  await engine.execute("launch.preferences", { ...pref, autoFollow: true });
  await call("goal.start", { requestId, ticket: review.ticket, steps: [[step]], homeUpdates: true });
  await drain();
  assert.equal((await call("goal.status", { requestId })).phase, "failed");
  assert.equal(calls.length, 1);
  assert.equal((await dashboard.snapshot()).flows.length, 0);
});

test("Concurrent reviewed goals keep both receipts when the workspace launches one graph at a time", async t => {
  const { open, calls } = await fixture(t);
  let host = await open();
  t.after(() => host.close());
  const requests = await Promise.all(["Review statements", "Export statements"].map(async text => {
    const input = { ...await host.goal(text), autoStart: false };
    await host.call("goal.submit", input);
    return { requestId: input.requestId };
  }));
  await host.drain();
  const starts = await Promise.all(requests.map(async request => {
    const review = await host.call("goal.status", request);
    assert.equal(review.phase, "review");
    return { ...request, ticket: review.ticket, steps: [review.tasks[0].steps] };
  }));
  await Promise.all(starts.map(start => host.call("goal.start", start)));
  await host.drain();
  const results = () => Promise.all(requests.map(request => host.call("goal.status", request)));
  const expected = requests.map(({ requestId }) => ({ phase: "complete", results: [
    { project: "alpha", workflowId: "wk-b" + requestId + "-0", started: true, existing: false },
  ] }));
  assert.deepEqual(await results(), expected);
  assert.equal(calls.length, 2);
  await host.close();
  host = await open();
  assert.deepEqual(await results(), expected);
});

test("An interrupted review receipt neither reports a failed start nor sends the launch twice", async t => {
  const { open, calls } = await fixture(t);
  const host = await open();
  t.after(() => host.close());
  const { call, rpc, goal, drain, engine, dashboard } = host;
  const save = engine.recordReviewed;
  for (const persisted of [false, true]) {
    engine.recordReviewed = (...args) => {
      if (persisted) save(...args);
      throw Error("Interrupted while saving launch receipt");
    };
    const input = { ...await goal(), autoStart: false };
    const { requestId } = input;
    await call("goal.submit", input);
    await drain();
    const { ticket } = await call("goal.status", { requestId });
    const start = { requestId, ticket, steps: [[step]] };
    await call("goal.start", start);
    await drain();
    const receipt = await call("goal.status", { requestId });
    assert.equal(receipt.phase, persisted ? "complete" : "unknown");
    assert.equal((await rpc("goal.start", start)).ok, false);
    assert.deepEqual(await call("goal.status", { requestId }), receipt);
  }
  assert.equal(calls.length, 2);
  assert.equal((await dashboard.snapshot()).flows.length, 2);
});

test("Roam waits for a direct workspace launch and checks consent before starting the next goal", async t => {
  const { open, calls } = await fixture(t);
  const host = await open();
  t.after(() => host.close());
  const { call, goal, engine, drain, dashboard } = host;
  const reviewed = { ...await goal("Review statements"), autoStart: false, homeUpdates: true };
  const { requestId, version } = reviewed;
  await call("goal.submit", reviewed);
  await drain();
  const { ticket } = await call("goal.status", { requestId });

  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const proto = ManagedWorktreeProvisioner.prototype;
  const ensure = proto.ensure;
  t.mock.method(proto, "ensure", async function (...args) {
    entered.resolve();
    await release.promise;
    return ensure.apply(this, args);
  });
  const last = await goal("Validate statements");
  const task = { project: "alpha", goal: "Export statements", steps: [step] };
  const first = engine.execute("launch", { batch: "earlier", tasks: [task] });
  try {
    await Promise.race([entered.promise, first.then(() => assert.fail("No worktree preparation"))]);
    await assert.rejects(engine.execute("launch", { batch: "busy", tasks: [task] }), /in progress/);
    await call("goal.start", { requestId, ticket, steps: [[step]], homeUpdates: true });
    assert.deepEqual(await call("goal.status", { requestId }), { phase: "starting" });
    const off = await engine.execute("launch.preferences", { version, autoStart: true, autoFollow: false });
    const on = await engine.execute("launch.preferences", { ...off, autoFollow: true });
    assert.deepEqual(await call("goal.status", { requestId }), { phase: "starting" });
    await call("goal.submit", { ...last, version: on.version });
  } finally {
    release.resolve();
    await first;
  }
  await drain();
  assert.deepEqual(await call("goal.status", { requestId }), { phase: "failed" });
  assert.equal((await first).results[0].started, true);
  const receipt = await call("goal.status", { requestId: last.requestId });
  assert.equal(receipt.results[0].started, true);
  assert.equal(calls.length, 2);
  assert.equal((await dashboard.snapshot()).flows.length, 2);
});

test("Manual Home consent survives in Roam, edits use a single ticket and never bypass Git approval", async t => {
  const { open, calls } = await fixture(t);
  let host = await open();
  t.after(() => host.close());
  const { engine, goal, call, drain, dashboard, rpc } = host;
  const old = await goal();
  await engine.execute("launch.preferences", { version: old.version, autoStart: false, autoFollow: false });
  await call("goal.submit",old);
  await drain();
  assert.equal((await call("goal.status",{requestId:old.requestId})).phase,"failed");
  const input=await goal();
  const {requestId}=input;
  assert.equal(input.autoStart,false);
  await call("goal.submit",input);
  await drain();
  const review=await call("goal.status",{requestId});
  assert.equal(review.phase,"review");
  assert.equal(calls.length,1);
  assert.equal(calls[0].input.intent,"new-goal");
  assert.equal((await dashboard.snapshot()).flows.length,0);
  const revised={requestId,ticket:review.ticket,steps:[[{...step,title:"Changed by owner"}]]};
  assert.equal((await rpc("goal.start",{...revised,ticket:"other"})).ok,false);
  assert.deepEqual(await call("goal.start",revised),{phase:"starting"});
  assert.equal((await rpc("goal.start",revised)).ok,false);
  await drain();
  assert.equal((await call("goal.status",{requestId})).results[0].started,true);
  const [flow]=(await dashboard.snapshot()).flows;
  assert.equal(flow.steps[0].title,"Changed by owner");
  assert.equal(flow.steps[0].attempts,0);
  const expected = await call("goal.status",{requestId});
  await host.close();
  host = await open();
  assert.deepEqual(await host.call("goal.status",{requestId}), expected);
  assert.equal((await host.rpc("goal.start",revised)).ok,false);
});

test("An answer, a misrouted plan or changed memory cannot announce a launch",async t=>{
 const {open,calls}=await fixture(t,{target:"bravo"});
 const host=await open();
 t.after(()=>host.close());
 const {goal,call,drain}=host;
 for(const text of ["question","wrong target","changed notes"]){
   const input=await goal(text);
   if(text==="changed notes"){
     const project="alpha";
     const {revision}=await call("knowledge.list",{project});
     await call("knowledge.save",{project,revision,text:"Keep invoice reports local",pinned:true});
   }
   await call("goal.submit",input);
   await drain();
   const result=await call("goal.status",{requestId:input.requestId});
   if(text==="question") {
     assert.deepEqual(result,{phase:"answer",message:"Please clarify"});
     assert.equal((await host.dashboard.snapshot()).flows.length,0);
   } else assert.equal(result.phase,"failed");
 }
 assert.equal(calls.length,2);
 assert.equal((await host.dashboard.snapshot()).flows.length,0);
});

if (process.env.MM_LEAN_ROOT) test("Roam notifications match all 112 Lean launch receipt cases",()=>{
  const cases=JSON.parse(execFileSync(join(process.env.MM_LEAN_ROOT,"bin/lean"),
    ["-DwarningAsError=true","--run","LaunchReceipts.lean"],{cwd:new URL("../formal/",import.meta.url),encoding:"utf8"}));
  const tasks=[{project:"alpha"},{project:"bravo"}];
  for(const {results,settled} of cases){
    const reply=launchProgress("test",{batch:"btest",launch:{results:results.map(row=>({
      ...row,workflowId:row.workflowId.replace("wk-B-","wk-btest-"),
    }))}},tasks);
    assert.equal(reply.phase==="complete",settled);
    if(settled)assert.deepEqual(reply.results.map(r=>r.started),results.map(r=>r.started));
  }
  assert.equal(cases.length,112);
});

test("a single project never captures global chat and creating a destination is not a launch", async t => {
  const { open, calls } = await fixture(t, { single: true, allowNew: true });
  const host = await open();
  t.after(() => host.close());
  assert.equal(host.engine.projectAt(""), null);
  const input = { ...await host.goal(), project: "", memoryDigest: undefined };
  assert.equal((await host.rpc("goal.submit", input)).ok, false);
  for (const project of ["alpha", "../escape", ""]) {
    assert.equal((await host.rpc("goal.create", {project})).ok, false);
  }
  assert.deepEqual(await host.call("goal.create", {project:"sample"}), {project:"sample"});
  assert.equal((await host.rpc("goal.create", {project:"sample"})).ok, false);
  assert.equal(host.engine.projectAt(""), null);
  assert.equal(calls.length, 0);
});

test("Coding YOLO only grants local operations to this exact DAG and cannot change a sibling or the next order",async t=>{
  const {open,calls}=await fixture(t);
  const h=await open();
  t.after(()=>h.close());
  const before=h.engine.localModes();
  let firstId;
  for(const codingMode of ["yolo","default"]){
    const input={...await h.goal("Check the invoice parser"),codingMode};
    delete input.memoryDigest;
    await h.call("goal.submit",input);
    await h.drain();
    const status=await h.call("goal.status",{requestId:input.requestId});
    assert.equal(status.phase,"complete",JSON.stringify(status));
    assert.equal(status.results[0].started,true);
    assert.equal(status.results[0].project,"alpha");
    const host=h.engine.activityHost("alpha");
    const graph=await host.request("get",status.results[0].workflowId);
    const decision=codingMode==="yolo"?"allow":"ask";
    assert.deepEqual(graph.definition.permissions,{default:"deny",actions:{"git.commit":decision,"git.integrate":decision}});
    assert.deepEqual(h.engine.localModes(),before);
    assert.equal((await h.rpc("goal.submit",{...input,codingMode:"review"})).ok,false);
    if(codingMode==="yolo"){
      // drain() only joins the launch. The unavailable faux worker then pauses
      // its DAG. That generation change must fence Git in *other* DAGs too.
      // Wait for the actual pause before testing a separate default launch.
      firstId=status.results[0].workflowId;
      const deadline=performance.now()+30_000;
      for(;;){
        const prior=await host.request("auto.status",{workflowId:firstId});
        if(!prior.enabled&&!prior.settling)break;
        assert.ok(performance.now()<deadline,"The first synthetic workflow did not pause");
        await new Promise(resolve=>setTimeout(resolve,25));
      }
    }else{
      assert.notEqual(status.results[0].workflowId,firstId);
      const prior=await host.request("get",firstId);
      assert.deepEqual(prior.definition.permissions,{default:"deny",actions:{"git.commit":"allow","git.integrate":"allow"}});
    }
  }
  assert.equal(calls.length,2);
});

for (const mode of ["default", "review"]) test(`a saved YOLO switch governs new Coding orders after restart (${mode})`, async t => {
  const { open, calls } = await fixture(t);
  const first = await open();
  try {
    const off = first.engine.localModes().find(m => m.project === "alpha");
    assert.equal(off.enabled, false);
    const saved = await first.call("goal.yolo", { ...off, enabled: true });
    assert.equal(saved.enabled, true);
    assert.equal((await first.rpc("goal.yolo", off)).ok, false);
  } finally { await first.close(); }
  const h = await open();
  t.after(() => h.close());
  const input = { ...await h.goal(), codingMode: mode };
  delete input.memoryDigest;
  await h.call("goal.submit", input);
  await h.drain();
  const status = await h.call("goal.status", {requestId: input.requestId});
  assert.equal(status.phase, "complete");
  const host = h.engine.activityHost("alpha");
  const graph = await host.request("get", status.results[0].workflowId);
  const action = mode === "default" ? "allow" : "ask";
  assert.deepEqual(graph.definition.permissions, {default:"deny", actions:{"git.commit":action,"git.integrate":action}});
  assert.deepEqual(h.engine.localModes().filter(m => m.enabled).map(m => m.project), ["alpha"]);
  assert.equal(calls.length, 1);
});

test("only an exact owner project edit updates future launches, not the saved DAG", async t => {
  const {open}=await fixture(t);
  const h=await open();
  try {
    const before=await h.call("attempts.get",{project:"alpha"});
    assert.equal(before.inherited,3);
    const stale=await h.goal();
    const reviewInput={...await h.goal("Review before changing limits"),autoStart:false};
    await h.call("goal.submit",reviewInput);
    await h.drain();
    const review=await h.call("goal.status",{requestId:reviewInput.requestId});
    assert.equal(review.phase,"review");
    const set={project:"alpha",version:before.version,limit:2};
    for(const input of [{...set,limit:0},{...set,limit:11},{...set,limit:"2"},{...set,workflowId:"live"},
      {...set,project:"bravo"},{...set,project:""},{...set,project:"absent"},{...set,start:true}])
      assert.equal((await h.rpc("attempts.set",input)).ok,false);
    assert.equal((await h.rpc("attempts.get",{project:"alpha",extra:0})).ok,false);
    assert.equal((await h.rpc("attempts.set",set,"old")).ok,false);
    assert.equal((await h.call("attempts.set",set)).limit,2);
    assert.equal((await h.rpc("attempts.set",set)).ok,false);
    assert.notEqual((await h.goal()).routing,stale.routing);
    await h.call("goal.start",{requestId:reviewInput.requestId,ticket:review.ticket,steps:[[step]]});
    await h.drain();
    assert.equal((await h.call("goal.status",{requestId:reviewInput.requestId})).phase,"failed");
    assert.equal((await h.engine.execute("pi.models",{project:"alpha"})).attempts,2);
    const mode=h.engine.localModes().find(m=>m.project==="alpha");
    await h.call("goal.yolo",{...mode,enabled:true});
    assert.equal((await h.engine.execute("overview")).profiles.alpha.maxAttempts,2);
    await h.call("goal.yolo",{...h.engine.localModes().find(m=>m.project==="alpha"),enabled:false});
    assert.equal((await h.engine.execute("overview")).profiles.bravo.maxAttempts,3);
    await assert.rejects(h.engine.execute("attempts.set",set));
    await h.call("goal.submit",stale);
    await h.drain();
    assert.equal((await h.call("goal.status",{requestId:stale.requestId})).phase,"failed");
  } finally {await h.close();}
  const next=await open();
  t.after(()=>next.close());
  const saved=await next.call("attempts.get",{project:"alpha"});
  assert.equal(saved.limit,2);
  const goal=await next.goal();
  await next.call("goal.submit",goal);
  await next.drain();
  const status=await next.call("goal.status",{requestId:goal.requestId});
  assert.equal(status.phase,"complete");
  const host=next.engine.activityHost("alpha"), workflowId=status.results[0].workflowId;
  const policy=async()=> (await host.request("auto.status",{workflowId})).config.maxAttempts;
  assert.equal(await policy(),2);
  await next.call("attempts.set",{project:"alpha",version:saved.version,limit:null});
  assert.equal((await next.engine.execute("overview")).profiles.alpha.maxAttempts,3);
  assert.equal(await policy(),2);
});

// This is the owner's private socket operation, not a browser command. An
// order may leave no visible workflow at all. Never retry it to find out.
test("Coding launch diagnostics identify a rejected plan before the first DAG, even after restart", async t => {
  const { open, calls } = await fixture(t, { target: "bravo" });
  let host = await open();
  t.after(() => host.close());
  const input = { ...await host.goal("PRIVATE source and plan"), chat: true, codingMode: "default" };
  delete input.memoryDigest;
  const {requestId} = input;
  const read = () => host.call("goal.diagnostics", {requestId});
  assert.deepEqual((await read()).items, []);
  assert.equal((await host.rpc("goal.diagnostics", {requestId, retry:true})).ok, false);
  assert.equal((await host.rpc("goal.diagnostics", {requestId:"malformed"})).ok,false);
  await host.call("goal.submit", input);
  await host.drain();
  const result = await read();
  const [item] = result.items;
  assert.equal(item.requestId, requestId);
  assert.equal(item.claimed,true);
  assert.equal(item.batch,false);
  assert.equal(item.phase,"failed");
  assert.equal(item.stage,"destination");
  assert.equal(item.launch,"not_recorded");
  assert.ok(item.timeline.includes("planner"));
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE|bravo|source|token|Review examples/);
  assert.deepEqual((await host.call("goal.diagnostics", {})).items, [item]);
  assert.deepEqual(await host.call("goal.status", {requestId}), {phase:"failed"});
  await host.close(); host=await open();
  assert.deepEqual(await read(),result);
  assert.deepEqual(await host.call("goal.status", {requestId}), {phase:"unknown"});
  assert.equal(calls.length,1);
});

test("Coding launch diagnostics distinguish no plan and confirmed start without exposing any planner text", async t => {
  const {open, calls} = await fixture(t);
  const h=await open(); t.after(()=>h.close());
  for(const name of ["question", "secret-goal"]) {
    const input = {...await h.goal(name), codingMode:"default",chat:true};
    delete input.memoryDigest;
    const {requestId}=input;
    await h.call("goal.submit",input); await h.drain();
    const [r]=(await h.call("goal.diagnostics",{requestId})).items;
    assert.equal(r.claimed,true);
    assert.equal(r.launch,name==="question"?"no_work":"started");
    assert.equal(r.batch,name!=="question");
    if (r.batch) assert.deepEqual(r.timeline.slice(-5), ["create", "registered", "configure", "start", "start_ack"]);
    assert.doesNotMatch(JSON.stringify(r),/clarify|secret-goal|Review examples/);
  }
  assert.equal(calls.length,2);
});

test("Coding launch diagnostics observe a blocked Planner without waiting, then preserve failure across restart", async t => {
  const gate = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const {open, calls} = await fixture(t, {respond() { entered.resolve(); return gate.promise; }});
  let h = await open();
  t.after(async () => { gate.resolve(); await h.close(); });
  const input = {...await h.goal(), chat:true, codingMode:"default"};
  delete input.memoryDigest;
  const {requestId} = input;
  const read = async () => (await h.call("goal.diagnostics", {requestId})).items[0];
  await h.call("goal.submit", input);
  await entered.promise;
  const before = await read();
  assert.equal(before.phase, "planning");
  assert.equal(before.stage, "planner");
  assert.equal(before.batch, false);
  assert.deepEqual(await read(), before);
  assert.equal((await h.rpc("goal.submit", {...input,text:"other"})).ok,false);
  gate.reject(Error("PRIVATE provider failure"));
  await h.drain();
  const failed = await read();
  assert.equal(failed.phase, "failed");
  assert.equal(failed.failedAt, "planner");
  assert.doesNotMatch(JSON.stringify(failed),/PRIVATE/);
  await h.close(); h = await open();
  assert.deepEqual(await read(), failed);
  assert.equal(calls.length, 1);
});

test("Coding launch diagnostics separate admission, registration, and an uncertain start on one failed destination", async t => {
  const {open, calls} = await fixture(t, {respond:() => ({message:"ready",tasks:[1,2].map(i =>
    ({project:"alpha",goal:`Goal ${i}`,steps:[step]}))})});
  let h = await open(); t.after(() => h.close());
  const input = {...await h.goal(), chat:true, codingMode:"default"};
  delete input.memoryDigest;
  const {requestId} = input;
  const read = async () => (await h.call("goal.diagnostics", {requestId})).items[0];
  const host = h.engine.activityHost("alpha");
  const request = host.request.bind(host);
  let started = 0;
  host.request = async (op, args) => {
    const result = await request(op,args);
    if (op === "auto.start" && ++started === 2) throw Error("PRIVATE missing reply");
    return result;
  };
  await h.call("goal.submit", input); await h.drain();
  const partial = await read();
  assert.equal(partial.batch,true);
  assert.equal(partial.launch,"partial");
  assert.equal(partial.failedAt,"start");
  assert.equal(partial.timeline.filter(k=>k==="registered").length,2);
  assert.equal(partial.timeline.filter(k=>k==="start_ack").length,1);
  assert.doesNotMatch(JSON.stringify(partial),/PRIVATE/);
  await h.close(); h = await open();
  assert.deepEqual(await read(),partial);
  assert.equal(started,2);
  assert.equal(calls.length,1);
});

test("Coding launch diagnostics distinguish policy rejection before claim from no record", async t => {
  const {open,calls}=await fixture(t);
  const h=await open(); t.after(()=>h.close());
  const input={...await h.goal(),codingMode:"default",version:randomUUID()};
  delete input.memoryDigest;
  await h.call("goal.submit",input); await h.drain();
  const [r]=(await h.call("goal.diagnostics",{requestId:input.requestId})).items;
  assert.equal(r.claimed,false);
  assert.equal(r.stage,"admission");
  assert.equal(r.phase,"failed");
  assert.equal(calls.length,0);
});

test("Fresh claims outrank stale volatile admissions, and expired admission jobs are not revived", async t => {
  const {open}=await fixture(t);
  const h=await open(); t.after(()=>h.close());
  const input={...await h.goal("question"),codingMode:"default"};
  delete input.memoryDigest;
  const denied=[];
  for(let i=0;i<5;i++) {
    const requestId=randomUUID();
    denied.push(requestId);
    await h.call("goal.submit", {...input,requestId,version:randomUUID()}); await h.drain();
  }
  await h.call("goal.submit", input); await h.drain();
  const list=async()=> (await h.call("goal.diagnostics",{})).items.map(x=>x.requestId);
  assert.deepEqual(await list(),[input.requestId,...denied.reverse()]);
  const now=Date.now;
  try {
    Date.now=()=>now()+31*60_000;
    assert.deepEqual(await list(),[input.requestId]);
  } finally {Date.now=now;}
  assert.equal((await list()).length,6); // no cache cleanup during inspection
});

test("An unsuccessful claim write is observable without treating the request as claimed",async t=>{
  const {DatabaseSync}=await import("node:sqlite");
  const {open,calls,state}=await fixture(t);
  const h=await open(); t.after(()=>h.close());
  const input={...await h.goal(),codingMode:"default"};
  delete input.memoryDigest;
  const db=new DatabaseSync(join(state,"batches.sqlite"));
  db.exec(`CREATE TRIGGER refuse_claim BEFORE INSERT ON home_requests
    BEGIN SELECT RAISE(ABORT,'PRIVATE'); END;`); db.close();
  await h.call("goal.submit",input); await h.drain();
  const {items:[item]}=await h.call("goal.diagnostics", {requestId:input.requestId});
  assert.equal(item.claimed,false);
  assert.equal(item.phase,"failed");
  assert.equal(item.stage,"admission");
  assert.equal(calls.length,0);
});

test("Stale and replayed failures cannot rewrite an interrupted order",async t=>{
  const {DatabaseSync}=await import("node:sqlite");
  const {open,calls,state}=await fixture(t);
  let h=await open(); t.after(()=>h.close());
  const input={...await h.goal("question"),codingMode:"default"};
  delete input.memoryDigest;
  const {requestId}=input;
  await h.call("goal.submit",input); await h.drain();
  await h.close();
  const db=new DatabaseSync(join(state,"batches.sqlite"));
  db.prepare("UPDATE home_requests SET receipt=NULL WHERE id=?").run(requestId);
  db.prepare("UPDATE coding_diagnostics SET timeline=?,failedAt=? WHERE id=?").run('["claimed"]',"provider",requestId);
  db.close();
  h=await open();
  const read=async()=> (await h.call("goal.diagnostics",{requestId})).items[0];
  const original=await read();
  assert.equal(original.phase,"unknown");
  assert.equal(original.failedAt,undefined);
  // A different submission gets a job-local failure but the old order did not fail.
  await h.call("goal.submit",{...input,text:"conflicting"}); await h.drain();
  assert.equal((await h.call("goal.status",{requestId})).phase,"failed");
  assert.deepEqual(await read(),original);
  assert.equal(calls.length,1);
});

test("A replay after restart cannot announce a truncated launch as complete", async t => {
  const {DatabaseSync}=await import("node:sqlite");
  const {open,calls,state}=await fixture(t,{respond:()=>({message:"ready",tasks:[1,2].map(i=>
    ({project:"alpha",goal:`Goal ${i}`,steps:[step]}))})});
  let h=await open(); t.after(()=>h.close());
  const input={...await h.goal(),chat:true,codingMode:"default"};
  delete input.memoryDigest;
  const {requestId}=input;
  const status=()=>h.call("goal.status",{requestId});
  await h.call("goal.submit",input); await h.drain();
  const result=await status();
  assert.equal(result.results.length,2);
  assert.equal(result.results[0].started,true);
  await h.close();
  const db=new DatabaseSync(join(state,"batches.sqlite"));
  const {receipt}=db.prepare("SELECT receipt FROM home_requests WHERE id=?").get(requestId);
  const broken=JSON.parse(receipt);
  broken.launch.results.pop();
  db.prepare("UPDATE home_requests SET receipt=? WHERE id=?").run(JSON.stringify(broken),requestId);
  db.close();
  h=await open();
  const prior=await status();
  await h.call("goal.submit",input); await h.drain();
  const replayed=await status();
  assert.equal(calls.length,1);
  assert.equal((await h.call("goal.diagnostics",{requestId})).items[0].launch,"unconfirmed");
  assert.deepEqual(replayed,{phase:"unknown"});
  assert.deepEqual(prior,{phase:"unknown"});
});

test("Explicit installed checks need an owner ticket and an unchanged lane, not words or Git mode", async t => {
  const project = "journeys", goal = "Run press-check";
  const {open, calls} = await fixture(t, {project, single:true, verification:true, respond: () => ({
    message:"Ready", tasks:[{project, goal, steps:[{...step, resource:"exclusive-press"}]}],
  })});
  const h = await open(); t.after(() => h.close());
  const resources = () => calls.at(-1).tool.parameters.properties.tasks.items.properties.steps.items.properties.resource.enum;
  for (const mode of ["yolo", "review", undefined]) {
    const owner = mode === "yolo" ? "Run the graph" : goal;
    const input = await h.goal(mode === "yolo" ? owner + "\n\nReferenced work: " + goal : owner);
    if (mode) {
      delete input.memoryDigest;
      Object.assign(input, {chat:true, codingMode:mode, intentUnits:owner.length});
      assert.equal((await h.rpc("goal.submit", {...input, intentUnits:1})).ok, false);
    }
    await h.call("goal.submit", input); await h.drain();
    const key = {requestId:input.requestId};
    assert.equal((await h.call("goal.status", key)).phase, "failed");
    if (mode) {
      const [item] = (await h.call("goal.diagnostics", key)).items;
      assert.deepEqual(item.reason, {code:"profile_unavailable", task:1, step:1});
    }
    assert.deepEqual(resources(), ["portable", "check-totals"]);
    assert.doesNotMatch(calls.at(-1).instructions, /exclusive-press|reserved machine/);
  }
  for (const tamper of [true, false]) {
    const input = {...await h.goal("Exercise the reserved machine"), autoStart:false};
    const {requestId} = input;
    await h.call("goal.submit", input); await h.drain();
    const result = await h.call("goal.status", {requestId});
    assert.equal(result.phase, "review");
    assert.deepEqual(resources(), ["portable", "check-totals", "exclusive-press"]);
    const steps = result.tasks[0].steps;
    assert.match(steps[0].constraints, /^\[mm-lane:exclusive-press-[0-9a-f]{64}\] /);
    await assert.rejects(h.engine.execute("launch", {tasks:result.tasks, batch:"test"}), /original reviewed request/);
    assert.equal((await h.rpc("goal.start", {requestId, ticket:randomUUID(), steps:[steps]})).ok, false);
    assert.equal((await h.dashboard.snapshot()).flows.length, 0);
    if (tamper) steps[0].constraints = "[mm-lane:portable] Keep local";
    const start = {requestId, ticket:result.ticket, steps:[steps]};
    await h.call("goal.start", start); await h.drain();
    assert.equal((await h.call("goal.status", {requestId})).phase, tamper ? "failed" : "complete");
    assert.equal((await h.rpc("goal.start", start)).ok, false);
    assert.equal((await h.dashboard.snapshot()).flows.length, tamper ? 0 : 1);
  }
});

for (const verification of [false, "pending", true]) test("Roam owner plans a new check without adapter registration: " + verification, async t => {
  const project = "alpha";
  const {open, calls} = await fixture(t, {project, single:true, owner:true, verification,
    respond: ({request}) => ({message: "Ready", tasks: [{project, goal:request, steps:[
      {...step, title:"Prepare fixture", resource:"portable"},
      {...step, title:"Measure actual result", resource:"project-exclusive", after:[1]},
    ]}]}),
  });
  const h=await open(); t.after(()=>h.close());
  const input = {...await h.goal("Measure absent-check with an entirely new procedure. Keep production offline."), codingMode:"review"};
  delete input.memoryDigest;
  await h.call("goal.submit", input); await h.drain();
  const result=await h.call("goal.status",{requestId:input.requestId});
  assert.equal(result.phase, "complete", JSON.stringify(result));
  const {instructions,tool}=calls[0];
  assert.deepEqual(tool.parameters.properties.tasks.items.properties.steps.items.properties.resource.enum,
    ["portable","project","project-exclusive"]);
  assert.match(instructions,/Plan missing prerequisites/);
  assert.doesNotMatch(instructions,/check-totals|exclusive-press|absent-check/);
  const {projects}=await h.engine.execute("overview",{activity:{}});
  const graph=projects[0].tasks[0].workflow;
  assert.equal(graph.tasks["step-1"].spec.verification, "portable");
  const measured=graph.tasks["step-2"].spec;
  assert.equal(measured.verification,"project-exclusive-v1");
  assert.deepEqual(measured.dependsOn,[{taskId:"step-1",gate:"qc_passed"}]);
  assert.match(measured.acceptanceCriteria.at(-1),/QC must inspect/);
  assert.equal(graph.definition.permissions.actions["git.commit"], "ask");
});

test("Owner review binds resources and dependencies and cannot be replayed as a generic launch",async t=>{
  const project="ledger";
  const {open}=await fixture(t,{project,single:true,owner:true,respond:()=>({
    message:"Test",tasks:[{project,goal:"Examine statements",steps:[{...step,resource:"project"}]}],
  })});
  const h=await open();t.after(()=>h.close());
  const req={...await h.goal(),autoStart:false};
  await h.call("goal.submit",req);await h.drain();
  const review=await h.call("goal.status",{requestId:req.requestId});
  assert.equal(review.phase,"review");
  const original=review.tasks[0].steps;
  assert.match(original[0].constraints,/^\[mm-lane:project-v1\]/);
  await assert.rejects(h.engine.execute("launch",{tasks:review.tasks,batch:"unreviewed"}));
  const changed=original.map(s=>({...s,constraints:s.constraints.replace("project-v1","portable")}));
  await h.call("goal.start",{requestId:req.requestId,ticket:review.ticket,steps:[changed]});
  await h.drain();
  assert.equal((await h.call("goal.status",{requestId:req.requestId})).phase,"failed");
  assert.equal((await h.dashboard.snapshot()).flows.length,0);
});

test("Owner starts the intact preview, but cannot remove a machine check's predecessor",async t=>{
  const project="ledger";
  const {open}=await fixture(t,{project,single:true,owner:true,respond:()=>({
    message:"Ready",tasks:[{project,goal:"Verify statements",steps:[
      {...step,resource:"portable"},{...step,title:"Measure statements",resource:"project",after:[1]},
    ]}],
  })});
  const h=await open();t.after(()=>h.close());
  for (const tamper of [true,false]) {
    const req={...await h.goal(),autoStart:false};
    const status=()=>h.call("goal.status",{requestId:req.requestId});
    await h.call("goal.submit",req);await h.drain();
    const review=await status();
    assert.equal(review.phase,"review");
    const steps=review.tasks[0].steps;
    if (tamper) steps[1].after=[];
    await h.call("goal.start",{requestId:req.requestId,ticket:review.ticket,steps:[steps]});
    await h.drain();
    const final=await status();
    assert.equal(final.phase,tamper?"failed":"complete",JSON.stringify(final));
    assert.equal((await h.dashboard.snapshot()).flows.length,tamper?0:1);
  }
});

test("An old or missing automatic route cannot inherit an installed worker or replay a claim", async t => {
  const project = "inventory";
  const {open, calls} = await fixture(t, {project, single:true, verification:true, respond: () => ({
    message:"Ready", tasks:[{project, goal:"Verify totals", steps:[{...step, resource:"check-totals"}]}],
  })});
  let h = await open({beforeEnrollment:true});
  const old = await h.goal("Check the totals");
  await h.close();
  h = await open(); t.after(() => h.close());
  const current = await h.goal(old.text);
  assert.notEqual(current.routing, old.routing);
  await h.call("goal.submit", old); await h.drain();
  assert.equal((await h.call("goal.status", {requestId:old.requestId})).phase, "failed");
  const unversioned = {
    requestId:randomUUID(), current:project, restrictProject:true, intent:"new-goal", autoStart:true, text:old.text,
  };
  await assert.rejects(h.engine.execute("plan", unversioned), /verification settings/);
  await h.close(); h = await open();
  await assert.rejects(h.engine.execute("plan", {...unversioned, routing:current.routing}), /already used/);
  assert.equal(calls.length, 0);
  assert.equal((await h.dashboard.snapshot()).flows.length, 0);
});

test("Pending policies accept ordinary prose without offering any installed resource", async t => {
  const project = "inventory";
  let resource;
  const {open, calls} = await fixture(t, {project, single:true, verification:"pending", respond: () => ({
    message:"Ready", tasks:[{project, goal:"Document absent-check and check-sums", steps:[{...step, resource}]}],
  })});
  const h = await open(); t.after(() => h.close());
  for (resource of ["check-totals", "exclusive-press", "portable"]) {
    const input = await h.goal("Document check-totals, press-check and absent-check without changing check-sums.");
    input.autoStart = resource !== "exclusive-press";
    await h.call("goal.submit", input); await h.drain();
    const result = await h.call("goal.status", {requestId:input.requestId});
    assert.equal(result.phase, resource === "portable" ? "complete" : "failed");
    assert.deepEqual(calls.at(-1).tool.parameters.properties.tasks.items.properties.steps.items.properties.resource.enum, ["portable"]);
    assert.doesNotMatch(calls.at(-1).instructions, /check-totals|exclusive-press|absent-check/);
  }
  assert.equal((await h.dashboard.snapshot()).flows.length, 1);
});

test("Two arbitrary project names can use the same external plan with private, independent pins", async t=>{
  const lanes=[];
  for(const project of ["orders","receipts"]){
    const {open,calls}=await fixture(t,{project,single:true,verification:true,respond:()=>({
      message:"Ready",tasks:[{project,goal:"Implement check-sums",steps:[{...step,resource:"check-totals"}]}],
    })});
    const h=await open();
    try{
      const input=await h.goal('Implement check-sums without changing the "No Windows found" warning.');
      await h.call("goal.submit",input);await h.drain();
      const result=await h.call("goal.status",{requestId:input.requestId});
      assert.equal(result.phase,"complete",JSON.stringify(result));
      const {projects}=await h.engine.execute("overview",{activity:{}});
      const spec=projects[0].tasks[0].workflow.tasks["step-1"].spec;
      assert.match(spec.verification,/^check-totals-[0-9a-f]{64}$/);
      assert.ok(spec.acceptanceCriteria.at(-1).includes(spec.verification));
      assert.doesNotMatch(JSON.stringify(calls),/policy\.json|driver\.mjs|trust-local-windows-project-code/);
      lanes.push(spec.verification);
    }finally{await h.close()}
  }
  assert.notEqual(lanes[0],lanes[1]);
});

test("Changing only enrollment changes available resources, not an identifier or request term", async t=>{
  const project="statements";
  const {open,calls}=await fixture(t,{project,single:true});
  const h=await open();t.after(()=>h.close());
  const input=await h.goal("Document check-sums and press-check");
  await h.call("goal.submit",input);await h.drain();
  assert.equal((await h.call("goal.status",{requestId:input.requestId})).phase,"complete");
  assert.equal(calls[0].tool.parameters.properties.tasks.items.properties.steps.items.properties.resource,undefined);
});

test("Scoped statements plans require a typed resource before any graph; portable admission survives restart",async t=>{
  const project="statements";
  const {open,calls}=await fixture(t,{project,single:true,verification:true,respond:input=>({message:"Plan",tasks:[{project,goal:"Fixture",steps:[{...step,resource:input.request}]}]})});
  let h=await open();t.after(()=>h.close());
  for(const resource of ["unset","unregistered","cmd","check-unknown","exclusive-press","portable"]){
    const input=await h.goal(resource);await h.call("goal.submit",input);await h.drain();
    const result=await h.call("goal.status",{requestId:input.requestId});
    assert.equal(result.phase,resource==="portable"?"complete":"failed");
    const fields=calls.at(-1).tool.parameters.properties.tasks.items.properties.steps.items;
    assert.ok(fields.required.includes("resource"));
    assert.deepEqual(fields.properties.resource.enum,["portable","check-totals"]);
    assert.match(calls.at(-1).instructions,/Check the total amounts/);
    assert.equal((await h.dashboard.snapshot()).flows.length,resource==="portable"?1:0);
  }
  await h.close();h=await open();
  const {projects}=await h.engine.execute("overview",{activity:{}});
  assert.equal(projects[0].tasks[0].workflow.tasks["step-1"].spec.verification,"portable");
});

test("An enrolled project can document verification vocabulary without selecting a worker", async t => {
  const project = "statements";
  const {open, calls} = await fixture(t, {project, single:true, verification:true, respond: () => ({
    message:"Ready", tasks:[{project, goal:"Document the check-sums warning without changing its behavior", steps:[{
      ...step, title:"Describe absent-check", resource:"portable",
      requirements:"Quote the old press-check error", criteria:["Keep the check-sums label", "Explain absent-check"],
    }]}],
  })});
  const h = await open(); t.after(() => h.close());
  const text = 'Preserve the example "Run check-sums but do not run press-check."';
  const input = {...await h.goal(text + "\n\nReferenced work: absent-check"), chat:true, codingMode:"default", intentUnits:text.length};
  delete input.memoryDigest;
  await h.call("goal.submit", input); await h.drain();
  assert.equal((await h.call("goal.status", {requestId:input.requestId})).phase, "complete");
  assert.equal(calls[0].input.request, input.text);
  assert.match(calls[0].instructions, /Preserve the owner's limits, prohibitions/);
  const {projects} = await h.engine.execute("overview", {activity:{}});
  assert.equal(projects[0].tasks[0].workflow.tasks["step-1"].spec.verification, "portable");
});

test("Coding reports only trusted, bounded validation facts, stable across restart and conflicting replay", async t => {
  const project = "statements";
  const valid = { ...step, resource: "portable" };
  const cases = [
    [{ resource: "unknown" }, "invalid_resource"],
    [{ resource: "PRIVATE resource" }, "invalid_resource"],
    [{ resource: undefined }, "invalid_resource"],
    [{ verification: "forged" }, "reserved_criteria"],
    [{ after: [2] }, "invalid_dependencies"],
    [{ criteria: ["A", "a"] }, "invalid_criteria"],
    [{ constraints: "x".repeat(350) }, "invalid_constraints"],
    [{ requirements: "" }, "invalid_requirements"],
    [{ criteria: ["Valid","PRIVATE".repeat(60)] }, "invalid_criterion"],
    [{ resource: "exclusive-press" }, "profile_unavailable"],
  ];
  const {open, calls, state} = await fixture(t, {project, single: true, verification:true, respond: input => ({
    message: "PRIVATE", tasks: [{project, goal: "PRIVATE goal",
      steps: [valid, { ...valid, ...cases[Number(input.request.slice(-1))][0] }]}],
  })});
  let h = await open();
  t.after(() => h.close());
  const read = async requestId => (await h.call("goal.diagnostics", { requestId })).items[0];
  const orders = [];
  for (const [i, [, code]] of cases.entries()) {
    const input = { ...await h.goal("PRIVATE intent " + i), codingMode: "yolo", chat: true };
    delete input.memoryDigest;
    await h.call("goal.submit", input);
    await h.drain();
    const item = await read(input.requestId);
    assert.deepEqual(item.reason, {code, task: 1, step: 2});
    assert.equal(item.failedAt, "steps");
    assert.equal(item.batch, false);
    assert.doesNotMatch(JSON.stringify(item), /PRIVATE|Prepare statements/);
    orders.push({input, item});
  }
  assert.equal((await h.dashboard.snapshot()).flows.length, 0);
  await h.close();
  h = await open();
  for (const {input, item} of orders) {
    assert.deepEqual(await read(input.requestId), item);
    await h.call("goal.submit", {...input, text:"PRIVATE conflict"});
    await h.drain();
    assert.deepEqual(await read(input.requestId), item);
  }
  assert.equal(calls.length, cases.length);
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(state, "batches.sqlite"));
  try {
    const id = orders[0].input.requestId;
    for (const [code, index] of [["PRIVATE injected",2], ["invalid_goal",999], ["model_limit",null]]) {
      db.prepare("UPDATE coding_rejections SET code=?, step=? WHERE id=?").run(code,index,id);
      assert.equal((await read(id)).reason, undefined);
    }
  } finally { db.close(); }
});

test("an editor rejection includes safe field guidance without exposing a Coding history or an exception", async t => {
  const {open} = await fixture(t, {respond: () => ({
    message: "Ready", tasks: [{project:"alpha",goal:"PRIVATE",steps:[{...step,after:[0]}]}],
  })});
  const h = await open();
  t.after(() => h.close());
  const input = await h.goal();
  await h.call("goal.submit",input);
  await h.drain();
  const key = {requestId:input.requestId};
  assert.deepEqual(await h.call("goal.status", key), {phase:"failed", reason:{code:"invalid_dependencies",task:1,step:1}});
  // A Home claim already exists for editor submissions. It has no Coding timeline.
  const [claim] = (await h.call("goal.diagnostics",key)).items;
  assert.equal(claim.claimed,true);
  assert.deepEqual(claim.timeline,[]);
  assert.equal(claim.reason,undefined);
});

test("Request-wide checks do not manufacture a step number or expose a different project's plan", async t => {
  const project = "statements", valid = { ...step, resource: "portable" };
  const plan = { project, goal:"PRIVATE", steps:[valid] };
  const cases = [
    ["unknown", {...plan,project:"PRIVATE"}, "wrong_destination"],
    ["empty", {...plan,goal:" "}, "invalid_goal"],
    ["large", {...plan,steps:Array(9).fill(valid)}, "invalid_step_count"],
  ];
  const { open } = await fixture(t, {project, single:true, verification:true, respond:({request})=>({
    message:"Ready",tasks:[cases.find(([text])=>text===request)[1]],
  })});
  const h = await open();
  t.after(()=>h.close());
  for(const [text,,code] of cases){
    const input={...await h.goal(text),codingMode:"default",chat:true};
    delete input.memoryDigest;
    await h.call("goal.submit",input);
    await h.drain();
    const key={requestId:input.requestId};
    assert.deepEqual(await h.call("goal.status",key),{phase:"failed"});
    const [row]=(await h.call("goal.diagnostics",key)).items;
    assert.deepEqual(row.reason,{code,task:1});
    assert.equal(row.batch,false);
    assert.doesNotMatch(JSON.stringify(row),/PRIVATE/);
  }
});
