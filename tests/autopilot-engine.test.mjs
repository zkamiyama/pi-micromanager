import { verificationCriteria } from "../dist/core/verification-lane.js";
import { digest } from "../dist/automation/quality.js";
import { recoveryRunId } from "../dist/automation/report-recovery.js";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkflowStore } from "../dist/core/store.js";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { AutopilotLedger, parseAutopilotConfig } from "../dist/automation/ledger.js";
import { AutopilotEngine, planNext, buildJobPrompt } from "../dist/automation/engine.js";
import { assertFinalMergeSources } from "../dist/automation/host-port.js";

const sha="a".repeat(40);
const definition={id:"wf",title:"Implement API",maxQcRounds:3,
  maxParallelByRole:{implementer:2,reviewer:2,architect:2,planner:1},
  tasks:[{id:"api",title:"Build an API endpoint",kind:"implementation",role:"implementer",dependsOn:[]}]};
const profile={provider:"test-provider",model:"test-model",effort:"low"};
const config={
  workspaces:{api:"linked-wt-api"},
  models:{implementer:profile,qc:profile,architect:profile,planner:profile},
  test:{execution:"trusted-host",file:"node",args:["--test"],timeoutMs:30000},maxAttempts:3,
};
function setup(workflowDefinition=definition,settings=config,verifyLane){
  const dir=mkdtempSync(join(tmpdir(),"pi-mm-auto-"));
  const store=new WorkflowStore(join(dir,"workflow.sqlite"));
  const registry=new AgentRegistry(join(dir,"runs.sqlite"));
  const ledger=new AutopilotLedger(join(dir,"auto.sqlite"));
  store.create("project","orchestra",workflowDefinition);
  ledger.save("project","orchestra","wf",settings);
  ledger.setStatus("project","orchestra","wf",true,"running");
  const launches=[];
  let verifyResult={headSha:sha,clean:true,testsPassed:true,details:"unit fake checked"};
  const engine=new AutopilotEngine(store,registry,ledger,{
    verifyLane,
    ...(settings.recovery ? { assertCompleted(b){assert.equal(b.phase,"settled");} } : {}),
    async launch(job){
      launches.push(job);
      const reservation={projectId:job.projectId,orchestraWorkspaceId:job.orchestraWorkspaceId,
        workflowId:job.workflowId,taskId:job.taskId,runId:job.runId,
        workspaceId:job.workspaceId,seat:job.seat,requestId:"auto:"+job.runId};
      registry.reserve(reservation);
      const session=settings.recovery ? "durable:"+digest(JSON.stringify([
        job.projectId,job.orchestraWorkspaceId,job.workflowId,job.runId,
      ])) : "session-"+job.runId;
      return registry.update(registry.assign(reservation,session),"running",profile);
    },
    async verify(){return verifyResult;},
    async checkSnapshot(_binding,expectedSha){
      if(verifyResult.headSha!==expectedSha||!verifyResult.clean)
        throw new Error("Frozen QC snapshot changed");
    },
  });
  const status=()=>ledger.get("project","orchestra","wf");
  const wf=()=>store.get("project","orchestra","wf");
  const run=(id)=>registry.getRun("project","orchestra","wf",id);
  const settled=(id,aborted=false)=>{
    const binding=run(id);
    registry.record(binding,{kind:"agent_settled",sequence:1,at:Date.now(),
      text:aborted?"Agent interrupted":"Agent settled"});
    return run(id);
  };
  return {dir,store,registry,ledger,engine,launches,status,wf,run,settled,
    setVerification(value){verifyResult=value;},
    async tick(){await engine.tick(status());},
    close(){ledger.close();registry.close();store.close();rmSync(dir,{recursive:true,force:true});}};
}
test("Autopilot config requires explicit profiles, unique worktrees and safe argv",()=>{
  assert.equal(parseAutopilotConfig(config).maxAttempts,3);
  assert.throws(()=>parseAutopilotConfig({...config,workspaces:{a:"same",b:"same"}}),/distinct/);
  assert.throws(()=>parseAutopilotConfig({...config,test:{execution:"trusted-host",file:"",args:[]}}),/bounded/);
  assert.throws(()=>parseAutopilotConfig({...config,maxAttempts:Infinity}),/budget/);
  assert.throws(()=>parseAutopilotConfig({...config,test:{execution:"trusted-host",file:"node",args:["a"],timeoutMs:999999}}),/timeout/);
});
test("Real transition chain: ready -> implementation -> verified QC -> passed, no implicit integration",async()=>{
  const x=setup();
  try{
    assert.deepEqual(planNext(x.wf(),[],config),{action:"start",taskId:"api"});
    await x.tick();
    assert.equal(x.wf().tasks.api.status,"running");
    await x.tick();
    assert.equal(x.launches.length,1);
    assert.equal(x.launches[0].kind,"implementation");
    assert.equal(x.launches[0].workspaceId,"linked-wt-api");
    assert.ok(x.launches[0].prompt.includes("COMMIT all intended changes"));
    await x.tick();
    assert.equal(x.launches.length,1); // no duplicate sessions
    x.settled("impl-api-1");
    await x.tick();
    assert.equal(x.wf().tasks.api.status,"awaiting_qc");
    assert.equal(x.wf().tasks.api.pendingWork.headSha,sha);
    assert.equal(x.run("impl-api-1").phase,"sealed");
    await x.tick();
    assert.equal(x.launches.length,2);
    assert.equal(x.launches[1].kind,"qc");
    assert.equal(x.launches[1].headSha,sha);
    const qc=x.settled("qc-api-1");
    x.ledger.recordReport(qc,{kind:"qc",runId:"qc-api-1",verdict:"pass",
      summary:"Tests and contract reviewed",at:Date.now()});
    await x.tick();
    assert.equal(x.wf().tasks.api.status,"passed");
    assert.equal(x.wf().tasks.api.qcRounds,1);
    assert.equal(x.run("qc-api-1").phase,"sealed");
    assert.ok(x.ledger.evidence(qc).ref.startsWith("sha256:"));
    assert.equal(x.wf().tasks.api.status==="integrated",false);
  }finally{x.close();}
});
test("Unreported QC pauses instead of treating agent_settled as success",async()=>{
  const x=setup();
  try{
    await x.tick();await x.tick();
    x.settled("impl-api-1");await x.tick();await x.tick();
    x.settled("qc-api-1");await x.tick();
    assert.equal(x.status().enabled,false);
    assert.match(x.status().status,/structured qc report/);
    assert.equal(x.wf().tasks.api.status,"awaiting_qc");
    assert.equal(x.run("qc-api-1").phase,"settled");
  }finally{x.close();}
});
test("Host test failure forces QC fail regardless of model's PASS",async()=>{
  const x=setup();
  try{
    await x.tick();await x.tick();x.settled("impl-api-1");await x.tick();await x.tick();
    const qc=x.settled("qc-api-1");
    x.ledger.recordReport(qc,{kind:"qc",runId:"qc-api-1",
      verdict:"pass",summary:"Looked good",at:Date.now()});
    x.setVerification({headSha:sha,clean:true,testsPassed:false,details:"exit=1"});
    await x.tick();
    assert.equal(x.wf().tasks.api.lastQc.verdict,"fail");
    assert.equal(x.wf().tasks.api.status,"ready");
  }finally{x.close();}
});
test("QC snapshot mismatch never finalizes an agent PASS",async()=>{
  const x=setup();
  try{
    await x.tick();await x.tick();x.settled("impl-api-1");await x.tick();await x.tick();
    const qc=x.settled("qc-api-1");
    x.ledger.recordReport(qc,{kind:"qc",runId:"qc-api-1",verdict:"pass",
      summary:"Reviewed",at:Date.now()});
    x.setVerification({headSha:"b".repeat(40),clean:true,testsPassed:true,details:""});
    await x.tick();
    assert.equal(x.status().enabled,false);
    assert.equal(x.wf().tasks.api.status,"awaiting_qc");
  }finally{x.close();}
});
test("A human QC hold is preserved after automated QC finalization",async()=>{
  const x=setup();
  try{
    await x.tick();
    const w=x.wf();
    x.store.act("project","orchestra","wf",w.revision,"human-hold",{
      type:"request_intervention",interventionId:"human-hold",
      targetTaskId:"api",afterQcRunId:"next",instruction:"Stop and inspect alternatives",
    });
    for(let i=0;i<6&&!x.run("impl-api-1");i++)await x.tick();
    assert.ok(x.run("impl-api-1"),"The implementation Run is launched after the planner reservation");
    assert.ok(x.run("plan-human-hold"),"Sol's separate planning Run was launched");
    x.settled("impl-api-1");
    await x.tick();await x.tick();
    const qc=x.settled("qc-api-1");
    x.ledger.recordReport(qc,{kind:"qc",runId:"qc-api-1",verdict:"fail",
      summary:"Contract mismatch",at:Date.now()});
    await x.tick();
    assert.equal(x.wf().tasks.api.status,"held");
    assert.equal(x.wf().amendments[0].status,"planning");
    await x.tick();
    assert.equal(x.launches.filter(t=>t.kind==="implementation").length,1);
  }finally{x.close();}
});
test("Crash between authoritative transition and seal can safely complete without a new Run",async()=>{
  const x=setup();
  try{
    await x.tick();await x.tick();
    const b=x.settled("impl-api-1");
    const evidence=x.ledger.sealEvidence(b,"implementation","implementation "+sha+" unit fake checked");
    const w=x.wf();
    x.store.act("project","orchestra","wf",w.revision,"auto:complete:impl-api-1",{
      type:"implementation_finished",taskId:"api",headSha:sha,
      criteriaRevision:0,testsPassed:true,
    });
    await x.tick();
    assert.equal(x.run("impl-api-1").phase,"sealed");
    assert.equal(x.run("impl-api-1").evidenceRef,evidence.ref);
    assert.equal(x.launches.length,1);
  }finally{x.close();}
});
test("Manual Run is never silently adopted by Autopilot",async()=>{
  const x=setup();
  try{
    await x.tick();
    const reservation={projectId:"project",orchestraWorkspaceId:"orchestra",
      workflowId:"wf",taskId:"api",runId:"impl-api-1",workspaceId:"linked-wt-api",
      seat:"implementer",requestId:"manual-1"};
    x.registry.reserve(reservation);
    x.registry.assign(reservation,"manual-session");
    x.registry.update(x.registry.get("project","orchestra","manual-session"),"running");
    await x.tick();
    assert.equal(x.status().enabled,false);
    assert.match(x.status().status,/manually owned Run/);
    assert.equal(x.launches.length,0);
  }finally{x.close();}
});

