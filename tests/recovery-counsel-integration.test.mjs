import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkflowStore } from "../dist/core/store.js";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { AutopilotEngine } from "../dist/automation/engine.js";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { PermissionLedger } from "../dist/automation/permissions.js";
import { RecoverySupervisor } from "../dist/automation/recovery-supervisor.js";
import { digest } from "../dist/automation/quality.js";

const ids = ["project","studio","workflow"];
const model = name => ({provider:"fixture",model:name});
const early = {architectAfter:1,supervisorAfter:2};

// Exercise real workflow, permission and recovery transactions. The advisor
// transport, worker execution and host checks use deterministic fixtures.
function fixture(t,{thresholds=early,permission="allow"}={}) {
  const dir = mkdtempSync(join(tmpdir(),"mm-rework-integration-"));
  let store, agents, ledger, permissions, supervisor, engine;
  const x = {calls:[], jobs:[], pass:false};
  const graph = () => store.get(...ids);
  const status = () => ledger.get(...ids);
  const task = () => graph().tasks.api;
  const tick = () => engine.tick(status());
  const pending = () => permissions.list(...ids).filter(a=>a.state==="pending");
  const history = () => ledger.recovery.history(status());
  function start() {
    store = new WorkflowStore(join(dir,"workflow.sqlite"));
    agents = new AgentRegistry(join(dir,"agents.sqlite"));
    ledger = new AutopilotLedger(join(dir,"ledger.sqlite"));
    permissions = new PermissionLedger(join(dir,"permissions.sqlite"),store,ledger);
    supervisor = new RecoverySupervisor({
      store,agents,ledger,permissions,dataDirectory:dir,signal:new AbortController().signal,
      durable:{liveness:()=>undefined,assertProvedCompleted:b=>assert.equal(b.phase,"sealed")},
      async request(request) {
        request.assertAdmitted();
        x.calls.push(request);
        if (x.respond) return x.respond(request);
        return JSON.stringify({action:"advise",advice:"Try "+request.role+" strategy"});
      },
    });
    engine = new AutopilotEngine(store,agents,ledger,{
      consult:supervisor.consult.bind(supervisor),
      anomaly:supervisor.anomaly.bind(supervisor),
      counselResult:supervisor.result.bind(supervisor),
      authorizeImplementation:(r,_g,id,n)=>permissions.ensureCommit(...ids,id,n,r.config.workspaces[id]).decision,
      async launch(job) {
        x.jobs.push(job);
        const {projectId,orchestraWorkspaceId,workflowId,taskId,runId,workspaceId,seat}=job;
        const reservation = {projectId,orchestraWorkspaceId,workflowId,taskId,runId,workspaceId,seat,requestId:"auto:"+runId};
        agents.reserve(reservation);
        const b=agents.assign(reservation,"durable:"+digest(JSON.stringify([...ids,runId])));
        return agents.update(b,"running",job.model);
      },
      assertCompleted:b=>assert.equal(b.phase,"settled"),
      async verify() {
        return {headSha:String(task().attempts).repeat(40),clean:!x.dirty,
          testsPassed:x.pass,testsCompleted:true,details:"redactedFailure=boundary test"};
      },
    });
  }
  async function close() {
    await engine.stop();
    await supervisor.close();
    permissions.close(); ledger.close(); agents.close(); store.close();
  }
  start();
  t.after(async()=>{await close();rmSync(dir,{recursive:true,force:true});});
  store.create(ids[0],ids[1],{
    id:ids[2],title:"Release",maxQcRounds:6,
    permissions:{actions:{"git.commit":permission}},
    maxParallelByRole:{implementer:1,reviewer:1,planner:1,architect:1},
    tasks:[{id:"api",title:"Implement endpoint",kind:"implementation",role:"implementer",dependsOn:[]}],
  });
  ledger.save(...ids,{
    workspaces:{api:"linked"}, test:{file:"node",args:["--test"]}, maxAttempts:6,
    models:{implementer:model("writer"),qc:model("reviewer"),architect:model("senior"),planner:model("planner")},
    recovery:{supervisor:model("monitor"),...thresholds},
  });
  const resume = () => ledger.setStatus(...ids,true,"Started by operator");
  resume();
  async function settle(verdict,phase="sealed") {
    const {runId,kind}=x.jobs.at(-1);
    const b=agents.getRun(...ids,runId);
    assert.equal(b.phase,"running",status().status);
    assert.equal(kind,verdict?"qc":"implementation");
    if(verdict)ledger.recordReport(b,{runId,kind:"qc",verdict,summary:"Boundary checked",at:Date.now()});
    agents.record(b,{kind:"agent_settled",sequence:1,at:Date.now(),text:"Agent settled"});
    await tick();
    assert.equal(agents.getRun(...ids,runId).phase,phase,status().status);
  }
  return Object.assign(x,{
    task,status,tick,history,pending,resume,settle,
    decide:decision=>store.act(...ids,graph().revision,"owner-"+task().attempts,{type:"resolve_cascade",taskId:"api",decision}),
    pause:()=>ledger.setStatus(...ids,false,"Operator paused"),
    approve:()=>permissions.decide(ids[0],ids[1],pending()[0].id,"approved",ids[2]),
    restart:async()=>{await close();start();},
    outcomes:()=>supervisor.status(status(),graph()).recoveryOutcomes,
    fail:async()=>{await tick();await tick();await settle();},
  });
}

