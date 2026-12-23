import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createModels} from "@earendil-works/pi-ai/models";
import {fauxProvider,fauxToolCall,fauxAssistantMessage} from "@earendil-works/pi-ai/providers/faux";
import {DurableRunHost} from "../dist/runtime/durable-runner.js";
import {WorkflowStore} from "../dist/core/store.js";
import {AgentRegistry} from "../dist/runtime/registry.js";
import {AutopilotLedger} from "../dist/automation/ledger.js";
import {AutopilotEngine} from "../dist/automation/engine.js";
import {RecoverySupervisor} from "../dist/automation/recovery-supervisor.js";
import {MissingCompletion} from "../dist/runtime/completion.js";
import {createHostExecutor} from "../dist/automation/host-port.js";
import {digest} from "../dist/automation/quality.js";
import {acknowledgeQc,recoveryRunId,recoveryHandoffs} from "../dist/automation/report-recovery.js";

const sha="c".repeat(40),writer="impl-api-1",review="qc-api-1",repeat=recoveryRunId(review);
const scope=["p","o","wf"];
const models=Object.fromEntries(["implementer","qc","architect","planner"].map(model=>[model,{model,provider:"pi"}]));

// Real reservation, launch, handoff, CAS and restart paths. Model, Git and test
// execution are simulated to inject specific faults without using credentials.
async function setup(t,{dropAck=false,faux}={}){
  const dir=mkdtempSync(join(tmpdir(),"mm-reinspection-"));
  let engine,store,registry,ledger,port,durable;
  const x={head:sha,admit:true,launches:[],escalations:[],testsPassed:true};
  const state=()=>ledger.get(...scope);
  const wf=()=>store.get(...scope);
  const run=id=>registry.getRun(...scope,id);
  const tick=()=>engine.tick(state());
  const close=async()=>{await engine.stop();await durable?.close();store.close();registry.close();ledger.close();};
  function start(){
    store=new WorkflowStore(join(dir,"workflow.sqlite"));
    registry=new AgentRegistry(join(dir,"runs.sqlite"));
    ledger=new AutopilotLedger(join(dir,"auto.sqlite"));
    if(faux){
      const catalog=createModels();
      catalog.setProvider(faux.provider);
      durable=new DurableRunHost({
        dataDirectory:dir,agents:registry,ledger,models:catalog,
        activity:(b,e)=>registry.record(b,e),changed:()=>{},wake:()=>{},
        report:(b,value)=>ledger.recordReport(b,value),
      });
    }
    port=createHostExecutor({
      host:{lifetimeSignal:new AbortController().signal,execFile:async({args})=>({
        exitCode:0,signal:null,stderr:"",stdout:args.includes("--show-toplevel")?dir:args.includes("HEAD")?x.head:"",
      })},workflows:store,agents:registry,ledger,getRuntime:()=>"durable",
      getWorkspaces:()=>({resolve:async({projectId,workspaceId})=>({project:{id:projectId},
        workspace:{id:workspaceId,projectId,path:dir,isMain:false,provider:{metadata:{isGitWorktree:true}}}})}),
      validateRun:task=>task.status==="awaiting_qc"?review:writer,notify:()=>{},
      assertAdmitted:job=>assert.equal(job.controlGeneration,state().generation),
      durable:durable??{
        hasAdmissionCapacity:()=>x.admit,
        assertProvedCompleted:b=>{if(b.runId===x.unproved)throw Error("Missing durable proof");},
        async launch({reservation:r,assertAdmitted,kind,model}){
          assertAdmitted();registry.reserve(r);
          const binding=registry.assign(r,"durable:"+digest(JSON.stringify([...scope,r.runId])));
          x.launches.push({id:r.runId,kind});
          return registry.update(binding,"running",model);
        },
      },
    });
    port.verify=async()=>({clean:true,headSha:x.head,testsPassed:x.testsPassed,details:"fixture suite"});
    port.exhaustedReport=async(_record,_workflow,id,runId)=>{x.escalations.push([id,runId]);};
    engine=new AutopilotEngine(store,registry,ledger,port);
    Object.assign(x,{registry,ledger,store,port});
  }
  const settle=(id,verdict)=>{
    const b=run(id);
    if(verdict)ledger.recordReport(b,{kind:"qc",runId:id,verdict,summary:"Reviewed independently",at:Date.now()});
    registry.record(b,{kind:"agent_settled",text:"Agent settled",sequence:1,at:Date.now()});
  };
  start();
  t.after(async()=>{await close();rmSync(dir,{force:true,recursive:true});});
  store.create("p","o",{id:"wf",title:"Review",maxQcRounds:1,
    maxParallelByRole:{implementer:1,reviewer:1,architect:1,planner:1},
    tasks:[{id:"api",title:"API",kind:"implementation",role:"implementer",dependsOn:[]}]});
  const model={provider:"faux",model:"faux-1"};
  ledger.save(...scope,{models:faux?{...models,implementer:model,qc:model}:models,maxAttempts:1,maxConcurrentRuns:1,workspaces:{api:"linked"},
    recovery:{supervisor:models.architect},test:{file:"node",args:["--test"]}});
  ledger.setStatus(...scope,true,"running");
  const awaitSettlement=async id=>{
    const end=Date.now()+15000;
    while(Date.now()<end&&run(id)?.phase!=="settled")await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(run(id)?.phase,"settled",state().status);
    durable.assertProvedCompleted(run(id));
  };
  await tick();await tick();
  if(faux)await awaitSettlement(writer);else settle(writer);
  await tick();
  if(dropAck){
    const save=ledger.recordQuality.bind(ledger);
    ledger.recordQuality=(binding,stage,text)=>{
      if(stage==="qc-ack")throw Error("Crash between QC acceptance and ACK");
      save(binding,stage,text);
    };
  }
  await tick();
  if(faux)await awaitSettlement(review);else assert.equal(run(review)?.phase,"running",state().status);
  return Object.assign(x,{run,wf,tick,state,settle,awaitSettlement,restart:async()=>{await close();start();}});
}