test("Sol typed planning → parallel independent diagnoses → synthesis never auto-resumes held Task",async()=>{
  const x=setup();
  try{
    await x.tick(); // Admit implementation Task (no Pi Session yet)
    let workflow=x.wf();
    x.store.act("project","orchestra","wf",workflow.revision,"human-request",{
      type:"request_intervention",interventionId:"human-hold",
      targetTaskId:"api",afterQcRunId:"next",
      instruction:"After next QC, run independent failure diagnoses",
    });
    await x.tick();
    assert.equal(x.launches[0].kind,"planning");
    const planner=x.settled("plan-human-hold");
    x.ledger.recordReport(planner,{kind:"plan",runId:"plan-human-hold",
      summary:"Independently inspect the API failure",
      agents:[
        {id:"astra",title:"Root cause",role:"architect",model:"test-provider/test-model"},
        {id:"opus",title:"Alternative approach",role:"reviewer",model:"test-provider/test-model"},
      ],at:Date.now()});
    await x.tick();
    assert.equal(x.wf().amendments[0].status,"armed");
    assert.equal(x.run("plan-human-hold").phase,"sealed");
    await x.tick();
    assert.ok(x.run("impl-api-1"));
    x.settled("impl-api-1");
    await x.tick();await x.tick();
    const qc=x.settled("qc-api-1");
    x.ledger.recordReport(qc,{kind:"qc",runId:"qc-api-1",verdict:"fail",
      summary:"API contract mismatch",at:Date.now()});
    await x.tick();
    assert.equal(x.wf().tasks.api.status,"held");
    assert.equal(x.wf().amendments[0].status,"activated");
    assert.equal(x.wf().tasks["diag-human-hold-astra"].status,"ready");
    assert.equal(x.wf().tasks["diag-human-hold-opus"].status,"ready");
    for(let i=0;i<6&&(!x.run("task-diag-human-hold-astra-1")||
        !x.run("task-diag-human-hold-opus-1"));i++)await x.tick();
    assert.ok(x.run("task-diag-human-hold-astra-1"));
    assert.ok(x.run("task-diag-human-hold-opus-1"));
    assert.equal(x.launches.find(j=>j.taskId==="diag-human-hold-astra").workspaceId,"linked-wt-api");
    assert.equal(x.launches.find(j=>j.taskId==="diag-human-hold-opus").headSha,sha);
    for(const [runId,summary] of [
      ["task-diag-human-hold-astra-1","Root cause: contract typo"],
      ["task-diag-human-hold-opus-1","Use a compatibility adapter"],
    ]){
      const binding=x.settled(runId);
      x.ledger.recordReport(binding,{kind:"task",runId,summary,at:Date.now()});
      await x.tick();
    }
    for(let i=0;i<5&&!x.run("task-synthesis-human-hold-1");i++)await x.tick();
    assert.ok(x.run("task-synthesis-human-hold-1"));
    const synthesisJob=x.launches.find(j=>j.kind==="synthesis");
    assert.match(synthesisJob.prompt,/Root cause: contract typo/);
    assert.match(synthesisJob.prompt,/compatibility adapter/);
    const synthesis=x.settled("task-synthesis-human-hold-1");
    x.ledger.recordReport(synthesis,{kind:"task",runId:synthesis.runId,
      summary:"Use the compatibility adapter",at:Date.now()});
    await x.tick();await x.tick();
    assert.equal(x.wf().tasks.api.status,"held");
    assert.equal(x.status().enabled,false);
    assert.match(x.status().status,/Awaiting human resume/);
    const held=x.wf();
    assert.equal(held.amendments[0].afterQcRunId,"qc-api-1");
    x.store.act("project","orchestra","wf",held.revision,"approved-rework",
      {type:"resume_after_diagnosis",amendmentId:"human-hold",decision:"rework"});
    x.ledger.setStatus("project","orchestra","wf",true,"Approved retry");
    await x.tick();await x.tick();
    const retry=x.launches.find(j=>j.runId==="impl-api-2");
    assert.match(retry.prompt,/Use the compatibility adapter/);
    assert.doesNotMatch(retry.prompt,/Root cause: contract typo/);
    assert.equal(x.ledger.launchFor(x.run(retry.runId)).prompt,retry.prompt);
  }finally{x.close();}
});
test("Unconfigured Sol plan models fail closed without creating diagnosis Tasks",async()=>{
  const x=setup();
  try{
    await x.tick();
    const workflow=x.wf();
    x.store.act("project","orchestra","wf",workflow.revision,"human-request",{
      type:"request_intervention",interventionId:"human-hold",targetTaskId:"api",
      afterQcRunId:"next",instruction:"Compare approaches",
    });
    await x.tick();
    const planner=x.settled("plan-human-hold");
    x.ledger.recordReport(planner,{kind:"plan",runId:planner.runId,
      summary:"Try an unsupported diagnosis model",
      agents:[{id:"unsupported",title:"Unknown model",role:"architect",model:"other/unapproved"}],
      at:Date.now()});
    await x.tick();
    assert.equal(x.status().enabled,false);
    assert.match(x.status().status,/unconfigured diagnosis model/);
    assert.equal(x.wf().amendments[0].status,"planning");
    assert.equal(x.wf().definition.tasks.length,1);
  }finally{x.close();}
});

test("A failed QC becomes bounded evidence without resetting the writer",async()=>{
  const x=setup();
  try{
    await x.tick();await x.tick();
    x.settled("impl-api-1");await x.tick();await x.tick();
    const qc=x.settled("qc-api-1");
    x.ledger.recordReport(qc,{kind:"qc",runId:qc.runId,verdict:"fail",
      summary:"Contract header missing in response",at:Date.now()});
    await x.tick();
    assert.equal(x.wf().tasks.api.status,"ready");
    await x.tick();await x.tick();
    const rerun=x.launches.find(j=>j.runId==="impl-api-2");
    assert.ok(rerun,"New Run starts with next attempt identity");
    assert.match(rerun.prompt,/Contract header missing in response/);
    assert.match(rerun.prompt,/every subcase/);
    assert.equal(rerun.dialogue.attempt,2);
    assert.equal(rerun.dialogue.scope,x.launches[0].dialogue.scope);
    assert.match(rerun.prompt,/Prior evidence\/QC feedback/);
    x.settled("impl-api-2");await x.tick();await x.tick();
    assert.equal(x.launches.at(-1).dialogue.attempt,2);
    const qc2=x.settled("qc-api-2");
    x.ledger.recordReport(qc2,{kind:"qc",runId:qc2.runId,verdict:"fail",
      summary:"Contract header missing in response",at:Date.now()});
    await x.tick();await x.tick();await x.tick();
    assert.equal(x.launches.at(-1).runId,"impl-api-3");
    assert.equal(x.launches.at(-1).dialogue.reset,undefined);
    x.settled("impl-api-3");await x.tick();await x.tick();
    assert.equal(x.launches.at(-1).runId,"qc-api-3");
    assert.equal(x.launches.at(-1).dialogue.reset,true);
  }finally{x.close();}
});
test("The configured reviewer capacity also limits auto QC Sessions",()=>{
  const x=setup();
  try{
    const wf=structuredClone(x.wf());
    const task=structuredClone(wf.tasks.api);
    task.spec.id="other";task.spec.title="Another independent Task";
    wf.tasks.other=task;
    wf.definition.tasks.push(task.spec);
    for(const current of [wf.tasks.api,wf.tasks.other]){
      current.status="awaiting_qc";
      current.attempts=1;
      current.pendingWork={headSha:sha,criteriaRevision:0,attempt:1};
    }
    wf.definition.maxParallelByRole.reviewer=1;
    const busy=[{seat:"qc",workflowId:"wf",runId:"qc-api-1",phase:"running"}];
    assert.equal(planNext(wf,busy,{...config,workspaces:{...config.workspaces,other:"wt-other"}}),
      undefined);
  }finally{x.close();}
});