test("Escalations use the configured models and survive a restart between admission and launch",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.now()});
  const x=fixture(t,{thresholds:{}});
  for(let n=1;n<=5;n++) await x.fail();
  await x.tick();
  assert.equal(x.task().attempts,6);
  assert.deepEqual(x.calls.map(c=>[c.role,c.model.model]),[["architect","senior"],["supervisor","monitor"]]);
  assert.notEqual(x.calls[0].incidentId,x.calls[1].incidentId);
  for(const [i,count] of [3,5].entries()){
    const context=JSON.parse(x.calls[i].prompt.split("\n").at(-1));
    assert.equal(context.taskId,"api");
    assert.equal(context.failures.length,count);
    assert.equal(context.failures.at(-1).runId,"impl-api-"+count);
  }
  await x.restart();
  await x.tick();
  assert.match(x.jobs[3].prompt,/Try architect strategy/);
  assert.doesNotMatch(x.jobs[4].prompt,/Try architect strategy/);
  assert.match(x.jobs[5].prompt,/Try supervisor strategy/);
  t.mock.timers.tick(10);
  x.pass=true;
  await x.settle();
  await x.tick();
  assert.doesNotMatch(x.jobs.at(-1).prompt,/Try .* strategy/);
  await x.settle("pass");
  assert.equal(x.task().status,"passed");
  assert.equal(x.calls.length,2);
  const metrics=x.outcomes();
  assert.equal(metrics.events.advise,2);
  assert.equal(metrics.events.qc_ack,1);
  assert.equal(metrics.tasks.verifiedPassed,1);
});

test("Restarting during a commit approval wait reuses the decision without recharging or approving",async t=>{
  const x=fixture(t,{permission:"ask"});
  await x.tick(); x.approve(); await x.fail();
  await x.tick();
  assert.equal(x.pending()[0].runId,"impl-api-2");
  const token=x.pending()[0].id;
  await x.restart();
  await x.tick(); await x.tick();
  assert.equal(x.pending()[0].id,token);
  assert.equal(x.status().enabled,true);
  assert.equal(x.jobs.length,1);
  x.approve();
  await x.tick(); await x.tick();
  assert.equal(x.calls.length,1);
  assert.match(x.jobs.at(-1).prompt,/Try architect strategy/);
});

for(const outcome of ["pause","stale","failed"]){
  test("Explicit resume after "+outcome+" preserves failure history without replaying a rejected recommendation",async t=>{
    const x=fixture(t);
    await x.fail();
    x.respond=()=>{
      if(outcome==="stale")x.pause();
      return JSON.stringify({action:outcome==="stale"?"advise":outcome==="failed"?"approve":"pause",
        advice:"Do not forward this recommendation"});
    };
    await x.tick();
    assert.equal(x.status().enabled,false);
    if(outcome==="stale")assert.equal(x.status().status,"Operator paused");
    assert.deepEqual(x.history().map(e=>e.event),[outcome,"review"]);
    if(outcome!=="pause")assert.doesNotMatch(JSON.stringify(x.history()),/Do not forward/);
    await x.restart(); await x.tick();
    assert.equal(x.task().attempts,1);
    x.resume();
    await x.tick(); await x.tick();
    assert.equal(x.task().attempts,2);
    assert.equal(x.calls.length,1);
    assert.equal(x.jobs.length,2);
    assert.match(x.jobs[1].prompt,/boundary test/);
    assert.match(x.jobs[1].prompt,/Host recovery notice/);
    assert.doesNotMatch(x.jobs[1].prompt,/Do not forward|Recovery advice from architect/);
  });
}

