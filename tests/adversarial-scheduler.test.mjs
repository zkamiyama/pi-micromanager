/** Adversarial scheduling tests: exact role/seat capacity, reentrancy,
 * interleaved QC, read-only intervention planners, and randomized DAG progress.
 * No live provider, private GitHub state, or destructive external operations. */
import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {newWorkflow,applyAction} from "../dist/core/workflow.js";
import {WorkflowStore} from "../dist/core/store.js";
import {MissingCompletion} from "../dist/runtime/completion.js";
import {AgentRegistry} from "../dist/runtime/registry.js";
import {AutopilotLedger} from "../dist/automation/ledger.js";
import {AutopilotEngine,planNext} from "../dist/automation/engine.js";

const NOW="2026-10-10T00:00:00.000Z";
const model={provider:"mock",model:"fixed"};
const roles={implementer:4,reviewer:2,architect:2,planner:1};
const policy={
  models:{implementer:model,qc:model,architect:model,planner:model},
  workspaces:{},test:{execution:"trusted-host",file:"node",args:["--test"],timeoutMs:15000},maxAttempts:3,
};
function defOf(tasks,capacity=roles,id="stress"){
  return {id,title:"Adversarial execution",maxQcRounds:3,
    maxParallelByRole:{...capacity},tasks};
}
function impl(id,dependsOn=[]){
  return {id,title:id,kind:"implementation",role:"implementer",
    description:"Build "+id,acceptanceCriteria:["Test "+id],
    dependsOn};
}
const action=(w,a)=>applyAction(w,a,NOW);
const finished=(task,attempt=1)=>({type:"implementation_finished",
  taskId:task,headSha:sha(task,attempt),criteriaRevision:0,testsPassed:true});
const qc=(task,attempt=1,verdict="pass")=>({type:"qc_finalized",
  taskId:task,runId:"qc-"+task+"-"+attempt,headSha:sha(task,attempt),
  criteriaRevision:0,attempt,verdict});
const sha=(id,attempt)=>createHash("sha256").update(id+"#"+attempt).digest("hex").slice(0,40);
const models={...policy.models};
function configFor(tasks){return {...policy,workspaces:Object.fromEntries(
  tasks.filter(t=>t.kind==="implementation").map(t=>[t.id,"wt-"+t.id]))};}

test("Reviewer capacity counts a real QC seat before admitting a read-only investigator",()=>{
  const tasks=[impl("alpha"),impl("beta")],cfg=configFor(tasks);
  let w=newWorkflow(defOf(tasks,{...roles,reviewer:1}),NOW);
  w=action(w,{type:"start",taskId:"alpha"});
  w=action(w,{type:"start",taskId:"beta"});
  w=action(w,finished("alpha"));
  w=action(w,finished("beta"));
  w=action(w,{type:"arm_diagnosis",targetTaskId:"alpha",amendmentId:"review",
    afterQcRunId:"next",agents:[{id:"read",title:"Independent review",
      role:"reviewer",model:"mock/fixed"}]});
  w=action(w,qc("alpha"));
  assert.equal(w.tasks["diag-review-read"].status,"ready");
  const inFlight=[{seat:"qc",runId:"qc-beta-1",phase:"running",workflowId:w.definition.id}];
  assert.equal(planNext(w,inFlight,cfg),undefined,
    "Active QC owns the sole reviewer seat; diagnosis must not start");
  w=action(w,{type:"start",taskId:"diag-review-read"});
  const own=planNext(w,[],cfg);
  assert.deepEqual(own,{action:"launch",taskId:"diag-review-read",
    runId:"task-diag-review-read-1",seat:"qc",kind:"diagnosis"},
    "An already-reserved reviewer Task may launch its own Session");
  assert.equal(planNext(w,[{workflowId:w.definition.id,taskId:"diag-review-read",
    runId:own.runId,seat:"qc",phase:"running"}],cfg),undefined,
    "The occupied reviewer slot blocks a second QC while diagnosis runs");
});

test("Planner capacity includes live Sol planning sessions when synthesis becomes ready",()=>{
  const tasks=[{id:"synthesize",title:"Synthesis",kind:"synthesis",role:"planner",dependsOn:[]}];
  const w=newWorkflow(defOf(tasks,{...roles,planner:1}),NOW);
  assert.deepEqual(planNext(w,[],configFor(tasks)),
    {action:"start",taskId:"synthesize"});
  const live=[{seat:"planner",runId:"plan-a",phase:"running",workflowId:w.definition.id}];
  assert.equal(planNext(w,live,configFor(tasks)),undefined,
    "Synthesis must not steal the only planner slot from a human intervention");
});

function harness(def,settings=configFor(def.tasks),waiting){
 const dir=mkdtempSync(join(tmpdir(),"mm-adversarial-"));
 const store=new WorkflowStore(join(dir,"wf.sqlite"));
 const registry=new AgentRegistry(join(dir,"runs.sqlite"));
 const ledger=new AutopilotLedger(join(dir,"ledger.sqlite"));
 store.create("p","o",def);
 ledger.save("p","o",def.id,settings);
 ledger.setStatus("p","o",def.id,true,"test-running");
 const launches=[];
 let commandSerial=0;
 const verify=(binding)=>({
   headSha:sha(binding.taskId,Number(binding.runId.split("-").at(-1))),
   clean:true,testsPassed:true,details:"strict fake SHA and test checks",
 });
 const engine=new AutopilotEngine(store,registry,ledger,{
   waiting,
   async launch(job){
     launches.push(job);
     const reservation={projectId:"p",orchestraWorkspaceId:"o",workflowId:def.id,
       taskId:job.taskId,runId:job.runId,workspaceId:job.workspaceId,
       seat:job.seat,requestId:"auto:"+job.runId};
     registry.reserve(reservation);
     registry.assign(reservation,"pi-"+job.runId);
     const bound=registry.get("p","o","pi-"+job.runId);
     registry.update(bound,"running",{provider:job.model.provider,model:job.model.model});
     return registry.get("p","o","pi-"+job.runId);
   },
   async verify(binding){return verify(binding);},
   async checkSnapshot(binding,expected){
     if(verify(binding).headSha!==expected)throw Error("Immutable snapshot mismatch");
   },
 });
 const wf=()=>store.get("p","o",def.id);
 const run=(id)=>registry.getRun("p","o",def.id,id);
 const jobs=()=>registry.list("p","o","all").filter(b=>b.workflowId===def.id);
 const status=()=>ledger.get("p","o",def.id);
 const act=(a,key)=>store.act("p","o",def.id,wf().revision,
   key??"test-"+(++commandSerial),a);
 const settle=(id,kind="implementation",verdict="pass")=>{
   const b=run(id);
   if(!b||b.phase!=="running")throw Error("Cannot settle non-running "+id);
   if(kind==="qc")ledger.recordReport(b,{kind:"qc",runId:id,verdict,
     summary:"Independent QC="+verdict,at:Date.now()});
   else if(kind==="planning")ledger.recordReport(b,{kind:"plan",runId:id,
     summary:"Valid investigation plan",agents:[{
       id:"architect",title:"Inspect architecture",role:"architect",model:"mock/fixed",
     }],at:Date.now()});
   else if(kind==="diagnosis"||kind==="synthesis")ledger.recordReport(b,{
     kind:"task",runId:id,summary:"Independent investigation result",at:Date.now()});
   registry.record(b,{kind:"agent_settled",sequence:1,at:Date.now(),text:"Agent settled"});
   return run(id);
 };
 return {dir,engine,store,registry,ledger,launches,wf,run,jobs,status,settle,act,
   tick:()=>engine.tick(status()),
   close(){ledger.close();registry.close();store.close();rmSync(dir,{recursive:true,force:true});}};
}