test("Dependent writer carries the exact already-QC-passed upstream commit",async()=>{
  const def=structuredClone(definition);
  def.tasks.push({id:"ui",title:"Implement UI integration",kind:"implementation",
    role:"implementer",dependsOn:[{taskId:"api",gate:"qc_passed"}]});
  const settings={...config,workspaces:{api:"linked-wt-api",ui:"linked-wt-ui"}};
  const x=setup(def,settings);
  try{
    await x.tick();await x.tick();
    assert.equal(x.wf().tasks.ui.status,"blocked");
    x.settled("impl-api-1");await x.tick();await x.tick();
    const qc=x.settled("qc-api-1");
    x.ledger.recordReport(qc,{kind:"qc",runId:qc.runId,verdict:"pass",
      summary:"API verified",at:Date.now()});
    await x.tick();
    assert.equal(x.wf().tasks.api.status,"passed");
    assert.equal(x.wf().tasks.ui.status,"ready");
    await x.tick();await x.tick();
    const child=x.launches.find(j=>j.taskId==="ui");
    assert.ok(child,"DAG admits a dependent implementation only after parent QC");
    assert.deepEqual(child.requiredAncestors,[sha]);
    assert.equal(child.workspaceId,"linked-wt-ui");
  }finally{x.close();}
});

test("Implementation and QC prompts include the same explicit acceptance contract",()=>{
  const x=setup();
  try{
    const workflow=x.wf();
    const task=structuredClone(workflow.tasks.api);
    task.spec.description="Expose the endpoint without breaking old clients";
    task.spec.acceptanceCriteria=["HTTP 200 for valid requests","Reject invalid tokens"];
    task.pendingWork={headSha:sha,attempt:1,criteriaRevision:0};
    const impl=buildJobPrompt(workflow,task,"implementation");
    const qc=buildJobPrompt(workflow,task,"qc");
    for(const text of [impl,qc]){
      assert.match(text,/HTTP 200 for valid requests/);
      assert.match(text,/Reject invalid tokens/);
      assert.match(text,/without breaking old clients/);
    }
    assert.match(qc,new RegExp(sha));
  }finally{x.close();}
});

test("Shutdown waits for in-flight verification and cannot commit a Task after stop",async()=>{
  const x=setup();
  try{
    await x.tick();await x.tick();
    x.settled("impl-api-1");
    let release;
    const verification=new Promise(resolve=>{release=resolve;});
    x.setVerification(verification);
    const running=x.tick();
    let drained=false;
    const stopped=x.engine.stop().then(()=>{drained=true;});
    await Promise.resolve();
    assert.equal(drained,false,"Stop must await the host verifier before closing SQLite");
    release({headSha:sha,clean:true,testsPassed:true,details:"completed during stop"});
    await Promise.all([running,stopped]);
    assert.equal(drained,true);
    assert.equal(x.wf().tasks.api.status,"running",
      "In-flight verification may settle, but no authoritative transition is committed after stop");
    assert.equal(x.run("impl-api-1").phase,"settled",
      "Durably settled Run can be recovered at next startup");
    await x.tick();
    assert.equal(x.wf().tasks.api.status,"running","Stopped runner rejects further ticks");
  }finally{x.close();}
});

test("Human QC intervention arriving during async host verification wins over stale automatic CAS",async()=>{
  const x=setup();
  try{
    await x.tick();await x.tick();
    x.settled("impl-api-1");
    let release;
    const pending=new Promise(resolve=>{release=resolve;});
    x.setVerification(pending);
    const checking=x.tick(); // host verification now suspends on the unsettled Promise
    await new Promise(resolve=>setImmediate(resolve));
    const before=x.wf();
    x.store.act("project","orchestra","wf",before.revision,"racing-human-hold",{
      type:"request_intervention",interventionId:"racing-hold",targetTaskId:"api",
      afterQcRunId:"next",instruction:"Investigate after the next independent QC",
    });
    release({headSha:sha,clean:true,testsPassed:true,details:"host checked snapshot"});
    await checking;
    assert.equal(x.status().enabled,true,"Revision conflict is retried rather than bypassing the human hold");
    assert.equal(x.wf().tasks.api.status,"running");
    x.setVerification({headSha:sha,clean:true,testsPassed:true,details:"host checked snapshot"});
    for(let i=0;i<8&&x.wf().tasks.api.status!=="awaiting_qc";i++)await x.tick();
    assert.equal(x.wf().tasks.api.status,"awaiting_qc");
    for(let i=0;i<8&&!x.run("qc-api-1");i++)await x.tick();
    const qc=x.settled("qc-api-1");
    x.ledger.recordReport(qc,{kind:"qc",runId:"qc-api-1",verdict:"pass",
      summary:"Actual code passed independent checks",at:Date.now()});
    for(let i=0;i<6&&x.wf().tasks.api.status!=="held";i++)await x.tick();
    assert.equal(x.wf().tasks.api.status,"held");
    assert.equal(x.wf().amendments[0].status,"planning");
    assert.equal(x.wf().tasks.api.lastQc.verdict,"pass");
    assert.equal(x.wf().tasks.api.qcRounds,1);
    assert.ok(x.launches.some(j=>j.kind==="planning"),
      "Sol planning may continue but cannot void the held QC evidence");
  }finally{x.close();}
});

test("Audit G02: per-Task implementer override never changes the QC model",async()=>{
  const task={...definition.tasks[0],model:"special/implementation"};
  const def={...definition,tasks:[task]};
  const qcModel={provider:"independent",model:"reviewer-1",effort:"high"};
  const x=setup(def,{...config,models:{...config.models,qc:qcModel}});
  try{
    await x.tick();await x.tick();
    assert.equal(x.launches[0].model.provider,"special");
    x.settled("impl-api-1");await x.tick();await x.tick();
    const qc=x.launches.find(job=>job.kind==="qc");
    assert.deepEqual(qc.model,qcModel);
  }finally{x.close();}
});
test("Audit F18: final QC includes later source acceptance criteria without truncation",()=>{
  const x=setup();
  try{
    const w=structuredClone(x.wf());
    for(let i=1;i<=3;i++){
      const id="source-"+i;
      const spec={id,title:"Feature "+i,kind:"implementation",role:"implementer",
        description:"x".repeat(3500),acceptanceCriteria:["ACCEPTANCE-MARKER-"+i],
        dependsOn:[]};
      w.tasks[id]={spec,status:"passed",attempts:1,qcRounds:1,
        lastQc:{runId:"qc-"+id+"-1",verdict:"pass",
          headSha:sha,criteriaRevision:0,attempt:1}};
    }
    const spec={id:"mm-final-integration",title:"Final",kind:"implementation",
      role:"implementer",systemPurpose:"final-integration",dependsOn:[]};
    const task={spec,status:"awaiting_qc",attempts:1,qcRounds:0,
      pendingWork:{headSha:sha,attempt:1,criteriaRevision:0}};
    const prompt=buildJobPrompt(w,task,"qc");
    assert.match(prompt,/ACCEPTANCE-MARKER-1/);
    assert.match(prompt,/ACCEPTANCE-MARKER-3/);
    assert.ok(prompt.length<16000);
  }finally{x.close();}
});

test("Audit F08: CAS conflict reuses persisted host verification, not a second test outcome",async()=>{
  const x=setup();
  try{
    await x.tick();await x.tick();
    x.settled("impl-api-1");
    let release;
    const verification=new Promise(resolve=>{release=resolve;});
    x.setVerification(verification);
    const checking=x.tick();
    await new Promise(resolve=>setImmediate(resolve));
    const before=x.wf();
    x.store.act("project","orchestra","wf",before.revision,"human-hold",{
      type:"request_intervention",interventionId:"human-hold",
      targetTaskId:"api",afterQcRunId:"next",instruction:"Review after QC",
    });
    release({headSha:sha,clean:true,testsPassed:true,
      details:"stdoutSha256=first-deterministic-capture"});
    await checking;
    assert.equal(x.status().enabled,true);
    assert.equal(x.wf().tasks.api.status,"running");
    x.setVerification({headSha:sha,clean:true,testsPassed:false,
      details:"stdoutSha256=changed-on-a-second-run"});
    for(let i=0;i<10&&x.wf().tasks.api.status!=="awaiting_qc";i++)await x.tick();
    assert.equal(x.status().enabled,true);
    assert.equal(x.wf().tasks.api.status,"awaiting_qc");
    assert.equal(x.wf().tasks.api.pendingWork.headSha,sha);
    assert.match(x.ledger.evidence(x.run("impl-api-1")).text,
      /first-deterministic-capture/);
  }finally{x.close();}
});