test("A proven missing QC report gets one independent review, preserving the author's commit and budget",async t=>{
  const x=await setup(t);
  x.settle(review);
  x.admit=false;await x.tick();
  assert.equal(x.run(repeat),undefined);
  assert.deepEqual(recoveryHandoffs(x.ledger,x.registry.listWorkflow(...scope)).map(e=>e.event),
    ["qc_ack"],"Capacity waiting is not a second QC intervention");
  await x.restart();
  x.admit=true;await x.tick();
  assert.equal(x.run(repeat)?.phase,"running",x.state().status);
  assert.deepEqual(x.ledger.launchFor(x.run(repeat)),{...x.ledger.launchFor(x.run(review)),runId:repeat});
  assert.equal(x.ledger.evidence(x.run(review)).kind,"missing-qc");
  assert.equal(x.run(review).phase,"settled","The original read lease is retained");
  await x.restart();await x.tick();await x.tick();
  assert.equal(x.wf().tasks.api.qcRounds,0);
  assert.equal(x.wf().tasks.api.status,"awaiting_qc");
  x.settle(repeat,"pass");await x.tick();
  assert.deepEqual(x.launches.map(l=>l.id),[writer,review,repeat]);
  assert.equal(x.wf().tasks.api.attempts,1);
  assert.equal(x.wf().tasks.api.qcRounds,1);
  assert.equal(x.wf().tasks.api.lastQc.runId,repeat);
  assert.equal(x.wf().tasks.api.status,"passed",x.state().status);
  assert.equal(x.registry.hasUnsealedAutomatedRun(...scope),false);
});

test("A second absent verdict triggers escalation and pauses without another launch or a fabricated verdict",async t=>{
  const x=await setup(t);
  x.settle(review);await x.tick();
  x.settle(repeat);await x.tick();
  await x.restart();await x.tick();
  assert.deepEqual(x.escalations,[["api",repeat]]);
  assert.equal(x.state().enabled,false);
  assert.equal(x.launches.length,3);
  assert.equal(x.wf().tasks.api.status,"awaiting_qc");
  assert.equal(x.wf().tasks.api.qcRounds,0);
});

test("A fresh pass cannot override host failures",async t=>{
  const x=await setup(t);
  x.settle(review);await x.tick();x.testsPassed=false;
  x.settle(repeat,"pass");await x.tick();
  assert.equal(x.wf().tasks.api.lastQc.verdict,"fail");
  assert.equal(x.wf().tasks.api.status,"needs_human");
});

for(const fault of ["abort","no proof","different SHA","pinned intervention","pause during inspection"]){
  test("No review restart after "+fault,async t=>{
    const x=await setup(t);
    if(fault==="abort")x.registry.requestAbort(x.run(review));
    if(fault==="no proof")x.unproved=review;
    if(fault==="different SHA")x.head="e".repeat(40);
    if(fault==="pinned intervention")x.store.act(...scope,x.wf().revision,"pin",{
      type:"arm_diagnosis",amendmentId:"pin",targetTaskId:"api",afterQcRunId:review,
      agents:[{id:"investigate",title:"Investigate",role:"architect",model:"pi/architect"}]});
    if(fault==="pause during inspection")x.port.checkSnapshot=async()=>x.ledger.setStatus(...scope,false,"Owner paused");
    x.settle(review);await x.tick();
    assert.equal(x.run(repeat),undefined);
    assert.equal(x.state().enabled,false);
    assert.equal(x.wf().tasks.api.status,"awaiting_qc");
    assert.equal(x.wf().tasks.api.lastQc,undefined);
  });
}