test("An intervention planner shares the only Workflow slot with both workers and QC",async()=>{
 const tasks=[impl("alpha")];
 for(const pendingQc of [false,true]){
   const x=harness(defOf(tasks),{...configFor(tasks),maxConcurrentRuns:1});
   try{
     if(pendingQc){
       await x.tick();await x.tick();
       x.settle("impl-alpha-1");await x.tick();
     }
     x.act({type:"request_intervention",interventionId:"inspect",
       targetTaskId:"alpha",afterQcRunId:"next",instruction:"Inspect alpha"});
     await x.tick();
     assert.equal(x.run("plan-inspect").phase,"running");
     const revision=x.wf().revision;
     await x.tick();await x.tick();
     assert.equal(x.jobs().filter(b=>b.phase==="running").length,1);
     assert.equal(x.wf().revision,revision,"No new Task reservation while full");
     assert.equal(x.status().enabled,true);
     x.settle("plan-inspect","planning");
     for(let i=0;i<3;i++)await x.tick();
     assert.equal(x.run("plan-inspect").phase,"sealed");
     assert.equal(x.run(pendingQc?"qc-alpha-1":"impl-alpha-1").phase,"running");
   }finally{x.close();}
 }
});

test("an owner intervention can use the slot of a parked worker without relaunching it",async()=>{
 const tasks=[impl("alpha")];
 const x=harness(defOf(tasks),{...configFor(tasks),maxConcurrentRuns:1},b=>b.runId==="impl-alpha-1");
 try{
   await x.tick();await x.tick();
   x.act({type:"request_intervention",interventionId:"inspect",
     targetTaskId:"alpha",afterQcRunId:"next",instruction:"Inspect alpha"});
   await x.tick();await x.tick();
   assert.deepEqual(x.launches.map(j=>j.runId),["impl-alpha-1","plan-inspect"]);
   assert.equal(x.wf().tasks.alpha.status,"running");
   assert.equal(x.wf().tasks.alpha.attempts,1);
   assert.equal(x.status().enabled,true);
 }finally{x.close();}
});

test("A planner cannot claim a slot between Task reservation and Session launch",async()=>{
 const tasks=[impl("alpha")];
 const x=harness(defOf(tasks),{...configFor(tasks),maxConcurrentRuns:1});
 try{
   await x.tick();
   x.act({type:"request_intervention",interventionId:"inspect",
     targetTaskId:"alpha",afterQcRunId:"next",instruction:"Inspect alpha"});
   await x.tick();await x.tick();
   assert.deepEqual(x.launches.map(j=>j.runId),["impl-alpha-1"]);
   x.settle("impl-alpha-1");
   await x.tick();await x.tick();
   assert.equal(x.run("plan-inspect").phase,"running");
   assert.equal(x.wf().amendments[0].status,"planning");
 }finally{x.close();}
});

test("Workflow capacity counts each Run once and safely drains old reservations",()=>{
 const tasks=[impl("alpha"),impl("beta")];
 const cfg={...configFor(tasks),maxConcurrentRuns:2};
 let w=newWorkflow(defOf(tasks),NOW);
 w=action(w,{type:"start",taskId:"alpha"});
 const worker={workflowId:w.definition.id,taskId:"alpha",seat:"implementer",
   runId:"impl-alpha-1",phase:"running"};
 const plan={workflowId:w.definition.id,taskId:"alpha",seat:"planner",
   runId:"plan-inspect",phase:"running"};
 assert.deepEqual(planNext(w,[worker,{...plan,workflowId:"other"}],cfg),
   {action:"start",taskId:"beta"});
 assert.equal(planNext(w,[worker,plan],cfg),undefined);
 w=action(w,{type:"start",taskId:"beta"});
 assert.equal(planNext(w,[worker,plan],cfg),undefined,
   "A pre-existing reservation still waits if all Sessions are occupied");
 assert.equal(planNext(w,[worker,{...plan,phase:"settled"}],cfg).runId,"impl-beta-1");
});

test("Two concurrent human interventions use one planner seat, then recover the other",async()=>{
 const tasks=[impl("alpha"),impl("beta")],def=defOf(tasks,{...roles,planner:1},"two-interventions");
 const x=harness(def);
 try{
   x.act({type:"request_intervention",interventionId:"first",
     targetTaskId:"alpha",afterQcRunId:"next",instruction:"Analyze alpha"});
   x.act({type:"request_intervention",interventionId:"second",
     targetTaskId:"beta",afterQcRunId:"next",instruction:"Analyze beta"});
   await x.tick();await x.tick();await x.tick();
   assert.equal(x.jobs().filter(b=>b.seat==="planner"&&b.phase==="running").length,1,
     "Only one Sol may plan interventions when planner capacity is one");
   assert.equal(x.launches.filter(j=>j.kind==="planning").length,1);
   x.settle("plan-first","planning");
   await x.tick();
   for(let i=0;i<8&&!x.run("plan-second");i++)await x.tick();
   assert.ok(x.run("plan-second"),
     "The second waiting human intervention is admitted after the first settled");
   assert.equal(x.launches.filter(j=>j.kind==="planning").length,2);
 }finally{x.close();}
});