test("Audit F18: paged final-QC prompt keeps source contracts retrievable beyond text budget",()=>{
 const def={...definition,id:"paging-wf",tasks:Array.from({length:8},(_,i)=>({
   id:"source-"+i,title:"Source "+i,kind:"implementation",role:"implementer",
   description:"D".repeat(3900),acceptanceCriteria:["Acceptance "+i],dependsOn:[],
 }))};
 const x=setup();
 try{
  const w=structuredClone(x.wf());
  w.tasks=Object.fromEntries(def.tasks.map(t=>[t.id,{
    spec:t,status:"passed",attempts:1,qcRounds:1,
    lastQc:{runId:"qc-"+t.id+"-1",headSha:sha,
      criteriaRevision:0,attempt:1,verdict:"pass"},
  }]));
  w.tasks["mm-final-integration"]={
    spec:{id:"mm-final-integration",title:"Final",kind:"implementation",
      role:"implementer",systemPurpose:"final-integration",dependsOn:[]},
    status:"awaiting_qc",attempts:1,qcRounds:0,
    pendingWork:{headSha:sha,criteriaRevision:0,attempt:1},
  };
  assert.throws(()=>buildJobPrompt(w,w.tasks["mm-final-integration"],"qc"),/Unsafe automatic prompt length/);
  const prompt=buildJobPrompt(w,w.tasks["mm-final-integration"],"qc",[],true);
  assert.ok(prompt.length<16000);
  assert.match(prompt,/mm_final_qc_contract/);
  assert.match(prompt,/index 0 through 7/);
 }finally{x.close();}
});

test("G06: per-workflow admission quota limits new sessions without stranding running tasks",()=>{
 const x=setup();
 try{
  const w=structuredClone(x.wf());
  const t=structuredClone(w.tasks.api);t.spec.id="other";t.spec.title="Other";
  w.tasks.other=t;w.definition.tasks.push(t.spec);
  const capped={...config,workspaces:{api:"wt-api",other:"wt-other"},
    maxConcurrentRuns:1};
  assert.deepEqual(planNext(w,[],capped),{action:"start",taskId:"api"});
  w.tasks.api.status="running";w.tasks.api.attempts=1;
  assert.deepEqual(planNext(w,[],capped),{
    action:"launch",taskId:"api",kind:"implementation",
    runId:"impl-api-1",seat:"implementer"});
  assert.equal(planNext(w,[{workflowId:"wf",seat:"implementer",runId:"impl-api-1",
    phase:"running",taskId:"api"}],capped),undefined);
 }finally{x.close();}
});
test("G06: configured runtime and managed Worktree budgets are finite",()=>{
 for(const [field,value] of [["maxConcurrentRuns",0],["maxConcurrentRuns",33],
    ["maxManagedWorktrees",0],["maxManagedWorktrees",65]]){
  assert.throws(()=>parseAutopilotConfig({...config,[field]:value}),/must be/);
 }
 assert.equal(parseAutopilotConfig({...config,maxConcurrentRuns:2,
   maxManagedWorktrees:16}).maxConcurrentRuns,2);
});

test('#92 final integration freezes merger allowlist separately from pre-existing ancestry requirements',async()=>{
 const x=setup(definition,{...config,finalization:{workspaceId:'linked-wt-final',autoMerge:false},
  publication:{remote:'origin',baseBranch:'test-base',draft:true}});
 try{
  for(let i=0;i<3&&!x.run('impl-api-1');i++)await x.tick();
  x.settled('impl-api-1');await x.tick();
  for(let i=0;i<3&&!x.run('qc-api-1');i++)await x.tick();
  const qc=x.run('qc-api-1');
  x.ledger.recordReport(qc,{kind:'qc',runId:qc.runId,verdict:'pass',summary:'Synthetic exact source accepted',at:Date.now()});
  x.settled('qc-api-1');
  for(let i=0;i<10&&!x.launches.some(j=>j.runId==='impl-mm-final-integration-1');i++)await x.tick();
  const final=x.launches.find(j=>j.runId==='impl-mm-final-integration-1');
  assert.ok(final,'The engine must actually dispatch the final worker');
  assert.deepEqual(final.allowedMergeShas,[sha],
    'The sandbox cannot access Git metadata; only the broker may merge these frozen QC SHAs');
  assert.deepEqual(final.requiredAncestors??[],[],
    'Sources need not be ancestors before the worker has integrated them');
  assert.deepEqual(x.ledger.launchFor(x.run(final.runId)).allowedMergeShas,[sha]);
 }finally{x.close();}
});

test('final integration after diagnosis merges only the approved implementation', async () => {
  const x = setup(definition, {
    ...config, finalization: { workspaceId: 'linked-wt-final', autoMerge: false },
    publication: { remote: 'origin', baseBranch: 'test-base', draft: true },
  });
  const act = command => x.store.act('project', 'orchestra', 'wf', x.wf().revision, command.type, command);
  try {
    act({ type: 'arm_diagnosis', amendmentId: 'review', targetTaskId: 'api', afterQcRunId: 'next',
      agents: [{ id: 'risk', title: 'Check risk', role: 'architect', model: 'test-provider/test-model' }] });
    await finishFirstQc(x, 'pass');
    for (const runId of ['task-diag-review-risk-1', 'task-synthesis-review-1']) {
      for (let i = 0; i < 5 && !x.run(runId); i++) await x.tick();
      x.ledger.recordReport(x.settled(runId), { kind: 'task', runId, summary: 'Review complete', at: Date.now() });
      await x.tick();
    }
    await x.tick();
    assert.equal(x.wf().tasks.api.status, 'held');
    assert.equal(x.wf().tasks['mm-final-integration'], undefined);
    act({ type: 'resume_after_diagnosis', amendmentId: 'review', decision: 'accept_pass' });
    x.ledger.setStatus('project', 'orchestra', 'wf', true, 'Resumed');
    for (let i = 0; i < 4 && !x.run('impl-mm-final-integration-1'); i++) await x.tick();
    const job = x.launches.find(j => j.taskId === 'mm-final-integration');
    assert.ok(job, x.status().status);
    assert.deepEqual(job.allowedMergeShas, [sha]);
    assert.match(job.prompt, /Dependencies: 1 source contract /);
    assert.doesNotThrow(() => assertFinalMergeSources(job, x.wf()));

    for (const id of ['diag-review-risk', 'synthesis-review']) {
      const changed = x.wf();
      changed.tasks[id].status = 'running';
      assert.throws(() => assertFinalMergeSources(job, changed));
      delete changed.tasks[id];
      assert.throws(() => assertFinalMergeSources(job, changed));
    }
    const malformed = x.wf();
    const edges = malformed.tasks[job.taskId].spec.dependsOn;
    edges.find(d => d.taskId === 'diag-review-risk').gate = 'qc_passed';
    assert.throws(() => assertFinalMergeSources(job, malformed));
    assert.throws(() => assertFinalMergeSources({ ...job, allowedMergeShas: [sha, sha] }, x.wf()));
  } finally { x.close(); }
});

