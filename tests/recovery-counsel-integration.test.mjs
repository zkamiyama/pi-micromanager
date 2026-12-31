import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localPermissions } from "../dist/core/permissions.js";
import { WorkflowStore } from "../dist/core/store.js";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { AutopilotEngine } from "../dist/automation/engine.js";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { PermissionLedger } from "../dist/automation/permissions.js";
import { RecoverySupervisor } from "../dist/automation/recovery-supervisor.js";
import { digest } from "../dist/automation/quality.js";
import { siblingStart } from "../dist/automation/local-yolo.js";

import { nodeOperations } from "../studio/roam-node.mjs";
import { projectProfile } from "../studio/profiles.mjs";
import { questions } from "../dist/automation/report-projection.js";
import { Supervision } from "../dist/automation/supervision.js";
import { reportCommand } from "../dist/automation/workflow-reports.js";

const ids = ["project","studio","workflow"];
const model = name => ({provider:"fixture",model:name});
const early = {architectAfter:1,supervisorAfter:2};

// Exercise real workflow, permission and recovery transactions. The advisor
// transport, worker execution and host checks use deterministic fixtures.
function fixture(t,{owner=false,yolo=false,managedTrees=owner,gapReview=false,thresholds=early,permission="allow",quality,compare=false,parallel=false,maxQcRounds=6}={}) {
  const dir = mkdtempSync(join(tmpdir(),"mm-rework-integration-"));
  let store, agents, ledger, permissions, supervisor, engine;
  const x = {calls:[], jobs:[], pass:false, snapshotChecks:0, verifications:0};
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
      localOwner:()=>owner&&!x.legacy,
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
      localControl:()=>x.share===true,
      waiting:b=>x.parked?.has(b.runId),
      queued:b=>x.parked?.has(b.runId),
      acquire:()=>x.noCapacity?undefined:()=>{},
      async continueInput(b){
        assert.ok(x.parked.delete(b.runId));
        x.consumed.push(b.runId);
      },
      canReviewEvidence:()=>gapReview&&!x.transientBarrier,
      consult:supervisor.consult.bind(supervisor),
      rebuild:supervisor.rebuild.bind(supervisor),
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
      assertCompleted:b=>assert.ok(b.phase==="settled" || gapReview && b.phase==="sealed"),
      async checkSnapshot(_binding, frozen) {
        x.snapshotChecks++;
        if(x.snapshotIssue)throw x.snapshotIssue;
        assert.equal(frozen, String(task().attempts).repeat(40));
      },
      async verify(binding) {
        x.verifications++;
        if(x.issue)throw x.issue;
        if(x.fixtureRed)ledger.recordQuality(binding,"red",digest("frozen"));
        if(x.failedAssertion){
          const headSha=String(task().attempts).repeat(40);
          const receipt=JSON.stringify({passed:false,suite:true,priorFailure:{attempt:1,kind:"assertion",executed:digest("frozen"),headSha,...x.wrong},...(x.moved?{reference:{}}:{})});
          if(!x.noProof)ledger.recordQuality(binding,"verification",receipt);
          if(x.stopAfterReceipt)throw Error("lost completion after receipt");
          return {headSha,clean:true,testsPassed:false,testsCompleted:true,details:"quality="+receipt+" file=node"};
        }
        if(gapReview&&!x.noProof)ledger.recordQuality(binding,"verification",JSON.stringify({passed:x.pass}));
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
    id:ids[2],title:"Release",maxQcRounds,
    permissions:yolo?localPermissions(true):{actions:{"git.commit":permission}},
    maxParallelByRole:{implementer:parallel===3?3:parallel?2:1,reviewer:1,planner:1,architect:1},
    tasks:[{id:"api",title:"Implement endpoint",kind:"implementation",role:"implementer",dependsOn:[],
      ...(quality?{acceptanceCriteria:["Working interface","Observed invalid input"]}:{})},
      ...(parallel===3?[{id:"sdk",title:"Independent SDK",kind:"implementation",role:"implementer",dependsOn:[],
        acceptanceCriteria:["Check binary","Inspect loading"]}]:[]),
      ...(parallel && parallel!=="solo"?[{id:"ui",title:"Independent client",kind:"implementation",role:"implementer",dependsOn:[],
        ...(quality?{acceptanceCriteria:["Shows interface","Rejects invalid input"]}:{})}]:[])],
  });
  ledger.save(...ids,{
    ...(managedTrees?{managedWorktrees:true}:{}),
    ...(quality?{quality}:{}),
    ...(compare?{convergenceMode:"parallel",workspaces:{api:"linked","api-alt-2":"linked-b"}}:{workspaces:{api:"linked"}}),
    ...(parallel==="solo"?{convergenceMode:"parallel"}:parallel?{convergenceMode:"parallel",maxConcurrentRuns:parallel===3?3:2,workspaces:{api:"linked",ui:"linked-b",...(parallel===3?{sdk:"linked-c"}:{})}}:{}),
    test:{file:"node",args:["--test"]}, maxAttempts:6,
    models:{implementer:model("writer"),qc:model("reviewer"),architect:model("senior"),planner:model("planner")},
    recovery:{supervisor:model("monitor"),...thresholds},
  });
  const resume = () => ledger.setStatus(...ids,true,"Started by operator");
  resume();
  async function settle(verdict,phase="sealed",job=x.jobs.at(-1)) {
    const {runId,kind}=job;
    const b=agents.getRun(...ids,runId);
    assert.equal(b.phase,"running",status().status);
    assert.equal(kind,verdict?"qc":"implementation");
    if(verdict)ledger.recordReport(b,{runId,kind:"qc",verdict,summary:"Boundary checked",at:Date.now(),
      ...(quality?{counterexample:"Invalid command",checks:[1,2].map(id=>({
        id, verdict, file:"a.js", line:1, evidence:"Boundary checked",
      }))}:{})});
    agents.record(b,{kind:"agent_settled",sequence:1,at:Date.now(),text:"Agent settled"});
    if(x.stopAfterPrepare){
      ledger.prepareTransition(b,"implementation",{type:"implementation_finished",taskId:b.taskId,
        headSha:"1".repeat(40),criteriaRevision:0,testsPassed:true},"saved transition");
      return;
    }
    await tick();
    assert.equal(agents.getRun(...ids,runId).phase,phase,status().status);
  }
  return Object.assign(x,{
    graph,task,status,tick,history,pending,resume,settle,
    last:()=>{const b=agents.getRun(...ids,x.jobs.at(-1).runId);return {phase:b.phase,
      transition:ledger.preparedTransition(b),quality:ledger.qualityReceipt(b,"verification"),
      applied:store.wasApplied(...ids,"auto:complete:"+b.runId)};},
    async finishInvestigation(kind, summary) {
      await tick();
      await tick();
      const job = x.jobs.at(-1);
      assert.equal(job.kind, kind, status().status);
      const b = agents.getRun(...ids, job.runId);
      ledger.recordReport(b, { runId: b.runId, kind: "task", summary, at: Date.now() });
      agents.record(b, { kind: "agent_settled", sequence: 1, at: Date.now(), text: "Agent settled" });
      await tick();
      assert.equal(agents.getRun(...ids, job.runId).phase, "sealed", status().status);
    },
    reconfigure:config=>ledger.save(...ids,config,status().generation),
    scheduled:()=>ledger.listEnabled(true),
    act:(id,action)=>store.act(...ids,graph().revision,id,action),
    snapshot:()=>new Supervision({store,ledger,agents,supervisor,permissions,
      durable:{usage:()=>({requests:1}),waiting:()=>false}}).reportSnapshot(...ids),
    decide:decision=>store.act(...ids,graph().revision,"owner-"+task().attempts,{type:"resolve_cascade",taskId:"api",decision}),
    pause:(message="Operator paused")=>ledger.setStatus(...ids,false,message),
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

const profile=projectProfile({
  models:["writer","reviewer","senior","planner","monitor"].map(model),
  defaults:{roles:{architect:{model:2},qc:{model:1},planner:{model:3},supervisor:{model:4}}},
},"alpha");
const studio={thresholds:profile.recovery,quality:profile.quality,permission:"ask"};

const repair = {action:"repair",change:"Fix archive layout",check:"Prove loading from the pinned root"};
const objection = {action:"impasse",obstacle:"Cannot explain the layout yet",need:"Resolve archive provenance"};
const block = {action:"block",reason:"authority",obstacle:"No read access",need:"Provide the missing licensed input"};
const repairMode = req => JSON.parse(req.prompt.split("\n").at(-1)).architectReview;
const managed = {owner:true,yolo:true,quality:profile.quality,thresholds:{...early,cascade:[model("audit")]}};

test("Technical objections go to comparison, never fence another active writer or replace QC",async t=>{
  const x=fixture(t,{...managed,parallel:true});
  const epoch=x.status().generation;
  const old={action:"pause",advice:"Inspect archive layout and confirm pinned loading before proceeding"};
  x.respond=req=>JSON.stringify(repairMode(req)?
    (x.calls.length===1||x.calls.length===4?repair:objection):
    (x.calls.length===1?{action:"advise",advice:"First strategy"}:old));
  for(let i=0;i<4;i++)await x.tick();
  assert.deepEqual(x.jobs.map(j=>j.runId),["impl-api-1","impl-ui-1"]);
  await x.settle(undefined,"sealed",x.jobs[0]);
  await x.fail();
  await x.tick();
  assert.equal(x.calls.length,4,x.status().status);
  assert.equal(x.status().enabled,true,x.status().status);
  assert.equal(x.status().generation,epoch);
  assert.equal(x.task().attempts,3);
  assert.equal(x.graph().tasks.ui.status,"running");
  assert.deepEqual(x.calls.map(r=>repairMode(r).stage),["decision","return","blind","decision"]);
  assert.doesNotMatch(x.calls[2].prompt,/Cannot explain|Fix archive/);
  assert.match(x.calls[3].prompt,/Cannot explain/);
  assert.ok(!x.history().some(e=>e.event==="pause"));
  await x.restart();await x.tick();
  assert.equal(x.calls.length,4);
  const writer=x.jobs.at(-1);
  assert.equal(writer.runId,"impl-api-3");
  assert.match(writer.prompt,/Fix archive layout.*Prove loading/);
  assert.doesNotMatch(writer.prompt,/Cannot explain/);
  assert.equal(x.task().qcRounds,0);
  x.pass=true;
  await x.settle(undefined,"sealed",x.jobs[1]);
  assert.equal(x.graph().tasks.ui.status,"awaiting_qc");
  await x.settle(undefined,"sealed",writer);
  assert.equal(x.task().status,"awaiting_qc");
  await x.tick();
  assert.equal(x.jobs.at(-1).kind,"qc");
  assert.doesNotMatch(x.jobs.at(-1).prompt,/Fix archive layout/);
  await x.settle("pass");
  assert.equal(x.task().status,"passed");
  assert.equal(x.status().generation,epoch);
});

for(const reason of ["owner","authority","uncertain","safety"])test("Hard blocker survives comparison and restart: "+reason,async t=>{
  const x=fixture(t,managed);
  x.respond=()=>JSON.stringify(x.calls.length===3?{...block,reason}:repair);
  await x.fail();await x.fail();await x.tick();
  assert.equal(x.calls.length,4,x.status().status);
  assert.equal(x.status().enabled,false);
  assert.equal(x.history()[0].event,"pause");
  assert.match(x.history()[0].summary,/Provide the missing licensed input/);
  assert.doesNotMatch(x.history()[0].summary,/Fix archive/);
  await x.restart();await x.tick();
  assert.equal(x.calls.length,4);assert.equal(x.jobs.length,2);
  const post=questions(await x.snapshot())[0];
  assert.equal(post.taskId,"api");
  assert.match(post.advice,/Provide the missing licensed input/);
  assert.equal(post.kind,"recovery");
});

test("Architect impasse names the missing decision; malformed advice never launches a writer",async t=>{
  for(const plan of [objection,{action:"repair",change:"Guess"},{action:"pause",advice:"Guess"}]){
    const x=fixture(t,managed);
    x.respond=()=>JSON.stringify(plan);
    await x.fail();await x.tick();
    assert.equal(x.status().enabled,false);
    assert.equal(x.history()[0].event,plan===objection?"pause":"failed");
    if(plan===objection)assert.match(x.history()[0].summary,/Resolve archive provenance/);
    await x.restart();await x.tick();
    assert.equal(x.calls.length,1);assert.equal(x.jobs.length,1);
  }
});

test("Architect protocol is restricted to the local managed YOLO profile",async t=>{
  for(const overrides of [{owner:false},{yolo:false},{quality:undefined},{yolo:true,owner:true,managedTrees:false}]){
    const x=fixture(t,{...managed,...overrides});
    await x.fail();await x.tick();
    assert.equal(x.calls.length,1);
    assert.equal(repairMode(x.calls[0]),undefined);
    assert.equal(x.task().attempts,2);
  }
});

test("Architect protocol never reclassifies a persisted legacy pause or replays an advisor",async t=>{
  const x=fixture(t,managed);
  x.legacy=true;
  x.respond=()=>JSON.stringify({action:"pause",advice:"An old proposed patch"});
  await x.fail();await x.tick();
  const before=x.history(), epoch=x.status().generation;
  assert.equal(before[0].event,"pause");
  x.legacy=false;
  x.respond=()=>JSON.stringify(repair);
  await x.restart();await x.tick();
  assert.equal(x.status().enabled,false);
  assert.equal(x.status().generation,epoch);
  assert.deepEqual(x.history(),before);
  assert.equal(x.calls.length,1);
  x.resume();await x.tick();await x.tick();
  assert.match(x.jobs.at(-1).prompt,/Host recovery notice/);
  assert.doesNotMatch(x.jobs.at(-1).prompt,/An old proposed patch/);
  assert.equal(x.calls.length,1);
  await x.settle();await x.tick();await x.tick();
  assert.equal(x.calls.length,4);
  assert.match(x.calls[3].prompt,/Host recovery notice/);
  assert.doesNotMatch(x.calls[3].prompt,/An old proposed patch/);
  assert.match(x.jobs.at(-1).prompt,/Fix archive layout/);
});

test("Architect protocol cannot cross an owner stop or extend the cascade",async t=>{
  for(const stale of [true,false]){
    const x=fixture(t,managed);
    x.respond=()=>{if(stale)x.pause();return JSON.stringify(repair);};
    await x.fail();
    if(!stale){await x.fail();await x.fail();}
    await x.tick();
    assert.equal(x.status().enabled,false);
    assert.equal(x.calls.length,stale?1:4);
    assert.equal(x.jobs.length,stale?1:3);
    if(stale)assert.equal(x.history()[0].event,"stale");
    else assert.equal(x.task().status,"needs_human");
  }
});

async function qcAttempt(x,verdict){
  x.pass=true;
  await x.tick();
  assert.equal(x.pending().length,1,x.status().status);
  x.approve();
  await x.tick(); await x.tick(); await x.settle();
  await x.tick(); await x.settle(verdict);
}

for(const first of ["inconclusive","fail"]){
  test("Studio cascade counts only sealed consecutive failures across restart, first "+first,async t=>{
    const x=fixture(t,studio);
    await qcAttempt(x,first);
    if(first==="inconclusive"){
      assert.equal(x.status().enabled,false);
      assert.deepEqual(questions(await x.snapshot())[0].options.map(o=>o.id),["resume"]);
      await x.restart(); x.resume();
    }
    await qcAttempt(x,"fail");
    await qcAttempt(x,"fail");
    if(first==="inconclusive"){
      x.pause("Paused safely: Error: Incomplete cascade failure evidence. Owner review required");
      await x.restart();
      assert.deepEqual(questions(await x.snapshot())[0].options.map(o=>o.id),["resume"]);
      x.resume();
    }
    await x.restart(); await x.tick();
    assert.equal(x.pending()[0]?.runId,"impl-api-4",x.status().status);
    assert.equal(x.task().attempts,3);
    assert.equal(x.task().qcRounds,3);
    assert.equal(x.calls.length,first==="fail"?1:0);
    await qcAttempt(x,first==="fail"?"pass":"fail");
    if(first==="inconclusive"){
      await x.restart(); await x.tick();
      assert.equal(x.pending()[0]?.runId,"impl-api-5",x.status().status);
      assert.equal(x.calls.length,1);
      const context=JSON.parse(x.calls[0].prompt.split("\n").at(-1));
      assert.deepEqual(context.failures.map(f=>f.attempt),[2,3,4]);
      await qcAttempt(x,"fail");
      await x.tick();
      assert.equal(x.task().status,"needs_human");
      assert.equal(x.task().attempts,5);
      assert.equal(x.status().enabled,false);
      await x.tick(); // Finish settlement before the owner chooses.
      assert.ok(!x.status().settling);
      x.decide("continue");
      await x.restart();
      const posts = questions(await x.snapshot());
      assert.deepEqual(posts.map(p => [p.kind, p.taskId, p.options.map(o => o.id)]),
        [["paused", "api", ["resume"]]]);
      assert.equal(x.status().enabled, false);
      assert.equal(x.task().attempts, 5);
      assert.equal(x.task().cascade.permit, 6);
      assert.equal(x.pending().length, 0);
      x.resume();
      await qcAttempt(x,"pass");
      assert.equal(x.calls.length,1);
      assert.equal(x.task().attempts,6);
    }
    assert.equal(x.task().status,"passed");
    assert.equal(x.task().qcRounds,x.task().attempts);
  });
}

test("Ten failed writers expose one owner-controlled retry per alternative, with a separate Start",async t=>{
  const x=fixture(t,{...studio,compare:true});
  x.act("cmp",{type:"compare_future",source:"home",target:"api",attemptLimit:6,
    reason:"Compare two options",approaches:["map","set"]});
  for(let i=0;i<10;i++){
    await x.tick(); x.approve(); await x.fail();
  }
  await x.tick(); await x.restart();
  const snapshot=await x.snapshot(), posts=questions(snapshot);
  assert.equal(snapshot.auto.enabled,false);
  assert.match(snapshot.auto.status,/Review alternatives/);
  assert.deepEqual(posts[0].options,[]);
  assert.match(posts[0].status,/api · 1 attempt.*api-alt-2 · 1 attempt/);
  const decisions=posts.filter(p=>p.kind==="intervention");
  assert.deepEqual(decisions.map(p=>p.taskId),["api","api-alt-2"]);
  for(const p of decisions){
    assert.equal(x.graph().tasks[p.taskId].status,"needs_human");
    assert.deepEqual(p.options.map(o=>o.id),["continue","reset-qc","reset-all","rethink"]);
  }
  const {input}=reportCommand(ids[2],{...decisions[0],id:"choice",revision:x.graph().revision,
    generation:x.status().generation},"continue");
  x.act(input.commandId,input.action);
  assert.equal(x.task().cascade.permit,6);
  assert.equal(x.status().enabled,false);
  assert.ok(questions(await x.snapshot()).some(p=>p.options.some(o=>o.id==="resume")));
  x.resume(); await x.tick();
  assert.deepEqual(x.pending().map(p=>p.runId),["impl-api-6"]);
  x.approve(); await x.fail(); await x.tick();
  assert.equal(x.task().attempts,6);
  assert.equal(x.graph().tasks["api-alt-2"].attempts,5);
  assert.equal(x.graph().contests[0].winner,undefined);
  const stopped=questions(await x.snapshot()).filter(p=>p.kind==="intervention");
  assert.deepEqual(stopped[0].options.map(o=>o.id),["rethink"]);
  assert.equal(stopped[1].options.length,4);
});


test("An owner resume after an Architect pause remains valid at the next cascade tier",async t=>{
  const x=fixture(t,studio);
  for(let n=0;n<3;n++)await qcAttempt(x,"fail");
  x.respond=()=>JSON.stringify({action:"pause",advice:"Inspect the environment first"});
  await x.tick();
  assert.equal(x.status().enabled,false);
  assert.equal(x.history()[0].event,"pause");
  delete x.respond;
  await x.restart();x.resume();
  await qcAttempt(x,"fail");
  await x.restart();await x.tick();
  assert.equal(x.status().enabled,true,x.status().status);
  assert.equal(x.pending()[0].runId,"impl-api-5");
  assert.equal(x.calls.length,4);
  assert.equal(x.history().filter(e=>e.event==="resume").length,1);
  assert.match(x.jobs.find(j=>j.runId==="impl-api-4").prompt,/Host recovery notice/);
  assert.doesNotMatch(x.calls[2].prompt,/Host recovery notice|Inspect the environment/);
  assert.match(x.calls[3].prompt,/Host recovery notice/);
  assert.doesNotMatch(x.calls[3].prompt,/Inspect the environment/);
  await qcAttempt(x,"pass");
  assert.equal(x.task().status,"passed");
});

test("A future step and its new checkout cannot recharge a settled Architect consultation",async t=>{
  const x=fixture(t,studio);
  for(let n=0;n<3;n++)await qcAttempt(x,"fail");
  await x.tick();
  const first=x.pending()[0];
  assert.equal(first.runId,"impl-api-4");
  assert.equal(x.calls.length,1);
  x.pause();
  x.act("add-docs",{type:"revise_future",source:"home",plan:{
    reason:"Document the endpoint afterwards",remove:[],rewire:[],
    add:[{id:"docs",title:"Document",requirements:"Describe endpoint",criteria:["Clear","Accurate"],after:["api"]}],
  }});
  const config=x.status().config;
  x.reconfigure({...config,workspaces:{...config.workspaces,docs:"linked-docs"}});
  await x.restart();x.resume();await x.tick();
  assert.equal(x.calls.length,1);
  assert.equal(x.pending()[0].runId,first.runId);
  assert.notEqual(x.pending()[0].id,first.id,"A prior permission still cannot transfer between revisions");
});

for(const mode of ["delegate","pause","veto","off"])test("Typed contingent strategy spends one existing round only: "+mode,async t=>{
 const x=fixture(t,{...managed,parallel:"solo"});
 x.share=mode!=="off";
 x.respond=req=>JSON.stringify(mode==="veto"&&x.calls.length===3?block:
   repairMode(req)?.contingency?{...repair,ifHostFails:"reset-all"}:repair);
 await x.fail();await x.fail();await x.tick();
 assert.equal(x.calls.length,4,x.status().status);
 if(mode==="veto"){
  assert.equal(x.status().enabled,false);assert.equal(x.task().attempts,2);return;
 }
 await x.tick();await x.settle();
 assert.equal(x.task().status,"needs_human");
 if(mode==="pause"){x.pause();x.resume();}
 await x.restart();await x.tick();
 assert.equal(x.calls.length,4);
 assert.equal(x.task().attempts,3);
 assert.equal(x.task().qcRounds,0);
 if(mode!=="delegate"){
   assert.equal(x.status().enabled,false);assert.equal(x.task().cascade.permit,undefined);return;
 }
 assert.equal(x.task().status,"ready",x.status().status);
 assert.equal(x.task().cascade.permit,4);
 assert.equal(x.task().cascade.reset,"reset-all");
 await x.restart();await x.fail();await x.tick();
 assert.equal(x.status().enabled,false);
 assert.equal(x.task().attempts,4);
 assert.equal(x.jobs.length,4);
 assert.equal(x.calls.length,4);
});

test("YOLO keeps the same two queued workers across a sibling stop, capacity loss, Start and restart",async t=>{
  const x=fixture(t,{...managed,parallel:3});
  x.respond=()=>JSON.stringify(repair);
  for(let j=0;j<6;j++)await x.tick();
  assert.equal(x.jobs.length,3);
  const api=x.jobs.find(j=>j.taskId==="api");
  const other=x.jobs.filter(j=>j!==api);
  await x.settle(undefined,"sealed",api);
  await x.fail();await x.fail();
  assert.equal(x.task().status,"needs_human");
  x.parked=new Set(other.map(j=>j.runId));x.consumed=[];
  // An old automatic pause may have already closed admission.
  x.pause("Cascade exhausted for api. Owner review required.");
  const open=other.map(({runId})=>({runId}));
  const g=x.graph(),r=x.status(),ok=()=>true;
  assert.equal(siblingStart(r,g,open,ok),true);
  for(const change of [{enabled:true},{settling:true},{status:r.status+" fault"},{status:"Paused by operator"},
    {config:{...r.config,publication:{}}},{config:{...r.config,managedWorktrees:false}}])
    assert.equal(siblingStart({...r,...change},g,open,ok),false);
  assert.equal(siblingStart(r,{...g,definition:{...g.definition,permissions:localPermissions(false)}},open,ok),false);
  assert.equal(siblingStart(r,{...g,rebuild:{phase:"pending"}},open,ok),false);
  assert.equal(siblingStart(r,{...g,tasks:{...g.tasks,ui:{...g.tasks.ui,status:"held"}}},open,ok),false);
  assert.equal(siblingStart(r,g,open,b=>b!==open[0]),false);
  assert.equal(siblingStart(r,g,[],ok),false);
  x.share=true;await x.restart();await x.tick();
  assert.deepEqual(x.consumed,[]);
  x.resume();const epoch=x.status().generation;
  x.noCapacity=true;await x.tick();
  assert.equal(x.status().enabled,true,x.status().status);
  assert.deepEqual(x.consumed,[]);
  x.noCapacity=false;await x.tick();await x.restart();await x.tick();await x.tick();
  assert.deepEqual([...x.consumed].sort(),other.map(j=>j.runId).sort());
  assert.equal(x.status().generation,epoch);
  assert.equal(x.jobs.length,5);
  assert.equal(x.status().enabled,true,x.status().status);
  assert.equal(x.task().attempts,3);
  assert.equal(x.task().status,"needs_human");
  x.pass=true;await x.settle(undefined,"sealed",other[0]);await x.tick();
  assert.equal(x.jobs.at(-1).kind,"qc");
  assert.equal(x.jobs.at(-1).taskId,other[0].taskId);
  assert.equal(x.task().qcRounds,0);
  x.pause();await x.tick();assert.equal(x.status().enabled,false);
  assert.equal(x.consumed.length,2);
});

test("At a cascade stop, a parallel worker can finish without admitting QC or another session",async t=>{
  const x=fixture(t,{thresholds:{...early,cascade:[model("audit")]},parallel:true});
  for(let i=0;i<4;i++)await x.tick();
  assert.deepEqual(x.jobs.map(j=>j.runId),["impl-api-1","impl-ui-1"]);
  await x.settle(undefined,"sealed",x.jobs[0]);
  await x.fail();await x.fail();await x.tick();
  assert.equal(x.task().status,"needs_human");
  assert.equal(x.status().enabled,false);
  assert.equal(x.scheduled()[0].settling,true);
  assert.equal((await x.snapshot()).canExtend,false);
  const count=x.jobs.length,consultations=x.calls.length;
  await x.restart();
  x.pass=true;
  await x.settle(undefined,"sealed",x.jobs[1]);
  await x.tick();
  assert.equal(x.status().enabled,false);
  assert.equal(x.scheduled().length,0);
  assert.equal(x.graph().tasks.ui.status,"awaiting_qc");
  assert.equal(x.jobs.length,count);
  assert.equal(x.calls.length,consultations);
  const snap=await x.snapshot();
  assert.equal(snap.canExtend,true);
  assert.ok(questions(snap)[0].options.some(q=>q.id==="continue"));
});

test("a second investigation of the same stopped QC replaces the earlier advice on retry", async t => {
  const x = fixture(t, { thresholds: { ...early, cascade: [model("audit")] } });
  x.pass = true;
  for (let i = 0; i < 3; i++) {
    await x.tick();
    await x.tick();
    await x.settle();
    await x.tick();
    await x.settle("fail");
  }
  x.pause();
  for (const id of ["earlier", "revised"]) {
    assert.equal(x.task().status, "needs_human");
    x.act("request-" + id, { type: "request_intervention", interventionId: id, targetTaskId: "api",
      afterQcRunId: "next", instruction: "Review " + id });
    x.act("plan-" + id, { type: "plan_intervention", interventionId: id, rationale: "Double check",
      agents: [{ id: "one", title: "Audit", role: "architect", model: "fixture/senior" }] });
    x.resume();
    await x.finishInvestigation("diagnosis", "Read the evidence");
    await x.finishInvestigation("synthesis", id + " conclusion");
    x.pause();
    x.act("resolve-" + id, { type: "resume_after_diagnosis", amendmentId: id, decision: "rework" });
  }
  assert.equal(x.task().attempts, 3);
  x.decide("continue");
  x.resume();
  await x.tick();
  await x.restart();
  await x.tick();
  const retry = x.jobs.at(-1);
  assert.equal(retry.runId, "impl-api-4", x.status().status);
  assert.match(retry.prompt, /revised conclusion/);
  assert.doesNotMatch(retry.prompt, /earlier conclusion/);
});

for(const [stop,reason] of [
  ["inconclusive",/Inconclusive QC/],["budget",/QC budget exhausted/],
  ["advice",/Review architect advice/],["attempts",/exceeded 1 implementation attempts/],
]){
  test("An automatic "+stop+" stop records a sibling across restart without new work",async t=>{
    const x=fixture(t,{quality:profile.quality,parallel:true,maxQcRounds:stop==="budget"?1:6,permission:"ask"});
    if(stop==="attempts"){
      x.reconfigure({...x.status().config,maxAttempts:1});
      x.resume();
    }
    x.pass=true;
    for(const run of ["impl-api-1","impl-ui-1"]){
      await x.tick();
      assert.deepEqual(x.pending().map(q=>q.runId),[run]);
      x.approve();
      await x.tick();await x.tick();
    }
    assert.deepEqual(x.jobs.map(j=>j.runId),["impl-api-1","impl-ui-1"]);
    await x.settle(undefined,"sealed",x.jobs[0]);
    await x.tick();
    await x.settle(stop==="inconclusive"?stop:"fail");
    if(stop==="advice")x.respond=()=>JSON.stringify({action:"pause",advice:"Check prerequisites first"});
    await x.tick();
    const paused=x.status();
    assert.equal(paused.enabled,false,paused.status);
    assert.match(paused.status,reason);
    assert.equal(x.scheduled()[0]?.settling,true);
    assert.equal((await x.snapshot()).canExtend,false);
    const count=x.jobs.length,consultations=x.calls.length;
    await x.restart();
    await x.settle(undefined,"sealed",x.jobs[1]);
    await x.tick();
    assert.equal(x.scheduled().length,0);
    assert.equal(x.status().generation,paused.generation);
    assert.equal(x.status().status,paused.status);
    assert.equal(x.graph().tasks.ui.status,"awaiting_qc");
    assert.equal(x.jobs.length,count);
    assert.equal(x.calls.length,consultations);
    assert.deepEqual(x.pending(),[]);
    assert.equal((await x.snapshot()).canExtend,true);
    if(stop==="budget")assert.ok(questions(await x.snapshot())[0].options.some(o=>o.id==="extend"));
  });
}

test("An inconclusive review without siblings needs no settlement tick",async t=>{
  const x=fixture(t,studio);
  await qcAttempt(x,"inconclusive");
  assert.equal(x.status().enabled,false);
  assert.equal(x.scheduled().length,0);
});

test("Explicit Pause still fences automatic settlement",async t=>{
  const x=fixture(t,{quality:profile.quality,parallel:true});
  x.pass=true;
  for(let i=0;i<4;i++)await x.tick();
  await x.settle(undefined,"sealed",x.jobs[0]);
  await x.tick();
  await x.settle("inconclusive");
  assert.equal(x.scheduled()[0]?.settling,true);
  x.pause();
  await x.restart();
  await x.settle(undefined,"settled",x.jobs[1]);
  assert.equal(x.graph().tasks.ui.status,"running");
  assert.equal(x.scheduled().length,0);
  x.resume();
  await x.tick();
  assert.equal(x.graph().tasks.ui.status,"awaiting_qc");
});

test("A bounded YOLO Supervisor rebuild is staged before application and never verifies a failed step",async t=>{
 const x=fixture(t,{...managed,parallel:"solo"});
 x.share=true;x.pass=true;
 x.respond=req=>req.incidentId.startsWith("rebuild-")?
   JSON.stringify({direction:"Check boundary",profile:0,investigations:["Trace input"],localDecision:"apply"}):JSON.stringify(repair);
 for(let i=0;i<3;i++){
  await x.tick();await x.tick();await x.settle();await x.tick();await x.settle("fail");
 }
 await x.tick();
 assert.equal(x.graph().rebuild?.phase,"applied",x.status().status);
 assert.equal(x.task().status,"held");
 assert.equal(x.task().qcRounds,3);
 assert.equal(x.task().lastQc.verdict,"fail");
 assert.equal(x.task().cascade.permit,4);
 assert.equal(x.status().enabled,true);
 await x.restart();await x.tick();
 assert.equal(x.calls.filter(req=>req.incidentId.startsWith("rebuild-")).length,1);
});

for(const decision of ["accept","decline","automatic"])test("QC cascade rebuild is finite and replay-safe: "+decision,async t=>{
  const saved=process.env.MM_AUTO_REBUILD;
  t.after(()=>{if(saved===undefined)delete process.env.MM_AUTO_REBUILD;else process.env.MM_AUTO_REBUILD=saved;});
  delete process.env.MM_AUTO_REBUILD;
  if(decision==="automatic")process.env.MM_AUTO_REBUILD="1";
  const x=fixture(t,{thresholds:{cascade:[model("auditor")]}});
  x.pass=true;
  x.respond=req=>req.incidentId.startsWith("rebuild-")?
    JSON.stringify({direction:"Change the parser strategy",profile:1,investigations:["Review grammar"]}):
    JSON.stringify({action:"advise",advice:"Inspect the boundary"});
  async function reject(){
    await x.tick();await x.tick();
    assert.equal(x.jobs.at(-1)?.kind,"implementation",x.status().status);
    await x.settle();
    await x.tick();
    await x.settle("fail");
  }
  for(let n=0;n<5;n++)await reject();
  await x.tick();
  const act=approve=>x.act("owner-review-"+approve,{type:"decide_rebuild",taskId:"api",approve});
  if(decision!=="automatic"){
    assert.equal(x.graph().rebuild?.phase,"pending",x.status().status);
    assert.equal(x.graph().definition.tasks.length,1);
    assert.equal(x.status().enabled,false);
    await x.restart();
    assert.throws(()=>x.decide("continue"));
    const scope={project:ids[0],workflowId:ids[2],taskId:"api",generation:x.status().generation,
      revision:x.graph().revision,approve:decision==="accept"};
    const host={request:async(op,i)=>{
      if(op==="agents.list")return [];
      if(op==="auto.report.state")return {workflow:x.graph(),auto:x.status()};
      assert.equal(op,"act");
      assert.equal(i.expectedGeneration,x.status().generation);
      assert.equal(i.expectedRevision,x.graph().revision);
      return x.act(i.commandId,i.action);
    }};
    const node=nodeOperations(new Map([[ids[0],host]]),{},()=>false,()=>{});
    await assert.rejects(node("node.rebuild",{...scope,revision:scope.revision-1}));
    await assert.rejects(node("node.rebuild",{...scope,generation:scope.generation+1}));
    await assert.rejects(node("node.rebuild",{...scope,taskId:"other"}));
    await assert.rejects(node("node.rebuild",{...scope,approve:"yes"}));
    const jobs=x.jobs.length;
    assert.deepEqual(await node("node.rebuild",scope),{approved:scope.approve});
    assert.equal(x.status().enabled,false);
    await x.restart();
    assert.equal(x.graph().revision,scope.revision+1);
    assert.equal(x.status().generation,scope.generation);
    assert.equal(x.status().enabled,false);
    assert.equal(x.graph().rebuild.phase,scope.approve?"applied":"declined");
    assert.equal(x.jobs.length,jobs);
    await assert.rejects(node("node.rebuild",scope));
    assert.throws(()=>act(decision!=="accept"));
    x.resume();
    if(decision==="decline"){
      await x.tick();
      assert.equal(x.task().status,"needs_human");
      assert.equal(x.graph().definition.tasks.length,1);
      return;
    }
  }
  assert.equal(x.graph().rebuild?.phase,"applied",x.status().status);
  assert.equal(x.task().status,"held");
  await x.finishInvestigation("diagnosis","Grammar defect");
  await x.finishInvestigation("synthesis","Repair escaping");
  await x.tick();
  await reject();
  const job=x.jobs.at(-2);
  assert.equal(job.model.model,"senior");
  assert.match(job.prompt,/Change the parser strategy/);
  assert.match(job.prompt,/Repair escaping/);
  assert.match(job.prompt,/Boundary checked/);
  await x.restart();
  await x.tick();
  assert.equal(x.task().attempts,6);
  assert.equal(x.task().status,"needs_human");
  assert.equal(x.status().enabled,false);
  assert.equal(x.calls.filter(c=>c.incidentId.startsWith("rebuild-")).length,1);
});

test("a proved first evidence gap reaches the supervisor before Home, across restart and commit approval",async t=>{
  const x=fixture(t,{...studio,gapReview:true});
  const generation=x.status().generation;
  await qcAttempt(x,"inconclusive");
  assert.equal(x.status().enabled,true,x.status().status);
  assert.deepEqual(questions(await x.snapshot()),[]);
  await x.restart();await x.tick();
  assert.equal(x.calls.length,1,x.status().status);
  const request=x.calls[0];
  assert.equal(request.role,"supervisor");
  assert.match(request.prompt,/Never retry an interrupted/);
  const context=JSON.parse(request.prompt.split("\n").at(-1));
  assert.deepEqual(context.failures,[]);
  assert.equal(context.inconclusive.runId,"qc-api-1");
  assert.equal(context.inconclusive.headSha,"1".repeat(40));
  assert.match(context.inconclusive.evidence,/#1 Boundary checked/);
  assert.equal(x.status().generation,generation);
  assert.equal(x.task().lastQc.verdict,"inconclusive");
  assert.equal(x.task().attempts,1);
  assert.equal(x.pending()[0]?.runId,"impl-api-2");
  await x.restart();x.approve();await x.tick();await x.restart();await x.tick();
  assert.equal(x.calls.length,1);
  assert.match(x.jobs.at(-1).prompt,/Try supervisor strategy/);
  await x.settle();await x.tick();
  assert.doesNotMatch(x.jobs.at(-1).prompt,/Try supervisor strategy/);
  await x.settle("inconclusive");
  assert.equal(x.status().enabled,false);
  assert.equal(x.task().qcRounds,2);
  assert.equal(x.calls.length,1);
  assert.match(x.status().status,/Inconclusive QC/);
  assert.match(questions(await x.snapshot())[0].question,/could not verify api/);
});
for(const mode of ["no-proof","pause","stale","invalid","exhausted"])test("evidence review fails closed: "+mode,async t=>{
  const x=fixture(t,{...studio,gapReview:true,maxQcRounds:mode==="exhausted"?1:6});
  x.noProof=mode==="no-proof";
  x.respond=()=>{
    if(mode==="stale")x.pause("Paused by operator");
    if(mode==="invalid")return JSON.stringify({action:"approve",advice:"never allowed"});
    return JSON.stringify({action:mode==="pause"?"pause":"advise",advice:"Inspect missing input"});
  };
  await qcAttempt(x,"inconclusive");await x.tick();await x.restart();await x.tick();
  assert.equal(x.status().enabled,false,x.status().status);
  assert.equal(x.calls.length,["no-proof","exhausted"].includes(mode)?0:1);
  assert.equal(x.jobs.length,2);assert.equal(x.task().qcRounds,1);
  if(mode==="stale")assert.equal(x.status().status,"Paused by operator");
  if(mode==="pause")assert.equal(questions(await x.snapshot())[0].report.summary,"Inspect missing input");
});

test("local evidence review leaves a parallel sibling live and spends no extra round",async t=>{
  const x=fixture(t,{quality:profile.quality,gapReview:true,parallel:true});x.pass=true;
  const start=x.status().generation;
  for(let i=0;i<4;i++)await x.tick();
  await x.settle(undefined,"sealed",x.jobs[0]);await x.tick();await x.settle("inconclusive");
  assert.equal(x.status().enabled,true);assert.equal(x.graph().tasks.ui.status,"running");
  await x.tick();assert.equal(x.calls.length,1,x.status().status);
  assert.equal(x.status().generation,start);assert.equal(x.task().qcRounds,1);
  await x.settle(undefined,"sealed",x.jobs[1]);assert.equal(x.graph().tasks.ui.status,"awaiting_qc");
});

import {PriorRegressionChange} from '../dist/automation/verification-issue.js';
for(const visible of [true,false]) test('Verification errors: disclose only a host finding, never replay a review '+visible,async t=>{
  const x=fixture(t,{thresholds:{}});
  await x.tick();await x.tick();
  x.issue=visible?new PriorRegressionChange(1):new Error('untrusted diagnostic /private/file --secret');
  x.respond=()=>JSON.stringify({action:'pause',advice:'Retain evidence.'});
  await x.settle(undefined,'settled');
  assert.equal(x.status().enabled,false);assert.equal(x.calls.length,1);
  const context=JSON.parse(x.calls[0].prompt.split('\n').at(-1));
  assert.deepEqual(context.capabilities.allowed,['pause']);assert.equal(context.reason,'verification-error');
  assert.match(context.verification.finding,visible?/mismatch at attempt 1/:/Unclassified/);
  assert.ok(x.status().status.includes(context.verification.finding));
  assert.doesNotMatch(x.calls[0].prompt+x.status().status,/untrusted diagnostic|private\/file/);
  await x.restart();x.resume();await x.tick();assert.equal(x.calls.length,1);assert.equal(x.jobs.length,1);
  assert.equal(x.status().enabled,false);assert.ok(x.status().status.includes(context.verification.finding));
  assert.doesNotMatch(x.status().status,/untrusted diagnostic|private\/file/);
});

for(const mode of ['advise','unproved','pause','moved','wrongSha','wrongTest','interrupted','barrier'])test('Only terminal proven prior assertions get early Supervisor advice: '+mode,async t=>{
  const x=fixture(t,{thresholds:{},gapReview:true,quality:profile.quality});
  x.fixtureRed=true;await x.fail();x.failedAssertion=true;x.noProof=mode==='unproved';
  x.wrong=mode==='wrongSha'?{headSha:'a'.repeat(40)}:mode==='wrongTest'?{executed:digest('wrong')}:mode==='interrupted'?{kind:'unverified'}:{};
  if(mode==='moved'){
    // An obsolete exception is not ordinary negative evidence: retain the
    // settled writer and require reconciliation, not advice or another run.
    x.moved=true;await x.tick();await x.tick();await x.settle(undefined,'settled');
    const original=x.last();
    assert.equal(original.applied,false);assert.equal(original.transition.action.testsPassed,false);
    assert.deepEqual(JSON.parse(original.quality).reference,{});
    assert.equal(x.status().enabled,false);assert.match(x.status().status,/Retired or invalid verification proof/);
    await x.restart();x.resume();await x.tick();
    assert.equal(x.calls.length,0);assert.equal(x.jobs.length,2);assert.equal(x.task().qcRounds,0);
    assert.equal(x.status().enabled,false);assert.deepEqual(x.last(),original);return;
  }
  x.transientBarrier=mode==='barrier';
  await x.fail();assert.equal(x.task().attempts,2);assert.equal(x.task().qcRounds,0);
  if(mode==='pause')x.respond=()=>JSON.stringify({action:'pause',advice:'Real decision needed'});
  await x.restart();await x.tick();
  if(!['advise','pause'].includes(mode)){
    assert.equal(x.calls.length,0,x.status().status);
    x.transientBarrier=false;await x.restart();await x.tick();
    assert.equal(x.jobs.length,3,x.status().status);assert.equal(x.calls.length,0);return;
  }
  assert.equal(x.calls.length,1,x.status().status);
  assert.equal(x.calls[0].role,'supervisor');assert.match(x.calls[0].prompt,/frozen regression from attempt 1/);
  if(mode==='pause'){
    assert.equal(x.status().enabled,false);assert.equal(x.task().attempts,2);return;
  }
  x.transientBarrier=true;await x.restart();await x.tick();assert.equal(x.jobs.length,3,x.status().status);
  assert.equal(x.calls.length,1);assert.equal(x.task().attempts,3);assert.equal(x.task().qcRounds,0);
  assert.match(x.jobs.at(-1).prompt,/Try supervisor strategy/);
});

test('Prepared snapshot errors stay private across restart without replay or another consultation',async t=>{
  const x=fixture(t);await x.tick();await x.tick();
  x.stopAfterPrepare=true;await x.settle();
  const saved=x.last();assert.equal(saved.transition.details,'saved transition');assert.equal(saved.applied,false);
  x.snapshotIssue=Error('Git check failed: /private/checkout: secret-bearing diagnostic');
  for(let n=1;n<=2;n++){
    await x.restart();if(n===2)x.resume();await x.tick();
    assert.equal(x.status().enabled,false);
    assert.doesNotMatch(x.status().status,/private|checkout|secret-bearing/);
    assert.match(x.status().status,/Snapshot revalidation failed/);
    assert.equal(x.snapshotChecks,n);assert.equal(x.verifications,0);
    assert.equal(x.calls.length,0);assert.equal(x.jobs.length,1);assert.deepEqual(x.last(),saved);
  }
  x.snapshotIssue=undefined;await x.restart();x.resume();await x.tick();
  assert.equal(x.last().phase,'sealed');assert.equal(x.last().applied,true);
  assert.deepEqual(x.last().transition,saved.transition);assert.equal(x.snapshotChecks,3);
  assert.equal(x.verifications,0);assert.equal(x.calls.length,0);assert.equal(x.jobs.length,1);
});

test('Conflicting verification after a lost assertion checkpoint cannot be applied',async t=>{
  const x=fixture(t,{thresholds:{},gapReview:true,quality:profile.quality});
  x.fixtureRed=true;await x.fail();await x.tick();await x.tick();
  x.failedAssertion=true;x.stopAfterReceipt=true;
  x.respond=()=>JSON.stringify({action:'pause',advice:'Keep the evidence.'});
  await x.settle(undefined,'settled');const first=x.last();
  assert.equal(JSON.parse(first.quality).priorFailure.kind,'assertion');
  assert.equal(first.transition,undefined);assert.equal(first.applied,false);assert.equal(x.status().enabled,false);
  await x.restart();x.stopAfterReceipt=false;x.wrong={kind:'unverified'};x.resume();await x.tick();
  assert.equal(x.status().enabled,false);assert.match(x.status().status,/immutable quality receipt/);
  assert.deepEqual(x.last(),first);assert.equal(x.calls.length,1);assert.equal(x.jobs.length,2);
});