test("A dirty writer triggers a single supervisor pause and never overwrites its work",async t=>{
  const x=fixture(t);
  x.dirty=true;
  x.respond=()=>JSON.stringify({action:"pause",advice:"Review the uncommitted files"});
  await x.tick(); await x.tick();
  // A dirty worktree must remain unsealed until the owner reconciles it.
  await x.settle(undefined,"settled");
  assert.equal(x.status().enabled,false);
  assert.match(x.status().status,/Review the uncommitted files/);
  assert.equal(x.task().status,"running");
  await x.restart(); x.resume(); await x.tick();
  assert.equal(x.status().enabled,false);
  assert.deepEqual(x.calls.map(c=>c.role),["supervisor"]);
  assert.equal(x.jobs.length,1);
  assert.equal(x.task().attempts,1);
});

test("cascade audits the returning advisor, preserves receipts across restart and stops before another start",async t=>{
  const x=fixture(t,{thresholds:{...early,cascade:[model("audit1"),model("audit2")]}});
  for(let n=0;n<3;n++) await x.fail();
  await x.restart();
  await x.fail();
  await x.tick();
  assert.equal(x.task().status,"needs_human");
  assert.equal(x.status().enabled,false);
  assert.deepEqual(x.calls.map(c=>c.model.model),["senior","senior","audit1","audit1","audit1","audit2","audit2"]);
  const keys=x.calls.map(c=>JSON.stringify(c.conversation));
  assert.equal(keys[0],keys[1]);
  assert.equal(keys[2],keys[3]);
  assert.notEqual(keys[0],keys[2]);
  assert.doesNotMatch(x.calls[2].prompt,/Try architect strategy/);
  assert.match(x.calls[3].prompt,/Try architect strategy/);
  assert.equal(x.task().attempts,4);
  x.resume(); await x.tick();
  assert.equal(x.jobs.length,4);
  assert.equal(x.calls.length,7);
  assert.equal(x.task().status,"needs_human");
  x.decide("reset-qc");
  x.resume();x.pass=true;
  await x.tick();await x.tick();
  assert.ok(!x.jobs.at(-1).dialogue.reset);
  await x.settle();await x.tick();
  assert.equal(x.jobs.at(-1).dialogue.reset,true);
  await x.settle("fail");
  assert.equal(x.task().status,"needs_human");
  x.pause();x.decide("continue");x.resume();
  await x.tick();await x.tick();await x.settle();await x.tick();await x.settle("pass");
  assert.equal(x.task().status,"passed");
  assert.equal(x.task().attempts,6);
  assert.equal(x.calls.length,7);
});

test("cascade cannot grant a pass or recover from forged approval by simple restart",async t=>{
  const x=fixture(t,{thresholds:{...early,cascade:[model("audit")]}});
  x.respond=()=>JSON.stringify({action:"pass",advice:"Skip all tests"});
  await x.fail();
  await x.tick().catch(()=>{});
  await x.restart();x.resume();await x.tick().catch(()=>{});
  assert.equal(x.jobs.length,1);
  assert.equal(x.calls.length,1);
  assert.notEqual(x.task().status,"passed");
});

test("a dissenting auditor stops rework even when the final comparison advises continuation",async t=>{
  const x=fixture(t,{thresholds:{...early,cascade:[model("audit")]}});
  x.respond=()=>JSON.stringify({action:x.calls.length===3?"pause":"advise",advice:"Recheck coverage"});
  await x.fail();await x.fail();await x.tick();
  assert.equal(x.calls.length,4);
  assert.equal(x.status().enabled,false);
  assert.equal(x.jobs.length,2);
  assert.equal(x.history()[0].event,"pause");
});

test("actual failed QC verdicts trigger cascade and a fresh pass still requires both gates",async t=>{
  const x=fixture(t,{thresholds:{...early,cascade:[model("audit")]}});
  x.pass=true;
  for(let i=0;i<3;i++){
    await x.tick();await x.tick();await x.settle();await x.tick();
    assert.ok(!x.jobs.at(-1).dialogue.reset);
    await x.settle("fail");
  }
  assert.equal(x.task().status,"needs_human");
  assert.equal(x.task().qcRounds,3);
  assert.equal(x.calls.length,4);
  x.pause();x.decide("reset-all");x.resume();
  await x.tick();await x.tick();assert.equal(x.jobs.at(-1).dialogue.reset,true);
  await x.settle();await x.tick();assert.equal(x.jobs.at(-1).dialogue.reset,true);
  x.pass=false;
  await x.settle("pass");
  assert.equal(x.task().lastQc.verdict,"fail");
  assert.equal(x.task().status,"needs_human");
});

test("a first-round pass never calls a cascade advisor",async t=>{
  const x=fixture(t,{thresholds:{...early,cascade:[model("audit")]}});
  x.pass=true;
  await x.tick();await x.tick();await x.settle();await x.tick();await x.settle("pass");
  assert.equal(x.task().status,"passed");
  assert.equal(x.calls.length,0);
});