const autoPolicy={afterFailures:1,maxModelRequests:12,maxToolCalls:30,maxDurationMs:60000,maxOutputTokens:1024};
const autoSettings={...config,runtime:'durable',automaticDiagnosis:autoPolicy};
async function finishFirstQc(x,verdict='fail'){
 await x.tick();await x.tick();x.settled('impl-api-1');await x.tick();await x.tick();
 const b=x.settled('qc-api-1');x.ledger.recordReport(b,{kind:'qc',runId:b.runId,verdict,summary:'Bounded synthetic QC',at:Date.now()});
 await x.tick();
}
test('ADR19 actual engine atomically starts finite readonly diagnosis on explicit QC failure and never resumes automatically',async()=>{
 const x=setup(definition,autoSettings);
 try{
  await finishFirstQc(x);assert.equal(x.wf().tasks.api.status,'held');assert.equal(x.run('qc-api-1').phase,'sealed');
  const episode=x.wf().amendments[0];
  for(let i=0;i<8;i++)await x.tick();
  const jobs=x.launches.filter(j=>j.kind==='diagnosis');assert.equal(jobs.length,2);
  assert.equal(jobs[0].headSha,sha);assert.equal(jobs[1].headSha,sha);
  assert.notEqual(jobs[0].runId,jobs[1].runId);
  assert.ok(jobs.every(j=>j.diagnosticBudget.episodeId===episode.id&&j.diagnosticBudget.maxModelRequests===4));
  assert.equal(x.launches.filter(j=>j.kind==='implementation').length,1);
  for(const j of jobs){const b=x.settled(j.runId);x.ledger.recordReport(b,{kind:'task',runId:b.runId,summary:'Independent frozen evidence',at:Date.now()});}
  for(let i=0;i<8;i++)await x.tick();
  const synthesis=x.launches.find(j=>j.kind==='synthesis');assert.ok(synthesis);
  assert.equal(synthesis.diagnosticBudget.deadline,jobs[0].diagnosticBudget.deadline);
  const b=x.settled(synthesis.runId);x.ledger.recordReport(b,{kind:'task',runId:b.runId,summary:'Propose manual corrections only',at:Date.now()});
  for(let i=0;i<5;i++)await x.tick();
  assert.equal(x.status().enabled,false);assert.match(x.status().status,/human resume/);
  assert.equal(x.wf().tasks.api.status,'held');assert.equal(x.launches.filter(j=>j.kind==='implementation').length,1);
  const w=x.wf(),resume={type:'resume_after_diagnosis',amendmentId:episode.id,decision:'rework'};
  const result=x.store.act('project','orchestra','wf',w.revision,'approved-resume',resume);
  assert.equal(x.store.act('project','orchestra','wf',w.revision,'approved-resume',resume).revision,result.revision);
  x.ledger.setStatus('project','orchestra','wf',true,'Approved retry');await x.tick();await x.tick();
  assert.equal(x.launches.filter(j=>j.kind==='implementation').length,2);
  assert.equal(x.wf().tasks.api.automaticDiagnosisId,episode.id);
  const retry=x.launches.find(j=>j.runId==='impl-api-2');
  assert.match(retry.prompt,/Propose manual corrections only/);
  assert.match(retry.prompt,/qc-api-1/);
  assert.ok(retry.prompt.length<=16000);
  assert.doesNotMatch(retry.prompt,/Independent frozen evidence/);
  x.settled('impl-api-2');await x.tick();await x.tick();
  const review=x.launches.find(j=>j.runId==='qc-api-2');
  assert.doesNotMatch(review.prompt,/Propose manual corrections only/);
  const second=x.settled(review.runId);
  x.ledger.recordReport(second,{kind:'qc',runId:second.runId,verdict:'fail',summary:'A different finding',at:Date.now()});
  await x.tick();await x.tick();await x.tick();
  const later=x.launches.find(j=>j.runId==='impl-api-3');
  assert.doesNotMatch(later.prompt,/Propose manual corrections only/);
 }finally{x.close();}
});
test('ADR19 host test failure and inconclusive model report cannot auto-escalate as an explicit model fail',async()=>{
 for(const verdict of ['pass','inconclusive']){
  const x=setup(definition,autoSettings);
  try{
   await x.tick();await x.tick();x.settled('impl-api-1');await x.tick();await x.tick();
   x.setVerification({headSha:sha,clean:true,testsPassed:false,details:'Synthetic failed host check'});
   const b=x.settled('qc-api-1');x.ledger.recordReport(b,{kind:'qc',runId:b.runId,verdict,summary:'Not an explicit failing QC',at:Date.now()});
   await x.tick();assert.equal(x.wf().amendments.length,0);assert.equal(x.wf().tasks.api.lastQc.verdict,'fail');
  }finally{x.close();}
 }
});
test('ADR19 a failed diagnostic keeps the parent held with no synthesis, retry, or automatic rework',async()=>{
 const x=setup(definition,autoSettings);
 try{
  await finishFirstQc(x);for(let i=0;i<8;i++)await x.tick();
  const j=x.launches.find(j=>j.kind==='diagnosis'),b=x.run(j.runId);x.registry.update(b,'uncertain');
  await x.tick();assert.equal(x.status().enabled,false);assert.equal(x.wf().tasks.api.status,'held');
  assert.equal(x.launches.some(j=>j.kind==='synthesis'),false);assert.equal(x.launches.filter(j=>j.kind==='implementation').length,1);
 }finally{x.close();}
});
test('ADR19 pause during asynchronous QC verification cannot leave automatic episode or dispatch after generation loss',async()=>{
 const x=setup(definition,autoSettings);
 try{
  await x.tick();await x.tick();x.settled('impl-api-1');await x.tick();await x.tick();
  const b=x.settled('qc-api-1');x.ledger.recordReport(b,{kind:'qc',runId:b.runId,verdict:'fail',summary:'Synthetic failure',at:Date.now()});
  let release,entered;const gated=new Promise(r=>{release=r;}),started=new Promise(r=>{entered=r;});
  const engine=new AutopilotEngine(x.store,x.registry,x.ledger,{
   async launch(){throw Error('No new dispatch permitted');},
   async verify(){entered();await gated;return {headSha:sha,clean:true,testsPassed:true,details:'Checked'};},
  });
  const flight=engine.tick(x.status());await started;
  x.ledger.setStatus('project','orchestra','wf',false,'Human Pause');release();await flight;await engine.stop();
  assert.equal(x.wf().tasks.api.status,'awaiting_qc');assert.equal(x.wf().amendments.length,0);
  assert.equal(x.status().enabled,false);assert.equal(x.launches.length,2);
 }finally{x.close();}
});

test('ADR19 a human planner waits for total Workflow capacity while the matching QC is still running',async()=>{
 const x=setup(definition,{...config,maxConcurrentRuns:1});
 try{
  await x.tick();await x.tick();x.settled('impl-api-1');await x.tick();await x.tick();
  const current=x.wf();x.store.act('project','orchestra','wf',current.revision,'in-flight-qc-hold',{
   type:'request_intervention',interventionId:'capacity-hold',targetTaskId:'api',afterQcRunId:'qc-api-1',instruction:'Wait for this QC, then investigate'});
  await x.tick();assert.equal(x.launches.length,2,'Planner must not bypass occupied Workflow run capacity');
  assert.equal(x.status().enabled,true);
  const qc=x.settled('qc-api-1');x.ledger.recordReport(qc,{kind:'qc',runId:qc.runId,verdict:'pass',summary:'Frozen code approved',at:Date.now()});
  for(let i=0;i<3;i++)await x.tick();
  assert.ok(x.launches.some(j=>j.kind==='planning'));assert.equal(x.wf().tasks.api.status,'held');
 }finally{x.close();}
});

test('ADR19 explicit model failure may diagnose a definite failing test but not an unproved timeout',async()=>{
 for(const completed of [true,false]){
  const x=setup(definition,autoSettings);
  try{
   await x.tick();await x.tick();x.settled('impl-api-1');await x.tick();await x.tick();
   x.setVerification({headSha:sha,clean:true,testsPassed:false,testsCompleted:completed,details:'Known synthetic test status'});
   const b=x.settled('qc-api-1');x.ledger.recordReport(b,{kind:'qc',runId:b.runId,verdict:'fail',summary:'Explicit independent QC failure',at:Date.now()});
   await x.tick();assert.equal(x.wf().amendments.length,completed?1:0);
   assert.equal(x.wf().tasks.api.status,completed?'held':'ready');
  }finally{x.close();}
 }
});
test('ADR19 runtime capacity hint defers new sessions without changing operator generation or losing a hold',async()=>{
 const x=setup();
 try{
  let free=false,count=0;
  const engine=new AutopilotEngine(x.store,x.registry,x.ledger,{
   canLaunch(){return free;},async launch(){count++;throw Error('Synthetic post-admission refusal');},
   async verify(){throw Error('No worker exists');}
  });
  await engine.tick(x.status());const generation=x.status().generation;
  await engine.tick(x.status());await engine.tick(x.status());
  assert.equal(count,0);assert.equal(x.status().enabled,true);assert.equal(x.status().generation,generation);
  assert.match(x.status().status,/Waiting for host-wide/);assert.equal(x.registry.listWorkflow('project','orchestra','wf','all').length,0);
  free=true;await engine.tick(x.status());assert.equal(count,1);assert.equal(x.status().enabled,false);await engine.stop();
 }finally{x.close();}
});
test("Profiled rework receives the failed evidence but the next QC stays independent",async()=>{
  const {projectProfile}=await import("../studio/profiles.mjs");
  const q=projectProfile({models:[{provider:"faux",model:"faux-1"}]},"sample");
  const wf=structuredClone(definition);
  wf.tasks[0].acceptanceCriteria=["works with zero","works with negatives"];
  const x=setup(wf,{...config,...q});
  try{
    await x.tick(); await x.tick();x.settled("impl-api-1");await x.tick();await x.tick();
    const qc=x.settled("qc-api-1");
    x.ledger.recordReport(qc,{kind:"qc",runId:qc.runId,verdict:"fail",at:Date.now(),
      summary:"Regression",counterexample:"negative inputs",checks:[
        {id:1,verdict:"pass",file:"lib.js",line:1,evidence:"Handles zero"},
        {id:2,verdict:"fail",file:"lib.js",line:2,evidence:"Drops signed values"}]});
    await x.tick();await x.tick();await x.tick();
    assert.match(x.launches[2].prompt,/Drops signed values/);
    assert.match(x.launches[2].contract.instructions,/root cause/);
    assert.notEqual(x.launches[0].contract.testFile,x.launches[2].contract.testFile);
    x.settled("impl-api-2");await x.tick();await x.tick();
    assert.doesNotMatch(x.launches[3].prompt,/Drops signed values/);
    assert.equal(x.launches[3].contract.testFile,x.launches[2].contract.testFile);
    const q2=x.settled("qc-api-2");
    x.ledger.recordReport(q2,{kind:"qc",runId:q2.runId,verdict:"pass",at:Date.now(),summary:"No checks"});
    await x.tick();
    assert.match(x.status().status,/Incomplete criterion/);
    assert.equal(x.wf().tasks.api.status,"awaiting_qc");
  }finally{x.close();}
});
test("An inconclusive profile review pauses automation before another attempt",async()=>{
  const {projectProfile}=await import("../studio/profiles.mjs");
  const q=projectProfile({models:[{provider:"faux",model:"faux-1"}]},"sample");
  const wf=structuredClone(definition);
  wf.tasks[0].acceptanceCriteria=["A","B"];
  const x=setup(wf,{...config,...q});
  try{
    await x.tick();await x.tick();x.settled("impl-api-1");await x.tick();await x.tick();
    const qc=x.settled("qc-api-1");
    x.ledger.recordReport(qc,{kind:"qc",runId:qc.runId,verdict:"inconclusive",at:Date.now(),
      summary:"Cannot verify dependencies",counterexample:"Empty input",checks:[1,2].map(id=>({id,verdict:"inconclusive",file:"a.js",line:1,evidence:"Dependency unavailable"}))});
    await x.tick();await x.tick();
    assert.equal(x.status().enabled,false);
    assert.match(x.status().status,/Inconclusive QC/);
    assert.equal(x.launches.length,2);
  }finally{x.close();}
});