function rng(seed){
 let value=seed>>>0;
 return ()=>{value=(Math.imul(value,1664525)+1013904223)>>>0;return value/4294967296;};
}
async function execute(seed,taskCount,capacity){
 const rand=rng(seed);
 const tasks=Array.from({length:taskCount},(_,i)=>impl("task-"+String(i).padStart(3,"0")));
 const wfdef=defOf(tasks,capacity,"random-"+seed);
 const x=harness(wfdef);
 let peakImpl=0,peakQc=0,settled=0,failRounds=0;
 try{
   for(let tick=0;tick<1600;tick++){
     await x.tick();
     const snapshot=x.wf();
     const bindings=x.jobs();
     const imp=bindings.filter(b=>b.seat==="implementer"&&b.phase==="running");
     const reviews=bindings.filter(b=>b.seat==="qc"&&b.phase==="running");
     peakImpl=Math.max(peakImpl,imp.length);
     peakQc=Math.max(peakQc,reviews.length);
     assert.ok(imp.length<=capacity.implementer,
       "Exceeded implementation parallel capacity at seed "+seed+" tick "+tick);
     assert.ok(reviews.length<=capacity.reviewer,
       "Exceeded independent QC parallel capacity at seed "+seed+" tick "+tick);
     const implState=Object.values(snapshot.tasks).filter(t=>
       t.status==="running"&&t.spec.role==="implementer");
     assert.ok(implState.length<=capacity.implementer);
     assert.equal(new Set(imp.map(b=>b.workspaceId)).size,imp.length,
       "Concurrent modifying Pi Sessions cannot share a Worktree");
     const running=bindings.filter(b=>b.phase==="running");
     // First force both resource pools to their declared limits, rather
     // than randomly completing a Task before saturation can be observed.
     // Then freely permute completion order with a deterministic PRNG.
     let subset;
     if(peakImpl<Math.min(capacity.implementer,taskCount)){
       subset=[];
     }else if(peakQc<Math.min(capacity.reviewer,taskCount)){
       subset=running.filter(b=>b.seat==="implementer");
     }else{
       subset=running.filter(()=>rand()<0.17);
       if(subset.length===0&&tick%13===0&&running.length)
         subset.push(running[Math.floor(rand()*running.length)]);
     }
     for(const b of subset){
       if(b.phase!=="running")continue;
       const attempt=Number(b.runId.split("-").at(-1));
       const hash=createHash("sha1").update(b.taskId).digest()[0];
       const fail=b.seat==="qc"&&hash%7===0&&attempt===1;
       if(fail)failRounds++;
       x.settle(b.runId,b.seat==="qc"?"qc":"implementation",fail?"fail":"pass");
       settled++;
     }
     if(!x.status().enabled)break;
   }
   const out=x.wf();
   assert.equal(x.status().enabled,false,"Scheduler did not finish under randomized interleavings");
   assert.equal(Object.values(out.tasks).filter(t=>t.status==="passed").length,taskCount,
     "All independent Task QCs must pass eventually");
   assert.equal(new Set(x.launches.map(job=>job.runId)).size,x.launches.length,
     "Never duplicate a hosted Pi Run identity");
   assert.ok(peakImpl>=Math.min(capacity.implementer,taskCount),
     "Independent workers were not filled to permitted peak parallelism");
   assert.ok(peakQc>=Math.min(capacity.reviewer,taskCount),
     "Independent QC slots were not filled to permitted peak parallelism");
   assert.equal(x.launches.filter(x=>x.kind==="qc").length,taskCount+failRounds);
   return {seed,taskCount,peakImpl,peakQc,settled,failRounds};
 }finally{x.close();}
}

test("32 independent DAG branches saturate 8 implementation and 4 QC seats, despite mixed completion order",async()=>{
 const result=await execute(983021,32,{implementer:8,reviewer:4,architect:2,planner:1});
 assert.equal(result.peakImpl,8);
 assert.equal(result.peakQc,4);
});

test("64 independent source Tasks saturate every available worker/QC slot under 128-role ceilings",async()=>{
 const result=await execute(640128,64,{
   implementer:128,reviewer:128,architect:2,planner:1,
 });
 assert.equal(result.peakImpl,64,
   "No arbitrary lower concurrency cap may prevent all 64 independent Tasks");
 assert.equal(result.peakQc,64,
   "All 64 independent QCs may run when the reviewer quota is sufficiently high");
});

test("Reproducible stress: eight seeded interleavings, isolated Worktrees and bounded fresh QC retries",async()=>{
 for(let seed=1;seed<=8;seed++)
   await execute(seed*7919,16,{implementer:4,reviewer:2,architect:2,planner:1});
});

test("Workflow import rejects task kind/role combinations that bypass seat accounting",()=>{
 const bad=[
   {kind:"implementation",role:"reviewer"},
   {kind:"implementation",role:"planner"},
   {kind:"diagnosis",role:"implementer"},
   {kind:"synthesis",role:"architect"},
 ];
 for(const combination of bad){
   const input=defOf([{...impl("bad"),...combination}]);
   assert.throws(()=>newWorkflow(input,NOW),
     e=>e.code==="invalid_role",JSON.stringify(combination));
 }
 const valid=defOf([
  impl("worker"),
  {id:"diagnose",title:"Review",kind:"diagnosis",role:"reviewer",dependsOn:[]},
  {id:"synthesize",title:"Summary",kind:"synthesis",role:"planner",dependsOn:[]},
 ]);
 assert.doesNotThrow(()=>newWorkflow(valid,NOW));
});

test("Reentrant scheduler ticks cannot duplicate Task admissions or launch the same Pi Run",async()=>{
 const x=harness(defOf([impl("single")],{...roles,implementer:1},"single"));
 try{
   await Promise.all(Array.from({length:120},()=>x.tick()));
   assert.equal(x.wf().tasks.single.attempts,1);
   assert.equal(x.launches.length,0,"The first wave performs one CAS admission");
   await Promise.all(Array.from({length:120},()=>x.tick()));
   assert.equal(x.launches.length,1,"The next wave opens one and only one Pi Session");
   assert.equal(x.run("impl-single-1").phase,"running");
   await Promise.all(Array.from({length:120},()=>x.tick()));
   assert.equal(x.launches.length,1,"A third wave cannot duplicate the hosted Run");
 }finally{x.close();}
});