test("A next-review barrier still holds a replacement PASS",async t=>{
  const x=await setup(t);
  x.store.act(...scope,x.wf().revision,"hold",{type:"arm_diagnosis",amendmentId:"hold",targetTaskId:"api",
    afterQcRunId:"next",agents:[{id:"investigate",title:"Inspect",role:"architect",model:"pi/architect"}]});
  x.settle(review);await x.tick();x.settle(repeat,"pass");await x.tick();
  assert.equal(x.wf().tasks.api.status,"held");
  assert.equal(x.wf().amendments[0].afterQcRunId,repeat);
});

test("The host cannot accept an altered recovery contract or a writer in a review slot",async t=>{
  const x=await setup(t);
  x.settle(review);x.admit=false;await x.tick();
  const job={...x.ledger.launchFor(x.run(review)),runId:repeat,controlGeneration:x.state().generation};
  for(const changed of [{prompt:"Bypass QC"},{model:models.architect},{seat:"implementer",kind:"implementation"},
    {workspaceId:"other"},{runId:repeat+"2"}])
    await assert.rejects(x.port.launch({...job,...changed}),/invalid Task admission|differs/);
  assert.equal(x.run(repeat),undefined);
});

for(const failure of [review,repeat]){
  test("Restart releases both read leases after a crash sealing "+failure,async t=>{
    const x=await setup(t);
    x.settle(review);await x.tick();x.settle(repeat,"pass");
    const seal=x.registry.seal.bind(x.registry);
    x.registry.seal=(p,o,id,ref)=>{
      if(id===x.run(failure).sessionId)throw Error("Injected registry crash");
      return seal(p,o,id,ref);
    };
    await x.tick();
    assert.equal(x.wf().tasks.api.status,"passed");
    await x.restart();
    x.ledger.setStatus(...scope,true,"restart");await x.tick();
    assert.equal(x.registry.hasUnsealedAutomatedRun(...scope),false,x.state().status);
    assert.equal(x.wf().tasks.api.qcRounds,1);
    assert.equal(x.launches.length,3);
  });
}

for(const afterSettlement of [false,true]){
  test("Restart reconstructs the missing dispatch ACK "+(afterSettlement?"after":"before")+" QC settlement",async t=>{
    const x=await setup(t,{dropAck:true});
    assert.equal(x.state().enabled,false);
    assert.equal(x.ledger.qualityReceipt(x.run(review),"qc-ack"),undefined);
    if(afterSettlement)x.settle(review,"pass");
    await x.restart();
    x.ledger.setStatus(...scope,true,"restart");
    await x.tick();
    const receipt=x.ledger.qualityReceipt(x.run(review),"qc-ack");
    const {at,...ack}=JSON.parse(receipt);
    assert.ok(Number.isSafeInteger(at));
    assert.deepEqual(ack,{sessionId:x.run(review).sessionId,implementation:writer,
      ref:x.run(writer).evidenceRef,headSha:sha,attempt:1,criteriaRevision:0});
    assert.equal(x.wf().tasks.api.status,afterSettlement?"passed":"awaiting_qc");
    await x.tick();await x.tick();
    assert.equal(x.ledger.qualityReceipt(x.run(review),"qc-ack"),receipt);
    assert.deepEqual(x.launches.map(l=>l.id),[writer,review]);
  });
}

test("The host timeline distinguishes accepted review from a replacement verdict",async t=>{
  const x=await setup(t);
  const history=()=>recoveryHandoffs(x.ledger,x.registry.listWorkflow(...scope));
  assert.deepEqual(history().map(e=>[e.event,e.runId]),[["qc_ack",review]]);
  x.settle(review);await x.tick();
  assert.deepEqual(history().map(e=>e.event).sort(),["qc_ack","qc_ack","recheck"]);
  for(const patch of [{taskId:"other"},{workspaceId:"other"},{sessionId:"other"},{requestId:"manual"}]){
    const rows=x.registry.listWorkflow(...scope).map(b=>b.runId===repeat?{...b,...patch}:b);
    assert.equal(recoveryHandoffs(x.ledger,rows).some(e=>e.event==="recheck"),false);
  }
  x.settle(repeat,"fail");await x.tick();
  const event=history().find(e=>e.event==="recovered");
  assert.equal(event.runId,repeat);
  assert.equal(event.role,"host");
  assert.match(event.summary,/fail/);
  assert.doesNotMatch(JSON.stringify(history()),/Reviewed independently|fixture suite|durable:/);
});

