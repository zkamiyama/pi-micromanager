import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { workspace } from "../studio/workspace.mjs";
import { roamDashboard } from "../studio/roam.mjs";
import { launchProgress } from "../studio/roam-goals.mjs";

const step = {
  title: "Prepare statements", requirements: "Review examples", constraints: "Keep local",
  nonGoals: "No export", criteria: ["Reports totals", "Keeps original invoices"], after: [],
};

async function fixture(t, target = "alpha") {
  const dir = mkdtempSync(join(tmpdir(), "roam-goals-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const projects = {};
  for (const p of ["alpha", "bravo"]) {
    const path = projects[p] = join(dir, p);
    execFileSync("git", ["init", "-q", "-b", "main", path]);
    execFileSync("git", ["-C", path, "-c", "user.name=Demo", "-c", "user.email=user@example.org",
      "commit", "--allow-empty", "-qm", "initial"]);
  }
  const state = join(dir, "state");
  const calls = [];
  const open = async () => {
    const engine = await workspace({ state, projects, models: [{ provider: "faux", model: "faux-1" }],
      semanticMemory: false }, () => {}, async (_cfg, input) => {
      calls.push(input);
      if (input.request === "question") return { message: "Please clarify", tasks: [] };
      return { message: "Ready", tasks: [{ project: target, goal: input.request, steps: [step] }] };
    });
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
      const project = "alpha";
      const { autoStart, routing, version } = await call("goal.context", { project });
      const { revision } = await call("knowledge.list", { project });
      const { memoryDigest } = await call("knowledge.preview", { project, text, revision });
      return { project, version, routing, memoryDigest, autoStart, text, requestId: randomUUID() };
    }
    return { goal, dashboard, engine, call, rpc, drain, close: async () => { await drain(); await engine.close(); } };
  };
  return { open, calls };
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
    ["goal.submit", { ...input, query: "private" }],
  ]) assert.equal((await host.rpc(op, payload, instance)).ok, false);
  assert.equal(calls.length, 0);
  const send = () => host.call("goal.submit", input);
  assert.deepEqual(await Promise.all([send(),send()]), [{ phase: "planning" },{ phase: "planning" }]);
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

test("Manual Home consent survives in Roam, edits use a single ticket and never bypass Git approval", async t => {
  const { open } = await fixture(t);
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
 const {open,calls}=await fixture(t,"bravo");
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
   assert.equal((await call("goal.status",{requestId:input.requestId})).phase,text==="question"?"answer":"failed");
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