test("Four investigators use maximum 2 architect + 1 reviewer slots without oversubscription",()=>{
 const def=defOf([impl("root")],
  {implementer:1,reviewer:1,architect:2,planner:1},"diagnostic-pool");
 let w=newWorkflow(def,NOW);
 w=action(w,{type:"start",taskId:"root"});
 w=action(w,finished("root"));
 w=action(w,{type:"arm_diagnosis",amendmentId:"four",targetTaskId:"root",
  afterQcRunId:"next",agents:[
   {id:"architect-a",title:"Architecture one",role:"architect",model:"mock/fixed"},
   {id:"architect-b",title:"Architecture two",role:"architect",model:"mock/fixed"},
   {id:"reviewer-a",title:"Review one",role:"reviewer",model:"mock/fixed"},
   {id:"reviewer-b",title:"Review two",role:"reviewer",model:"mock/fixed"},
  ]});
 w=action(w,qc("root",1,"fail"));
 assert.equal(w.tasks.root.status,"held");
 let peakArchitect=0,peakReviewer=0,launches=0;
 const bindings=[];
 const cfg=configFor([impl("root")]);
 for(let step=0;step<75;step++){
   const active=Object.values(w.tasks).filter(t=>t.status==="running"&&
     t.spec.kind==="diagnosis");
   const architects=active.filter(t=>t.spec.role==="architect").length;
   const reviewers=active.filter(t=>t.spec.role==="reviewer").length;
   peakArchitect=Math.max(peakArchitect,architects);
   peakReviewer=Math.max(peakReviewer,reviewers);
   assert.ok(architects<=2&&reviewers<=1,"Diagnostic role quota exceeded");
   const complete=Object.values(w.tasks).filter(t=>t.spec.kind==="diagnosis");
   if(complete.length===4&&complete.every(t=>t.status==="done"))break;
   const next=planNext(w,bindings,cfg);
   if(next?.action==="start"){
     w=action(w,{type:"start",taskId:next.taskId});
     continue;
   }
   if(next?.action==="launch"){
     bindings.push({workflowId:def.id,taskId:next.taskId,seat:next.seat,
       runId:next.runId,phase:"running"});
     launches++;
     continue;
   }
   const running=Object.values(w.tasks).find(t=>
     t.status==="running"&&t.spec.kind==="diagnosis");
   if(running){
     const bound=bindings.find(x=>x.taskId===running.spec.id);
     if(!bound)throw Error("Running investigator was not admitted");
     bound.phase="settled";
     w=action(w,{type:"complete",taskId:running.spec.id});
     continue;
   }
   throw Error("Investigator deadlock: "+JSON.stringify(Object.values(w.tasks)
     .map(t=>[t.spec.id,t.status])));
 }
 const diagnostic=Object.values(w.tasks).filter(t=>t.spec.kind==="diagnosis");
 assert.equal(diagnostic.length,4);
 assert.ok(diagnostic.every(t=>t.status==="done"));
 assert.equal(launches,4);
 assert.equal(peakArchitect,2);
 assert.equal(peakReviewer,1);
 assert.equal(w.tasks["synthesis-four"].status,"ready");
 assert.equal(w.tasks.root.status,"held",
   "The human barrier must remain until synthesis and explicit approval");
});

async function cancelInFlightPlan(){
 const x=harness(defOf([impl("alpha")],roles,"cancel-planning"));
 try{
   x.act({type:"request_intervention",interventionId:"inspect",targetTaskId:"alpha",
     afterQcRunId:"next",instruction:"Analyze alpha"});
   await x.tick();
   x.act({type:"cancel_amendment",amendmentId:"inspect"});
   return x;
 }catch(error){x.close();throw error;}
}

test("A cancelled planner that outlives the last QC seals without applying its plan",async()=>{
 const x=await cancelInFlightPlan();
 try{
   await x.tick();await x.tick();
   x.settle("impl-alpha-1");await x.tick();await x.tick();
   x.settle("qc-alpha-1","qc");await x.tick();await x.tick();
   const before=x.wf();
   assert.equal(before.tasks.alpha.status,"passed");
   assert.equal(x.status().enabled,true,"Continue observing the outstanding planner");
   const planner=x.settle("plan-inspect","planning");
   await x.tick();await x.tick();
   assert.equal(x.run(planner.runId).phase,"sealed");
   assert.equal(x.run(planner.runId).evidenceRef,x.ledger.evidence(planner).ref);
   const archived=x.run(planner.runId);
   assert.deepEqual(x.registry.reserve(planner),archived);
   assert.throws(()=>x.registry.assign(planner,planner.sessionId),/already attached/);
   assert.deepEqual(x.run(planner.runId),archived);
   assert.equal(x.registry.hasUnsealedAutomatedRun("p","o","cancel-planning"),false);
   assert.deepEqual(x.wf(),before);
   assert.equal(x.status().enabled,false);
   assert.equal(x.launches.filter(j=>j.kind==="planning").length,1);
 }finally{x.close();}
});

test("A cancelled planner reuses the exact report frozen before a lost plan CAS",async()=>{
 const x=await cancelInFlightPlan();
 try{
   const planner=x.settle("plan-inspect","planning");
   const frozen=x.ledger.sealEvidence(planner,"plan",JSON.stringify(x.ledger.report(planner)));
   const before=x.wf();
   await x.tick();
   assert.equal(x.run(planner.runId).phase,"sealed");
   assert.equal(x.run(planner.runId).evidenceRef,frozen.ref);
   assert.deepEqual(x.wf(),before);
   assert.equal(x.store.wasApplied("p","o","cancel-planning","auto:complete:plan-inspect"),false);
 }finally{x.close();}
});

test("Cancellation never substitutes for a completed planner and its typed report",async()=>{
 for(const failure of ["interrupted","missing-report","missing-proof"]){
   const x=await cancelInFlightPlan();
   try{
     const b=x.run("plan-inspect");
     if(failure==="missing-proof")x.settle(b.runId,"planning");
     else x.registry.record(b,{kind:"agent_settled",sequence:1,at:Date.now(),
       text:failure==="interrupted"?"Agent interrupted":"Agent settled"});
     const engine=new AutopilotEngine(x.store,x.registry,x.ledger,{
       assertCompleted(){if(failure==="missing-proof")throw Error("No completion proof");}
     });
     await engine.tick(x.status());
     assert.equal(x.status().enabled,false);
     assert.match(x.status().status,failure==="missing-proof"?/No completion proof/:
       failure==="interrupted"?/Interrupted planner/:/structured intervention plan/);
     assert.equal(x.run(b.runId).phase,"settled");
     assert.equal(x.ledger.evidence(b),undefined);
     assert.equal(x.wf().amendments[0].status,"cancelled");
   }finally{x.close();}
 }
});