for(const alreadySealed of [false,true]){
  test("Inconclusive QC survives a restart "+(alreadySealed?"after":"before")+" sealing and permits one explicit resume",async()=>{
    const {projectProfile}=await import("../studio/profiles.mjs");
    const q=projectProfile({models:[{provider:"faux",model:"faux-1"}]},"sample");
    const wf=structuredClone(definition);
    wf.tasks[0].acceptanceCriteria=["A","B"];
    const x=setup(wf,{...config,...q});
    try{
      await x.tick();await x.tick();x.settled("impl-api-1");await x.tick();await x.tick();
      const b=x.settled("qc-api-1");
      x.ledger.recordReport(b,{kind:"qc",runId:b.runId,verdict:"inconclusive",at:Date.now(),
        summary:"Cannot verify",counterexample:"Empty input",checks:[1,2].map(id=>({
          id,verdict:"inconclusive",file:"a.js",line:1,evidence:"Dependency unavailable"}))});
      const action={type:"qc_finalized",taskId:"api",runId:b.runId,
        headSha:sha,criteriaRevision:0,attempt:1,verdict:"inconclusive"};
      const prepared=x.ledger.prepareTransition(b,"qc",action,"QC inconclusive");
      const evidence=x.ledger.sealEvidence(b,"qc",prepared.details);
      x.store.act("project","orchestra","wf",x.wf().revision,"auto:complete:"+b.runId,action);
      if(alreadySealed)x.registry.seal("project","orchestra",b.sessionId,evidence.ref);
      // Lose the process here, before the separate pause write.
      const reopened=new AutopilotLedger(join(x.dir,"auto.sqlite"));
      const launched=[];
      const restarted=new AutopilotEngine(x.store,x.registry,reopened,{
        async launch(job){launched.push(job.runId);},
        async verify(){assert.fail("Do not repeat the committed verification");}
      });
      try{
        const before=x.status();
        await restarted.tick(before);
        await restarted.tick(before);
        assert.equal(x.run(b.runId).evidenceRef,evidence.ref);
        assert.equal(x.status().enabled,false);
        assert.equal(x.status().generation,before.generation+1);
        assert.match(x.status().status,/Inconclusive QC/);
        assert.equal(x.wf().tasks.api.attempts,1);
        assert.deepEqual(launched,[]);
        x.ledger.setStatus("project","orchestra","wf",true,"Explicit resume");
        await restarted.tick(x.status());await restarted.tick(x.status());
        assert.equal(x.status().enabled,true);
        assert.deepEqual(launched,["impl-api-2"]);
      }finally{await restarted.stop();reopened.close();}
    }finally{x.close();}
  });
}

test("Writer feedback prioritizes the last reviewed attempt when storage timestamps tie or move backwards",async t=>{
  const now=Date.now();
  t.mock.timers.enable({apis:["Date"],now});
  for(const drift of [0,-1000]){
    const x=setup({...definition,maxQcRounds:5},{...config,maxAttempts:5});
    try{
      for(let attempt=1;attempt<=3;attempt++){
        t.mock.timers.setTime(now+attempt*drift);
        await x.tick();await x.tick();
        x.settled("impl-api-"+attempt);await x.tick();await x.tick();
        const qc=x.settled("qc-api-"+attempt);
        x.ledger.recordReport(qc,{kind:"qc",runId:qc.runId,verdict:"fail",
          summary:"Finding on attempt "+attempt,at:Date.now()});
        await x.tick();
      }
      await x.tick();await x.tick();
      const retry=x.launches.at(-1);
      assert.equal(retry.runId,"impl-api-4");
      assert.match(retry.prompt,/Finding on attempt 3/);
      assert.doesNotMatch(retry.prompt,/Finding on attempt 1/);
      assert.ok(retry.prompt.indexOf("qc-api-3:")<retry.prompt.indexOf("impl-api-3:"));
    }finally{x.close();}
  }
});

const checkLane="check-bounds-"+"1".repeat(64), exclusiveLane="exclusive-lab-"+"2".repeat(64);
const tagged = verification => ({...definition,tasks:[{...definition.tasks[0],verification,
  acceptanceCriteria:["Check bounds",...verificationCriteria(verification)]}]});
const managed = {...config,runtime:"durable",managedWorktrees:true,test:{...config.test,execution:"sandbox"},
  quality:{implementer:"Implement",qc:"Review",architect:"Inspect",planner:"Plan",verifier:"Verify",
    rework:"Correct defects",tdd:"off",profile:"a".repeat(64)}};
function recordPass(x,runId="qc-api-1"){
  const qc=x.settled(runId);
  x.ledger.recordReport(qc,{kind:"qc",runId,verdict:"pass",summary:"Synthetic review",at:Date.now(),
    counterexample:"Invalid input",checks:[1,2].map(id=>({id,verdict:"pass",file:"api.js",line:1,evidence:"Checked"}))});
  return qc;
}

test("External observations are rechecked at writer and QC settlement, never generated by a task or report",async()=>{
  for(const verification of [checkLane,exclusiveLane])for(const fail of ["implementer","qc",null]){
    const calls=[];
    const x=setup(tagged(verification),managed,async(b,record,lane,head)=>{
      calls.push([b.seat,lane,head]);return b.seat!==fail;
    });
    try{
      await x.tick();await x.tick();x.settled("impl-api-1");await x.tick();
      if(fail!=="implementer"){
        assert.equal(x.wf().tasks.api.status,"awaiting_qc");
        await x.tick();recordPass(x);await x.tick();
      }
      for(const job of x.launches){
        assert.equal(job.verification,verification);
        assert.equal(x.ledger.launchFor(job).verification,verification);
      }
      assert.deepEqual(calls,(fail==="implementer"?["implementer"]:["implementer","qc"]).map(seat=>[seat,verification,sha]));
      if(fail){
        assert.equal(x.status().enabled,false);assert.match(x.status().status,/do not replay/);
        assert.notEqual(x.wf().tasks.api.status,"passed");await x.tick();
        assert.equal(x.launches.length,calls.length);
      }else assert.equal(x.wf().tasks.api.status,"passed");
    }finally{x.close();}
  }
});

test("External rework cannot freeze a coverage-only test while the verification worker is locked",async()=>{
  for(const lane of ["portable",checkLane,exclusiveLane]){
    const x=setup(tagged(lane),{...managed,convergenceMode:"parallel",quality:{...managed.quality,tdd:"node"}},async()=>true);
    try{
      await x.tick();await x.tick();x.settled("impl-api-1");await x.tick();await x.tick();
      const b=x.settled("qc-api-1");
      x.ledger.recordReport(b,{kind:"qc",runId:b.runId,verdict:"fail",summary:"Missing coverage",at:Date.now(),
        counterexample:"Invalid input",checks:[1,2].map(id=>({id,verdict:"fail",file:"api.js",line:1,evidence:"Missing"}))});
      await x.tick();await x.tick();await x.tick();
      const next=x.launches.at(-1);
      assert.equal(next.runId,"impl-api-2",x.status().status);
      assert.ok(next.contract.testFile);
      assert.equal(next.contract.coverageBase,lane==="portable"?sha:undefined);
    }finally{x.close();}
  }
});

test("A settled sibling can read its frozen generation in immediate settlement only",async()=>{
  for(const settling of [true,false]){
    const x=setup(tagged(checkLane),managed,async()=>true);
    try{
      await x.tick();await x.tick();const b=x.settled("impl-api-1"),g=x.status().generation;
      assert.throws(()=>x.ledger.evidenceGeneration(b));
      x.ledger.recordQuality(b,"verification-generation-v1",String(g));
      assert.equal(x.ledger.evidenceGeneration(b),g);
      x.ledger.setProgress(x.status(),false,"stop",settling);
      assert.throws(()=>x.ledger.assertCurrent(x.status()));
      if(settling)assert.equal(x.ledger.evidenceGeneration(b),g);
      else assert.throws(()=>x.ledger.evidenceGeneration(b));
      x.ledger.setStatus("project","orchestra","wf",true,"start");
      assert.throws(()=>x.ledger.evidenceGeneration(b));
    }finally{x.close();}
  }
});