test("An ACK for a different commit pauses and cannot advance QC",async t=>{
  const x=await setup(t,{dropAck:true});
  await x.restart();
  x.ledger.recordQuality(x.run(review),"qc-ack",JSON.stringify({at:1,headSha:"e".repeat(40)}));
  x.settle(review,"pass");x.ledger.setStatus(...scope,true,"restart");
  await x.tick();
  assert.equal(x.state().enabled,false);
  assert.match(x.state().status,/conflicts with this handoff/);
  assert.equal(x.wf().tasks.api.status,"awaiting_qc");
  assert.equal(x.launches.length,2);
});

test("Pi Durable can recheck a missing verdict across a real SQLite host restart without replaying the writer",async t=>{
  const faux=fauxProvider({tokensPerSecond:100000});
  faux.setResponses([
    fauxAssistantMessage("Implementation finished."),
    fauxAssistantMessage("The first QC omitted the required tool."),
    fauxAssistantMessage([fauxToolCall("mm_qc_report",{verdict:"pass",summary:"Replacement report"},{id:"recheck"})],
      {stopReason:"toolUse"}),
    fauxAssistantMessage("Verdict submitted."),
  ]);
  const x=await setup(t,{faux});
  assert.equal(x.ledger.report(x.run(review)),undefined);
  await x.restart();
  await x.tick();
  await x.awaitSettlement(repeat);await x.tick();
  assert.equal(x.wf().tasks.api.status,"passed",x.state().status);
  assert.equal(x.wf().tasks.api.lastQc.runId,repeat);
  assert.equal(x.registry.listWorkflow(...scope).length,3);
  assert.equal(faux.state.callCount,4);
  assert.deepEqual(recoveryHandoffs(x.ledger,x.registry.listWorkflow(...scope)).map(e=>e.event).sort(),
    ["qc_ack","qc_ack","recheck","recovered"]);
});

test("A valid Durable identity from a different Run cannot acknowledge a lost review handoff",async t=>{
  const x=await setup(t,{dropAck:true});
  const wrong={...x.run(review),sessionId:x.run(writer).sessionId};
  assert.throws(()=>acknowledgeQc(x.ledger,x.store,x.registry,x.wf(),wrong),/exact scoped Durable/);
  assert.equal(x.ledger.qualityReceipt(x.run(review),"qc-ack"),undefined);
});

// Inject a concurrent, separately leased writer after the original QC was admitted.
function admitSibling(x){
  const taskId="sibling",runId="impl-sibling-1";
  const previous=x.state();
  x.ledger.save(...scope,{...previous.config,maxConcurrentRuns:2,
    workspaces:{...previous.config.workspaces,sibling:"separate"}},previous.generation);
  x.ledger.setStatus(...scope,true,"running");
  x.store.act(...scope,x.wf().revision,"add-sibling",{type:"revise_future",source:"home",
    plan:{add:[{id:taskId,title:"Sibling",requirements:"Do independent work",criteria:["Test"],after:[]}],
      rewire:[],remove:[],reason:"Independent task"}});
  x.store.act(...scope,x.wf().revision,"reserve-writer",{type:"start",taskId});
  const worker={projectId:"p",orchestraWorkspaceId:"o",workflowId:"wf",taskId,workspaceId:"separate",
    runId,seat:"implementer",requestId:"auto:sibling"};
  x.registry.reserve(worker);
  x.registry.update(x.registry.assign(worker,"durable:"+digest(JSON.stringify([...scope,runId]))),"running");
  return runId;
}