test("Cancelling an intervention before dispatch never launches its planner",async()=>{
 const x=harness(defOf([impl("alpha")]));
 try{
   x.act({type:"request_intervention",interventionId:"inspect",targetTaskId:"alpha",
     afterQcRunId:"next",instruction:"Analyze alpha"});
   x.act({type:"cancel_amendment",amendmentId:"inspect"});
   await x.tick();await x.tick();
   assert.deepEqual(x.launches.map(j=>j.runId),["impl-alpha-1"]);
 }finally{x.close();}
});

for(const cancelled of [false,true]){
 test("A sibling QC stop drains a "+(cancelled?"cancelled":"held")+" planner across restart without launching work",async()=>{
   const tasks=[impl("alpha"),impl("beta"),impl("child",[{taskId:"alpha",gate:"qc_passed"}])];
   const def={...defOf(tasks),maxQcRounds:1};
   const x=harness(def);
   try{
     x.act({type:"request_intervention",interventionId:"inspect",targetTaskId:"alpha",
       afterQcRunId:"next",instruction:"Wait for the review"});
     const until=async id=>{
       for(let i=0;i<10&&!x.run(id);i++)await x.tick();
       assert.equal(x.run(id)?.phase,"running",id);
     };
     await until("plan-inspect");
     for(const id of ["alpha","beta"]){
       await until("impl-"+id+"-1");
       x.settle("impl-"+id+"-1");
       await until("qc-"+id+"-1");
       x.settle("qc-"+id+"-1","qc",id==="alpha"?"pass":"fail");
       await x.tick();
     }
     await x.tick();
     assert.equal(x.wf().tasks.alpha.status,"held");
     assert.equal(x.wf().tasks.beta.status,"needs_human");
     const stop=x.status();
     assert.equal(stop.settling,true);
     assert.match(stop.status,/QC budget exhausted for beta/);
     if(cancelled)x.act({type:"cancel_amendment",amendmentId:"inspect"});
     x.act({type:"request_intervention",interventionId:"later",targetTaskId:"beta",
       afterQcRunId:"next",instruction:"Analyze beta on the next start"});
     const before=x.wf();
     const planner=x.settle("plan-inspect","planning");
     const reopened=new AutopilotLedger(join(x.dir,"ledger.sqlite"));
     const launches=[];
     const engine=new AutopilotEngine(x.store,x.registry,reopened,{
       async launch(j){launches.push(j.runId);throw Error("Unexpected dispatch");},
     });
     try{
       for(let i=0;i<3;i++)await engine.tick(x.status());
     }finally{await engine.stop();reopened.close();}
     assert.equal(x.run(planner.runId).phase,"sealed");
     assert.equal(x.ledger.evidence(planner).ref,x.run(planner.runId).evidenceRef);
     assert.equal(x.status().enabled,false);
     assert.equal(x.status().settling,undefined);
     assert.equal(x.status().status,stop.status);
     assert.equal(x.status().generation,stop.generation);
     assert.deepEqual(launches,[]);
     assert.equal(x.wf().amendments[1].status,"planning");
     if(cancelled)assert.deepEqual(x.wf(),before);
     else{
       assert.equal(x.wf().amendments[0].status,"activated");
       assert.equal(x.wf().tasks.alpha.status,"held");
       assert.equal(x.wf().tasks.child.status,"blocked");
       assert.equal(x.wf().tasks["diag-inspect-architect"].status,"ready");
       assert.equal(x.wf().revision,before.revision+1);
     }
   }finally{x.close();}
 });
}

test("An explicit Pause during planner report recovery fences settlement until Start",async()=>{
 const x=harness(defOf([impl("alpha")]));
 try{
   x.act({type:"request_intervention",interventionId:"inspect",targetTaskId:"alpha",
     afterQcRunId:"next",instruction:"Inspect alpha"});
   await x.tick();
   const b=x.run("plan-inspect");
   x.registry.record(b,{kind:"agent_settled",sequence:1,at:Date.now(),text:"Agent settled"});
   x.ledger.setStatus("p","o","stress",false,"Automatic stop",true);
   const before=x.wf();
   const engine=new AutopilotEngine(x.store,x.registry,x.ledger,{
     async recoverReport(planner){
       x.ledger.recordReport(planner,{kind:"plan",runId:b.runId,summary:"Investigate",at:Date.now(),
         agents:[{id:"verify",title:"Verify",role:"reviewer",model:"mock/fixed"}]});
       x.ledger.setStatus("p","o","stress",false,"Paused by operator");
     },
   });
   await engine.tick(x.status());await x.tick();
   assert.equal(x.status().status,"Paused by operator");
   assert.equal(x.run(b.runId).phase,"settled");
   assert.deepEqual(x.wf(),before);
   assert.equal(x.ledger.evidence(b),undefined);
   x.ledger.setStatus("p","o","stress",true,"Explicit start");
   await x.tick();
   assert.equal(x.run(b.runId).phase,"sealed");
   assert.equal(x.wf().amendments[0].status,"armed");
   assert.equal(x.launches.length,1);
 }finally{x.close();}
});

test("A planner waiting for host capacity cannot starve a completed implementation",async()=>{
 const x=harness(defOf([impl("alpha")]));
 try{
   await x.tick();await x.tick();
   x.act({type:"request_intervention",interventionId:"inspect",targetTaskId:"alpha",
     afterQcRunId:"next",instruction:"Analyze alpha"});
   const b=x.settle("impl-alpha-1");
   const engine=new AutopilotEngine(x.store,x.registry,x.ledger,{
     canLaunch:()=>false,
     async verify(){return {headSha:sha("alpha",1),clean:true,testsPassed:true,details:"Approved"};},
   });
   await engine.tick(x.status());
   assert.equal(x.run(b.runId).phase,"sealed");
   assert.equal(x.wf().tasks.alpha.status,"awaiting_qc");
   assert.equal(x.wf().amendments[0].status,"planning");
   await engine.tick(x.status());
   assert.match(x.status().status,/Waiting for host-wide/);
   assert.equal(x.run("plan-inspect"),undefined);
 }finally{x.close();}
});