async function stalledWriters(fault) {
  const ordinary=tagged("project-v1"),exclusive=tagged("project-exclusive-v1");
  const wf={...ordinary,tasks:[...ordinary.tasks,{...exclusive.tasks[0],id:"peer"},
    {...ordinary.tasks[0],id:"review"}]};
  let preflight=0,seen=0;
  const x=setup(wf,{...managed,maxAttempts:4,recovery:{supervisor:profile},
    workspaces:{...managed.workspaces,peer:"linked-peer",review:"linked-review"}},async(b,r,lane,head,purpose)=>{
    assert.equal(r.enabled,false);
    if(!r.settling){
      assert.equal(purpose,"inspect-unissued");
      preflight++;
      if(preflight===2){
        if(fault==="busy")return false;
        if(fault==="success")return true;
        if(fault==="stale")x.ledger.setStatus("project","orchestra","wf",false,"Operator paused");
        if(fault==="revision")x.store.act("project","orchestra","wf",x.wf().revision,"human",
          {type:"resolve_cascade",taskId:"review",decision:"rethink"});
      }
    }else if(!preflight)return false; // Reproduce the old incomplete drain.
    else seen++;
    return {state:"unissued",ticket:digest(b.runId),proof:digest(b.sessionId),sha:head,generation:r.generation-1};
  });
  const scope=["project","orchestra","wf"];
  const act=(id,a)=>x.store.act(...scope,x.wf().revision,id,a);
  const cascade={limit:3,ceiling:4,fingerprint:"b".repeat(64)};
  for(let i=1;i<=3;i++){
    act("start"+i,{type:"start",taskId:"review",cascade});
    act("fail"+i,{type:"implementation_finished",taskId:"review",headSha:sha,criteriaRevision:0,testsPassed:false});
  }
  for(let i=0;i<4;i++)await x.tick();
  assert.equal(x.launches.length,2,x.status().status);
  const runs=x.launches.map(j=>x.settled(j.runId));
  const generation=x.status().generation;
  for(const b of runs){
    x.ledger.recordQuality(b,"verification-generation-v1",String(generation));
    x.ledger.recordQuality(b,"verification",JSON.stringify({passed:true}));
  }
  x.setVerification({clean:true,headSha:sha,testsPassed:true,details:'quality={"passed":true} file=node'});
  x.ledger.setProgress(x.status(),false,"Cascade exhausted for review. Owner review required.",true);
  await x.tick();
  assert.equal(x.status().settling,undefined);
  assert.match(x.status().status,/Missing or changed project/);
  if(fault==="pause")x.ledger.setStatus(...scope,false,"Operator pause");
  if(fault==="epoch")x.ledger.setStatus(...scope,false,x.status().status);
  if(fault==="extra")x.ledger.setProgress(x.status(),false,x.status().status+" Other unresolved work.");
  if(fault==="dirty")x.setVerification({clean:false,headSha:sha});
  if(fault==="positive")x.ledger.recordQuality(runs[0],"verification-v1",digest("other"));
  return {x,runs,preflight:()=>preflight,seen:()=>seen};
}

test("Legacy sibling repair only restores settlement and rechecks both negatives without starting work",async()=>{
  const {x,runs,preflight,seen}=await stalledWriters();
  try{
    const r=x.status(),before=x.wf();
    const n=await x.engine.restoreUnissuedDrain(r,"review",()=>true);
    assert.equal(n,2);
    assert.equal(x.status().enabled,false);
    assert.equal(x.status().settling,true);
    assert.equal(preflight(),2);
    for(let i=0;i<=n;i++)await x.tick();
    assert.equal(seen(),2);
    assert.equal(x.status().generation,r.generation);
    assert.equal(x.status().enabled,false);
    assert.equal(x.status().settling,undefined);
    assert.equal(x.status().status,"Cascade exhausted for review. Owner review required.");
    assert.equal(x.wf().revision,before.revision+2);
    assert.deepEqual(x.wf().tasks.review,before.tasks.review);
    for(const b of runs) {
      assert.equal(x.run(b.runId).phase,"sealed");
      assert.equal(x.wf().tasks[b.taskId].status,"ready");
      assert.equal(x.wf().tasks[b.taskId].attempts,1);
      assert.equal(x.wf().tasks[b.taskId].qcRounds,0);
      assert.ok(x.ledger.qualityReceipt(b,"project-unissued-v1"));
      assert.ok(x.ledger.qualityReceipt(b,"rework-failure-v1"));
      assert.equal(x.ledger.preparedTransition(b).action.testsPassed,false);
    }
    assert.equal(await x.engine.restoreUnissuedDrain(x.status(),"review",()=>true),0);
    assert.equal(x.launches.length,2);
  }finally{x.close();}
});

test("Legacy sibling repair fails closed on a storage fault after a durable veto",async()=>{
  const {x,runs}=await stalledWriters();
  try{
    const before=x.wf();
    assert.equal(await x.engine.restoreUnissuedDrain(x.status(),"review",()=>true),2);
    const act=x.store.act.bind(x.store);
    let lost=true;
    x.store.act=(...args)=>{
      if(lost){
        lost=false;
        throw Object.assign(new Error("lost CAS"),{lost:true});
      }
      return act(...args);
    };
    await x.tick();
    assert.equal(x.wf().revision,before.revision);
    const one=runs.filter(b=>x.ledger.qualityReceipt(b,"project-unissued-v1"));
    assert.equal(one.length,1);
    const receipt=x.ledger.evidence(one[0]);
    assert.equal(x.run(one[0].runId).phase,"settled");
    // A storage failure is a hard stop. Do not promote even a valid partial
    // proof on the next boot outside the immediate settling generation.
    assert.equal(x.status().enabled,false);
    assert.equal(x.status().settling,undefined);
    assert.equal(await x.engine.restoreUnissuedDrain(x.status(),"review",()=>true),0);
    await x.tick();
    assert.deepEqual(x.ledger.evidence(one[0]),receipt);
    assert.deepEqual(x.wf(),before);
    assert.equal(x.launches.length,2);
  }finally{x.close();}
});

test("Legacy sibling repair refuses an explicit pause, stale epoch, partial proof, changed snapshot or decision",async()=>{
  for(const fault of ["pause","epoch","extra","positive","busy","success","stale","revision","dirty","intent","target"]){
    const {x,runs}=await stalledWriters(fault);
    try{
      const before=x.status();
      const result=await x.engine.restoreUnissuedDrain(before,fault==="target"?"api":"review",()=>fault!=="intent");
      assert.equal(result,0,fault);
      assert.equal(x.status().enabled,false);
      assert.equal(x.status().settling,undefined,fault);
      for(const b of runs) {
        assert.equal(x.run(b.runId).phase,"settled");
        assert.equal(x.ledger.qualityReceipt(b,"project-unissued-v1"),undefined);
      }
    }finally{x.close();}
  }
});

test("A joined project failure vetoes a frozen portable pass across pause without blocking unrelated dispatch",async()=>{
  const lane="project-v1", spec=tagged(lane), other={...spec.tasks[0],id:"peer",title:"Unrelated"};
  const child={...spec.tasks[0],id:"child",title:"Downstream",dependsOn:[{taskId:"api",gate:"qc_passed"}]};
  let verdict=false;
  const x=setup({...spec,tasks:[...spec.tasks,other,child]},
    {...managed,workspaces:{...managed.workspaces,peer:"linked-peer",child:"linked-child"}},
    async()=>verdict);
  try{
    await x.tick();await x.tick();await x.tick();await x.tick();
    const writer=x.settled("impl-api-1"),generation=x.status().generation;
    x.ledger.recordQuality(writer,"verification-generation-v1",String(generation));
    // The pre-upgrade engine reached the portable prepare point, then paused.
    await x.tick();
    assert.equal(x.status().enabled,false);
    assert.equal(x.ledger.preparedTransition(writer).action.testsPassed,true);
    assert.equal(x.ledger.evidence(writer),undefined);
    x.ledger.setStatus("project","orchestra","wf",true,"start");
    assert.throws(()=>x.ledger.evidenceGeneration(writer));
    verdict={state:"failed",ticket:"1".repeat(64),manifest:"2".repeat(64),sha,generation,exitCode:1};
    await x.tick();
    assert.equal(x.status().enabled,true,x.status().status);
    assert.equal(x.wf().tasks.api.status,"ready");
    assert.equal(x.wf().tasks.child.status,"blocked");
    assert.equal(x.wf().tasks.peer.status,"running");
    assert.equal(x.ledger.preparedTransition(writer).action.testsPassed,false);
    assert.match(x.ledger.evidence(writer).text,/Project check failed/);
    assert.equal(x.ledger.qualityReceipt(writer,"verification-v1"),undefined);
    assert.equal(x.run(writer.runId).phase,"sealed");
    await x.tick();await x.tick();
    assert.deepEqual(x.launches.map(j=>j.runId).sort(),["impl-api-1","impl-api-2","impl-peer-1"]);
  }finally{x.close();}
});