for(const result of ["verified","interrupted"]){
  for(const reviewFirst of [true,false]){
    test("Finish an already settled "+result+" writer before a new recheck, review first="+reviewFirst,async t=>{
      const x=await setup(t);
      const sibling=admitSibling(x);
      if(result==="interrupted")x.registry.requestAbort(x.run(sibling));
      x.settle(sibling);
      x.settle(review);
      await x.restart();
      // The scheduler must not depend on timestamp or SQLite tie order.
      const list=x.registry.listWorkflow.bind(x.registry);
      x.registry.listWorkflow=(...args)=>list(...args).sort((a,b)=>
        (Number(b.runId===review)-Number(a.runId===review))*(reviewFirst?1:-1));
      x.admit=result==="interrupted";
      await x.tick();
      assert.equal(x.run(repeat),undefined,"A replacement is a new admission");
      assert.equal(x.ledger.evidence(x.run(review)),undefined);
      assert.equal(x.wf().tasks.api.qcRounds,0);
      if(result==="interrupted"){
        assert.equal(x.state().enabled,false);
        assert.match(x.state().status,/interrupted/);
        for(let i=0;i<3;i++)await x.tick();
        assert.equal(x.run(repeat),undefined);
        assert.equal(x.run(sibling).phase,"settled");
        assert.equal(x.wf().tasks.sibling.status,"running");
      }else{
        assert.equal(x.run(sibling).phase,"sealed",x.state().status);
        assert.equal(x.wf().tasks.sibling.status,"awaiting_qc");
        await x.tick();
        assert.equal(x.run(repeat),undefined);
        assert.match(x.state().status,/Waiting for host-wide/);
        x.admit=true;
        await x.tick();
        assert.equal(x.run(repeat).phase,"running",x.state().status);
        assert.equal(x.launches.filter(l=>l.id===repeat).length,1);
      }
    });
  }
}

for(const failure of ["missing-qc","missing-proof"]){
  test("A supervisor pause after "+failure+" still collects the other branch after restart",async t=>{
    const x=await setup(t);
    x.settle(review);
    await x.tick();
    const worker=admitSibling(x);
    const supervisor=new RecoverySupervisor({
      store:x.store,agents:x.registry,ledger:x.ledger,
      permissions:{hasPending:()=>false},signal:new AbortController().signal,
      async request(req){
        req.assertAdmitted();
        x.escalations.push(req.incidentId);
        return JSON.stringify({action:"pause",advice:"Inspect the missing result"});
      },
    });
    x.port.anomaly=supervisor.anomaly.bind(supervisor);
    x.port.exhaustedReport=(r,g,id,runId)=>supervisor.anomaly(r,g,"missing-qc",id,runId);
    const failed=failure==="missing-qc"?repeat:worker;
    const other=failed===worker?repeat:worker;
    if(failure==="missing-proof"){
      x.port.assertCompleted=b=>{
        if(b.runId===worker)throw new MissingCompletion(worker,"Unconfirmed completion");
      };
    }
    x.settle(failed);
    await x.tick();
    await supervisor.close();
    assert.equal(x.state().enabled,false);
    assert.match(x.state().status,/Inspect the missing result/);
    assert.equal(x.state().settling,true,x.state().status);
    const stopped=x.state().generation;
    await x.restart();
    if(failure==="missing-proof"){
      x.port.assertCompleted=b=>{
        if(b.runId===worker)throw new MissingCompletion(worker,"Unconfirmed completion");
      };
    }
    x.settle(other,other===repeat?"pass":undefined);
    for(let n=0;n<4;n++)await x.tick();
    assert.equal(x.run(other).phase,"sealed",x.state().status);
    assert.equal(x.run(failed).phase,"settled");
    assert.equal(x.wf().tasks.api.status,other===repeat?"passed":"awaiting_qc");
    assert.equal(x.wf().tasks.sibling.status,other===worker?"awaiting_qc":"running");
    assert.equal(x.state().enabled,false);
    assert.equal(x.state().generation,stopped);
    assert.equal(x.state().settling,undefined);
    assert.match(x.state().status,/Inspect the missing result/);
    assert.equal(x.escalations.length,1);
    assert.equal(x.launches.length,3);
  });
}

test("Stopping a replacement reviewer still records the independently running writer's result", async t=>{
  const x=await setup(t);
  x.settle(review);
  await x.tick();
  assert.equal(x.run(repeat).phase,"running");
  const runId=admitSibling(x);
  x.registry.requestAbort(x.run(repeat));
  x.settle(repeat,"pass");
  await x.tick();
  assert.equal(x.state().enabled,false);
  assert.equal(x.state().settling,true,x.state().status);
  x.settle(runId);
  await x.restart();
  for(let i=0;i<3;i++)await x.tick();
  assert.equal(x.run(runId).phase,"sealed");
  assert.equal(x.wf().tasks.sibling.status,"awaiting_qc");
  assert.equal(x.wf().tasks.api.lastQc,undefined);
  assert.equal(x.wf().tasks.api.qcRounds,0);
  assert.equal(x.state().enabled,false);
  assert.equal(x.state().settling,undefined);
  assert.match(x.state().status,/interrupted/);
  assert.equal(x.launches.length,3);
});