test("A late cancelled proposal cannot replace verified QC feedback in a child prompt",async t=>{
 t.mock.timers.enable({apis:["Date"],now:Date.now()});
 const x=harness(defOf([impl("alpha"),impl("child",[{taskId:"alpha",gate:"qc_passed"}])]));
 try{
   x.act({type:"request_intervention",interventionId:"inspect",targetTaskId:"alpha",
     afterQcRunId:"next",instruction:"Examine alpha"});
   await x.tick();
   x.act({type:"cancel_amendment",amendmentId:"inspect"});
   await x.tick();await x.tick();
   x.settle("impl-alpha-1");await x.tick();await x.tick();
   x.settle("qc-alpha-1","qc");await x.tick();
   t.mock.timers.tick(20);
   x.settle("plan-inspect","planning");
   await x.tick();await x.tick();await x.tick();
   const child=x.launches.find(j=>j.runId==="impl-child-1");
   assert.ok(child);
   assert.doesNotMatch(child.prompt,/Valid investigation plan/);
   assert.match(child.prompt,/Independent QC=pass/);
 }finally{x.close();}
});

test("A writer sees its own failed checks even if upstream reports fill the feedback budget",async()=>{
 const x=harness(defOf([impl("alpha"),impl("beta"),impl("child",
   ["alpha","beta"].map(taskId=>({taskId,gate:"qc_passed"})))]));
 try{
   for(let n=0;n<28&&!x.run("impl-child-2");n++){
     await x.tick();
     for(const b of x.jobs().filter(b=>b.phase==="running")){
       if(b.seat==="implementer")x.settle(b.runId);
       else if(b.taskId==="child")x.settle(b.runId,"qc","fail");
       else{
         x.ledger.recordReport(b,{kind:"qc",runId:b.runId,verdict:"pass",at:Date.now(),
           summary:"Upstream "+b.taskId.padEnd(1991,".")});
         x.registry.record(b,{kind:"agent_settled",sequence:1,at:Date.now(),text:"Agent settled"});
       }
     }
   }
   const retry=x.launches.find(j=>j.runId==="impl-child-2");
   assert.ok(retry);
   assert.match(retry.prompt,/Independent QC=fail/);
   assert.match(retry.prompt,/Upstream/);
   assert.ok(retry.prompt.length<=16000);
 }finally{x.close();}
});

test("A cancellation during report recovery retires the planner without evaluating a withdrawn model choice",async()=>{
 const x=harness(defOf([impl("alpha")]));
 try{
   x.act({type:"request_intervention",interventionId:"inspect",targetTaskId:"alpha",
     afterQcRunId:"next",instruction:"Explore alternatives"});
   await x.tick();
   const b=x.run("plan-inspect");
   x.registry.record(b,{kind:"agent_settled",sequence:1,at:Date.now(),text:"Agent settled"});
   const engine=new AutopilotEngine(x.store,x.registry,x.ledger,{
     async recoverReport(planner){
       x.act({type:"cancel_amendment",amendmentId:"inspect"});
       x.ledger.recordReport(planner,{kind:"plan",runId:b.runId,summary:"Withdrawn",at:Date.now(),
         agents:[{id:"verify",title:"Verify",role:"reviewer",model:"mock/unconfigured"}]});
     },
   });
   await engine.tick(x.status());
   await x.tick();
   assert.equal(x.status().enabled,true,x.status().status);
   assert.equal(x.run(b.runId).phase,"sealed");
   assert.equal(x.wf().amendments[0].status,"cancelled");
   assert.equal(x.wf().definition.tasks.length,1);
   assert.equal(x.launches.length,1);
 }finally{x.close();}
});

for(const recovery of [false,true]){
 test("Cancellation before "+(recovery?"zero-input recovery":"Durable reservation")+" prevents planner dispatch",async()=>{
   const {createHostExecutor}=await import("../dist/automation/host-port.js");
   const x=harness(defOf([impl("alpha")]));
   try{
     x.act({type:"request_intervention",interventionId:"inspect",targetTaskId:"alpha",
       afterQcRunId:"next",instruction:"Investigate alpha"});
     const cancel=()=>x.act({type:"cancel_amendment",amendmentId:"inspect"});
     let sent=false;
     const port=createHostExecutor({
       host:{lifetimeSignal:new AbortController().signal},
       workflows:x.store,agents:x.registry,ledger:x.ledger,getRuntime:()=>"durable",
       getWorkspaces:()=>({async resolve({projectId,workspaceId}){
         if(recovery)cancel();
         return {project:{id:projectId},workspace:{projectId,id:workspaceId,path:x.dir}};
       }}),
       durable:{
         hasAdmissionCapacity:()=>true,
         async launch({assertAdmitted}){
           cancel(); // During model validation, before Durable reserves a new run.
           assertAdmitted();
           sent=true;
         },
         async resumeUnstarted(_b,{assertAdmitted}){assertAdmitted();sent=true;},
       },
     });
     if(recovery){
       const r={projectId:"p",orchestraWorkspaceId:"o",workspaceId:"o",workflowId:"stress",
         taskId:"alpha",runId:"plan-inspect",seat:"planner",requestId:"auto:inspect"};
       x.registry.reserve(r);
       const binding=x.registry.assign(r,"durable:"+"a".repeat(64));
       await assert.rejects(port.resumeUnstarted(binding,{...r,kind:"planning",model,prompt:"Inspect"},()=>{}),
         /cancelled/i);
       assert.deepEqual(x.run(r.runId),binding);
     }else{
       const engine=new AutopilotEngine(x.store,x.registry,x.ledger,port);
       await engine.tick(x.status());
       assert.equal(x.run("plan-inspect"),undefined);
     }
     assert.equal(sent,false);
     assert.equal(x.status().enabled,true,x.status().status);
     assert.equal(x.wf().amendments[0].status,"cancelled");
   }finally{x.close();}
 });
}