test("Unissued project obligation vetoes a prepared pass; keeps a local failure without inventing a job",async()=>{
  for (const passed of [true,false]) {
    let verdict=false;
    const x=setup(tagged("project-exclusive-v1"),managed,async()=>verdict);
    try{
      await x.tick();await x.tick();
      const b=x.settled("impl-api-1"), generation=x.status().generation;
      x.ledger.recordQuality(b,"verification-generation-v1",String(generation));
      x.setVerification({clean:true,headSha:sha,testsCompleted:true,testsPassed:passed,details:"portable"});
      await x.tick();
      assert.equal(x.status().enabled,false);
      const prepared=x.ledger.preparedTransition(b);
      assert.equal(prepared.action.testsPassed,passed);
      x.ledger.setStatus("project","orchestra","wf",true,"start");
      verdict={state:"unissued",ticket:"1".repeat(64),proof:"2".repeat(64),sha,generation};
      await x.tick();
      assert.equal(x.status().enabled,true,x.status().status);
      assert.equal(x.wf().tasks.api.status,"ready");
      assert.equal(x.wf().tasks.api.attempts,1);
      assert.equal(x.wf().tasks.api.qcRounds,0);
      assert.equal(x.ledger.preparedTransition(b).action.testsPassed,false);
      assert.equal(x.run(b.runId).phase,"sealed");
      assert.equal(x.ledger.qualityReceipt(b,"project-unissued-v1"),JSON.stringify(verdict));
      for(const stage of ["project-failure-v1","verification-v1"]) assert.equal(x.ledger.qualityReceipt(b,stage),undefined);
      if(!passed)assert.deepEqual(x.ledger.preparedTransition(b),prepared);
      else assert.match(x.ledger.evidence(b).text,/not issued/);
    }finally{x.close();}
  }
});

test("A joined project failure cannot cross a changed SHA, generation, conflicting observation or QC boundary",async()=>{
  for(const change of ["commit","epoch","different","qc","installed","issued","seal","unissued",
      "skipped-qc","skipped-installed","skipped-sha","skipped-epoch","skipped-conflict"]){
    let outcome=true;
    const x=setup(tagged(change.endsWith("installed")?checkLane:"project-v1"),managed,async()=>outcome);
    try{
      await x.tick();await x.tick();
      const b=x.settled("impl-api-1"),generation=x.status().generation;
      x.ledger.recordQuality(b,"verification-generation-v1",String(generation));
      if(change.endsWith("qc")){
        await x.tick();await x.tick();recordPass(x);
      }
      outcome={state:"failed",ticket:"1".repeat(64),manifest:"2".repeat(64),
        sha:change==="commit"?"b".repeat(40):sha,generation:generation+Number(change==="epoch"),exitCode:1};
      const unissued={state:"unissued",ticket:"1".repeat(64),proof:"3".repeat(64),
        sha:change==="skipped-sha"?"b".repeat(40):sha,generation:generation+Number(change==="skipped-epoch")};
      if(change==="issued")x.ledger.recordQuality(b,"project-failure-v1",JSON.stringify(outcome));
      if(change==="unissued")x.ledger.recordQuality(b,"project-unissued-v1",JSON.stringify(unissued));
      if(change==="seal")x.ledger.recordQuality(b,"verification-v1","5".repeat(64));
      if(change==="skipped-conflict")x.ledger.recordQuality(b,"project-unissued-v1",JSON.stringify({...unissued,proof:"4".repeat(64)}));
      if(change.startsWith("skipped-")||change==="issued"||change==="seal")outcome=unissued;
      if(change==="different") x.ledger.recordQuality(b,"project-failure-v1",
        JSON.stringify({...outcome,manifest:"3".repeat(64)}));
      await x.tick();
      assert.equal(x.status().enabled,false,change);
      assert.notEqual(x.wf().tasks.api.status,"passed");
      assert.equal(x.wf().tasks.api.attempts,1);
    }finally{x.close();}
  }
});

test("Without an external verifier, only plain and portable tasks can start",async()=>{
  for(const lane of [undefined,"portable",checkLane,exclusiveLane]){
    const x=setup(lane ? tagged(lane) : definition, lane ? managed : config);
    try{
      await x.tick();await x.tick();
      if(lane===undefined||lane==="portable"){
        assert.equal(x.launches.length,1);
        assert.equal(x.launches[0].verification,lane);
        assert.equal(Object.hasOwn(x.ledger.launchFor(x.launches[0]),"verification"),lane!==undefined);
      }else{
        assert.equal(x.status().enabled,false);
        assert.equal(x.wf().tasks.api.attempts,0);
        assert.equal(x.launches.length,0);
      }
    }finally{x.close();}
  }
});

test("A missing or changed frozen lane is not repaired from the task on restart",async()=>{
  for(const changed of [undefined,"portable",exclusiveLane]){
    const x=setup(tagged(checkLane),managed,async()=>true);
    try{
      await x.tick();await x.tick();const writer=x.settled("impl-api-1");
      const find=x.ledger.findLaunch.bind(x.ledger);
      x.ledger.findLaunch=b=>({...find(b),verification:changed});
      await x.tick();
      assert.equal(x.wf().tasks.api.status,"running");
      assert.equal(x.ledger.evidence(writer),undefined);
      assert.equal(x.status().enabled,false);
      assert.match(x.status().status,/Frozen Run verification/);
    }finally{x.close();}
  }
});

test("A local test failure cannot automatically replay an uncertain external job",async()=>{
  for(const lane of [checkLane,exclusiveLane]){
    const x=setup(tagged(lane),managed,async()=>false);
    try{
      await x.tick();await x.tick();x.settled("impl-api-1");
      x.setVerification({headSha:sha,clean:true,testsPassed:false,testsCompleted:true,details:"exit=1"});
      await x.tick();await x.tick();
      assert.equal(x.status().enabled,false);
      assert.match(x.status().status,/do not replay/);
      assert.equal(x.wf().tasks.api.status,"running");
      assert.equal(x.launches.length,1);
    }finally{x.close();}
  }
});

test("A replacement review keeps the full lane but needs its own observation on the frozen commit",async()=>{
  const replacement=recoveryRunId("qc-api-1");
  for(const read of [false,true]){
    const calls=[];
    const x=setup(tagged(checkLane),{...managed,recovery:{supervisor:profile}},async(b,r,lane,head)=>{
      calls.push([b.runId,lane,head]);return b.seat==="implementer"||read;
    });
    try{
      await x.tick();await x.tick();x.settled("impl-api-1");await x.tick();await x.tick();
      x.settled("qc-api-1");await x.tick();
      assert.deepEqual(x.launches.map(job=>job.runId),["impl-api-1","qc-api-1",replacement]);
      assert.equal(x.ledger.launchFor(x.run(replacement)).verification,checkLane);
      recordPass(x,replacement);await x.tick();
      assert.deepEqual(calls,[["impl-api-1",checkLane,sha],[replacement,checkLane,sha]]);
      assert.equal(x.wf().tasks.api.status,read?"passed":"awaiting_qc");
      assert.equal(x.wf().tasks.api.qcRounds,read?1:0);
      if(!read){assert.equal(x.status().enabled,false);assert.match(x.status().status,/do not replay/);}
    }finally{x.close();}
  }
});

const completion = qc => qc ? {type:"qc_finalized",taskId:"api",runId:"qc-api-1",headSha:sha,
  criteriaRevision:0,attempt:1,verdict:"pass"} : {type:"implementation_finished",taskId:"api",
    headSha:sha,criteriaRevision:0,testsPassed:true};
async function pendingResult(x,qc){
  await x.tick();await x.tick();const writer=x.settled("impl-api-1");
  if(!qc)return writer;
  await x.tick();await x.tick();return recordPass(x);
}

test("Prepared writer and reviewer transitions must revalidate external evidence before committing",async()=>{
  for(const qc of [false,true]){
    const calls=[];
    const x=setup(tagged(exclusiveLane),managed,async(b,r,lane,head)=>{
      calls.push([b.seat,lane,head]);return qc&&b.seat==="implementer";
    });
    try{
      const b=await pendingResult(x,qc);
      const prepared=x.ledger.prepareTransition(b,qc?"qc":"implementation",completion(qc),"Prepared result");
      await x.tick();
      assert.equal(x.status().enabled,false);
      assert.deepEqual(calls.at(-1),[b.seat,exclusiveLane,sha]);
      assert.equal(x.wf().tasks.api.status,qc?"awaiting_qc":"running");
      assert.deepEqual(x.ledger.preparedTransition(b),prepared);
      assert.equal(x.ledger.evidence(b),undefined);
    }finally{x.close();}
  }
});

test("A retired regression exception cannot authorize a new or prepared writer or QC transition",async()=>{
  const retired=JSON.stringify({passed:true,reference:{attempt:1}});
  for(const qc of [false,true])for(const location of ["receipt","prepared","new"]){
    const x=setup(definition,config);
    try{
      const b=await pendingResult(x,qc);
      const unsafe="quality="+retired+" file=node";
      if(location==="new")x.setVerification({headSha:sha,clean:true,testsPassed:true,details:unsafe});
      else{
        const details=(qc?"QC pass "+sha+" | model: checked | host: ":"implementation "+sha+" ")+
          (location==="prepared"?unsafe:"file=node");
        x.ledger.prepareTransition(b,qc?"qc":"implementation",completion(qc),details);
        if(location==="receipt")x.ledger.recordQuality(b,"verification",retired);
      }
      await x.tick();
      assert.equal(x.status().enabled,false);
      assert.match(x.status().status,/Retired or invalid verification proof/);
      assert.equal(x.wf().tasks.api.status,qc?"awaiting_qc":"running");
      assert.equal(x.ledger.evidence(b),undefined);
      assert.equal(x.run(b.runId).phase,"settled");
    }finally{x.close();}
  }
});