for(const fault of ["missing","interrupted","invalid"]){
 for(const delayed of [false,true]){
  test("Automatic stop drains a "+(delayed?"running":"settled")+" worker before planner reconciliation ("+fault+")",async()=>{
   const x=harness(defOf([impl("alpha"),impl("beta")]));
   try{
     x.act({type:"request_intervention",interventionId:"inspect",targetTaskId:"alpha",
       afterQcRunId:"next",instruction:"Investigate alpha"});
     for(let n=0;n<6&&!x.run("impl-beta-1");n++)await x.tick();
     x.ledger.setStatus("p","o","stress",false,"Automatic stop",true);
     const planner=x.run("plan-inspect");
     if(fault==="invalid")x.ledger.recordReport(planner,{kind:"plan",runId:planner.runId,
       summary:"Invalid model",agents:[{id:"review",title:"Review",role:"architect",model:"mock/other"}],at:Date.now()});
     x.registry.record(planner,{kind:"agent_settled",sequence:1,at:Date.now(),
       text:fault==="interrupted"?"Agent interrupted":"Agent settled"});
     x.settle("impl-alpha-1");
     if(delayed){
       await x.tick();await x.tick();
       assert.equal(x.status().settling,true);
       assert.equal(x.status().status,"Automatic stop");
     }
     x.settle("impl-beta-1");
     for(let n=0;n<5;n++)await x.tick();
     for(const task of ["alpha","beta"]){
       assert.equal(x.run("impl-"+task+"-1").phase,"sealed");
       assert.equal(x.wf().tasks[task].status,"awaiting_qc");
     }
     assert.equal(x.status().enabled,false);
     assert.equal(x.status().settling,undefined);
     assert.match(x.status().status,fault==="missing"?/structured intervention plan/:
       fault==="interrupted"?/Interrupted planner/:/unconfigured diagnosis model/);
     assert.equal(x.run(planner.runId).phase,"settled");
     assert.equal(x.wf().amendments[0].status,"planning");
     assert.equal(x.launches.length,3);
   }finally{x.close();}
  });
 }
}

test("Automatic stop seals a valid sibling planner before reporting a missing proposal",async()=>{
 const x=harness(defOf([impl("alpha"),impl("beta")],{...roles,planner:2}));
 try{
   for(const id of ["alpha","beta"]){
     x.act({type:"request_intervention",interventionId:id,targetTaskId:id,
       afterQcRunId:"next",instruction:"Investigate "+id});
     await x.tick();
   }
   x.ledger.setStatus("p","o","stress",false,"Automatic stop",true);
   x.registry.record(x.run("plan-alpha"),{kind:"agent_settled",sequence:1,at:Date.now(),text:"Agent settled"});
   await x.tick();
   assert.equal(x.status().settling,true);
   x.settle("plan-beta","planning");
   await x.tick();await x.tick();
   assert.equal(x.run("plan-alpha").phase,"settled");
   assert.equal(x.run("plan-beta").phase,"sealed");
   assert.equal(x.wf().amendments[1].status,"armed");
   assert.equal(x.status().enabled,false);
   assert.equal(x.status().settling,undefined);
   assert.match(x.status().status,/structured intervention plan/);
   assert.equal(x.launches.length,2);
 }finally{x.close();}
});

for (const fault of ["interrupted", "reportless", "missing-proof"]) {
  for (const control of ["automatic stop", "running"]) {
    test(control + " keeps a late sibling result across restart (" + fault + ")", async t => {
      const x = harness(defOf([impl("alpha"), impl("beta")]));
      t.after(() => x.close());
      for (let n = 0; n < 4; n++) await x.tick();
      const qcFault = fault === "reportless";
      if (qcFault) {
        x.settle("impl-alpha-1");
        await x.tick();
        await x.tick();
      }
      const problem = (qcFault ? "qc" : "impl") + "-alpha-1";
      x.registry.record(x.run(problem), {
        kind: "agent_settled", sequence: 1, at: Date.now(),
        text: fault === "interrupted" ? "Agent interrupted" : "Agent settled",
      });
      if (control === "automatic stop")
        x.ledger.setStatus("p", "o", "stress", false, "Automatic stop", true);
      let checks = 0;
      const port = {
        assertCompleted(b) {
          if (b.runId === problem && fault === "missing-proof") throw new MissingCompletion(b.runId,"Unconfirmed completion");
        },
        async verify(b) {
          assert.equal(b.runId, "impl-beta-1");
          checks++;
          return {headSha: sha("beta", 1), clean: true, testsPassed: true, details: "verified"};
        },
        async launch() {assert.fail("No new run allowed");},
      };
      const first = new AutopilotEngine(x.store, x.registry, x.ledger, port);
      await first.tick(x.status());
      await first.stop();
      const stopped = x.status();
      assert.equal(stopped.enabled, false);
      assert.equal(stopped.settling, true, "Keep polling the admitted sibling");
      const reopened = new AutopilotLedger(join(x.dir,"ledger.sqlite"));
      const engine = new AutopilotEngine(x.store, x.registry, reopened, port);
      t.after(async () => {await engine.stop(); reopened.close();});
      await engine.tick(x.status());
      x.settle("impl-beta-1");
      for (let i = 0; i < 4; i++) await engine.tick(x.status());
      assert.equal(x.run("impl-beta-1").phase, "sealed");
      assert.equal(x.wf().tasks.beta.status, "awaiting_qc");
      assert.equal(x.run(problem).phase, "settled");
      assert.equal(x.ledger.evidence(x.run(problem)), undefined);
      assert.equal(x.wf().tasks.alpha.status, qcFault ? "awaiting_qc" : "running");
      assert.equal(x.status().enabled, false);
      assert.equal(x.status().settling, undefined);
      assert.equal(x.status().generation, stopped.generation);
      assert.match(x.status().status, fault === "interrupted" ? /interrupted/ :
        qcFault ? /structured qc report/ : /Unconfirmed completion/);
      assert.equal(checks, 1);
    });
  }
}

test("A missing planner report closes admission but keeps watching its running writer", async t => {
  const x = harness(defOf([impl("alpha")]));
  t.after(() => x.close());
  x.act({type:"request_intervention", interventionId:"inspect", targetTaskId:"alpha",
    afterQcRunId:"next", instruction:"Review alpha"});
  for (let i=0; i<3; i++) await x.tick();
  x.registry.record(x.run("plan-inspect"), {kind:"agent_settled", sequence:1, at:Date.now(), text:"Agent settled"});
  await x.tick();
  assert.equal(x.status().enabled, false);
  assert.equal(x.status().settling, true);
  x.settle("impl-alpha-1");
  await x.tick();
  await x.tick();
  assert.equal(x.run("impl-alpha-1").phase, "sealed");
  assert.equal(x.run("plan-inspect").phase, "settled");
  assert.equal(x.wf().tasks.alpha.status, "awaiting_qc");
  assert.equal(x.wf().amendments[0].status, "planning");
  assert.equal(x.status().settling, undefined);
  assert.match(x.status().status, /structured intervention plan/);
  assert.equal(x.launches.length, 2);
});

test("An explicit Pause during a missing review check fences the next sibling", async t => {
  const x = harness(defOf([impl("alpha"),impl("beta")]));
  t.after(() => x.close());
  for(let i=0;i<4;i++) await x.tick();
  x.settle("impl-alpha-1");
  await x.tick();
  await x.tick();
  x.ledger.setStatus("p","o","stress",false,"Automatic stop",true);
  x.settle("impl-beta-1");
  x.settle("qc-alpha-1","implementation");
  const all=x.registry.listWorkflow.bind(x.registry);
  x.registry.listWorkflow=(...args)=>all(...args).sort((a,b)=>b.runId.localeCompare(a.runId));
  let checks=0;
  const engine=new AutopilotEngine(x.store,x.registry,x.ledger,{
    async recoverReport(){x.ledger.setStatus("p","o","stress",false,"Paused by operator");},
    async verify(){checks++;throw Error("Must not verify after an operator pause");},
  });
  await engine.tick(x.status());
  await engine.stop();
  assert.equal(checks,0);
  assert.equal(x.status().status,"Paused by operator");
  assert.equal(x.run("impl-beta-1").phase,"settled");
  assert.equal(x.wf().tasks.beta.status,"running");
  x.ledger.setStatus("p","o","stress",true,"Explicit Start");
  for(let i=0;i<3;i++) await x.tick();
  assert.equal(x.run("impl-beta-1").phase,"sealed");
  assert.equal(x.wf().tasks.beta.status,"awaiting_qc");
  assert.equal(x.run("qc-alpha-1").phase,"settled");
  assert.equal(x.status().enabled,false);
});

for (const planner of [true, false]) {
  test("An unexpected " + (planner ? "planner" : "worker") + " proof read error is a hard stop", async t => {
    const x = harness(defOf([impl("alpha"),impl("beta")]));
    t.after(() => x.close());
    if (planner) x.act({type:"request_intervention", interventionId:"inspect", targetTaskId:"alpha",
      afterQcRunId:"next", instruction:"Review alpha"});
    for (let i=0; i<5 && !x.run("impl-beta-1"); i++) await x.tick();
    const failed = planner ? "plan-inspect" : "impl-alpha-1";
    x.settle(failed, planner ? "planning" : "implementation");
    x.ledger.setStatus("p","o","stress",false,"Automatic stop",true);
    const engine = new AutopilotEngine(x.store,x.registry,x.ledger,{
      assertCompleted(){throw Error("Storage unavailable");},
    });
    await engine.tick(x.status());
    await engine.stop();
    assert.match(x.status().status,/Storage unavailable/);
    assert.equal(x.status().settling, undefined);
    assert.equal(x.run(failed).phase, "settled");
    assert.equal(x.run("impl-beta-1").phase, "running");
  });
}

test("A parked question cannot keep an automatic stop polling indefinitely", async t => {
  const x = harness(defOf([impl("alpha"),impl("beta")]),undefined,b=>b.taskId==="beta");
  t.after(() => x.close());
  for (let i=0; i<4; i++) await x.tick();
  x.ledger.setStatus("p","o","stress",false,"Automatic stop",true);
  x.settle("impl-alpha-1");
  await x.tick();
  await x.tick();
  assert.equal(x.run("impl-alpha-1").phase,"sealed");
  assert.equal(x.run("impl-beta-1").phase,"running");
  assert.equal(x.status().settling,undefined);
  assert.equal(x.status().enabled,false);
  assert.equal(x.status().status,"Automatic stop");
});

test("A pre-QC cascade stop can record the requested plan after restart without spending a retry", async t => {
  const def={...defOf([impl("alpha"),impl("child",[{taskId:"alpha",gate:"qc_passed"}])]),maxQcRounds:4};
  const x=harness(def,{...configFor(def.tasks),maxAttempts:4});
  t.after(()=>x.close());
  const cascade={limit:3,ceiling:4,fingerprint:"a".repeat(64)};
  for(let i=1;i<=3;i++){
    x.act({type:"start",taskId:"alpha",cascade});
    if(i===3){
      x.act({type:"request_intervention",interventionId:"inspect",targetTaskId:"alpha",
        afterQcRunId:"next",instruction:"Investigate the next review"});
      await x.tick();
      assert.equal(x.run("plan-inspect").phase,"running");
    }
    x.act({...finished("alpha",i),testsPassed:i===1});
    if(i===1)x.act(qc("alpha",1,"fail"));
  }
  await x.tick();
  const stop=x.status();
  assert.equal(stop.enabled,false);
  assert.equal(stop.settling,true);
  assert.equal(x.wf().tasks.alpha.status,"needs_human");
  x.settle("plan-inspect","planning");
  const ledger=new AutopilotLedger(join(x.dir,"ledger.sqlite"));
  const engine=new AutopilotEngine(x.store,x.registry,ledger,{async launch(){assert.fail("Unexpected launch");}});
  t.after(async()=>{await engine.stop();ledger.close();});
  for(let i=0;i<3;i++)await engine.tick(x.status());
  assert.equal(x.run("plan-inspect").phase,"sealed",x.status().status);
  assert.equal(x.status().enabled,false);
  assert.equal(x.status().status,stop.status);
  assert.equal(x.status().settling,undefined);
  assert.equal(x.wf().amendments[0].status,"armed");
  assert.equal(x.wf().amendments[0].afterQcRunId,"next");
  assert.equal(x.wf().tasks.alpha.attempts,3);
  assert.equal(x.wf().tasks.alpha.lastQc.attempt,1);
  assert.equal(x.wf().tasks.child.status,"blocked");
  assert.throws(()=>x.act({type:"start",taskId:"alpha",cascade}));
  x.act({type:"resolve_cascade",taskId:"alpha",decision:"continue"});
  x.act({type:"start",taskId:"alpha",cascade});
  x.act(finished("alpha",4));
  x.act(qc("alpha",4,"pass"));
  assert.equal(x.wf().tasks.alpha.status,"held");
  assert.equal(x.wf().amendments[0].afterQcRunId,"qc-alpha-4");
  assert.equal(x.wf().tasks.child.status,"blocked");
  assert.equal(x.wf().tasks["diag-inspect-architect"].status,"ready");
});
