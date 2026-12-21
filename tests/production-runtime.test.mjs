import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseProductionPolicy,installProductionPolicy} from '../dist/security/policy.js';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxProvider,fauxAssistantMessage,fauxToolCall,fauxText} from '@earendil-works/pi-ai/providers/faux';
import {AgentRegistry} from '../dist/runtime/registry.js';
import {AutopilotLedger} from '../dist/automation/ledger.js';
import {DurableRunHost} from '../dist/runtime/durable-runner.js';
import {DEFAULT_LIMITS} from '../dist/security/run-safety.js';
function fixture(limits,lifetimeSignal,tokensPerSecond=100000,kind='qc'){
 const root=mkdtempSync(join(tmpdir(),'mm-runtime-proof-')),cwd=join(root,'work');mkdirSync(cwd);writeFileSync(join(cwd,'source.txt'),'source');
 const state=join(root,'state');mkdirSync(state,{mode:0o700});
 const agents=new AgentRegistry(join(state,'agents.sqlite')),ledger=new AutopilotLedger(join(state,'ledger.sqlite'));
 const faux=fauxProvider({tokensPerSecond}),models=createModels();models.setProvider(faux.provider);
 const events=[];
 const callbacks={dataDirectory:state,agents,ledger,models,lifetimeSignal,...(limits?{limits}:{}),
  activity(b,e){events.push(e);agents.record(b,e);},changed(){},report(b,r){ledger.recordReport(b,r);},wake(){}};
 let host=new DurableRunHost(callbacks);
 const seat=kind==='implementation'?'implementer':kind==='planning'?'planner':'qc';
 const runId=seat==='implementer'?'impl-a-1':seat==='planner'?'plan-a-1':'qc-a-1';
 const reservation={projectId:'p',orchestraWorkspaceId:'o',workflowId:'wf',taskId:'a',
  runId,workspaceId:'wt',seat,requestId:'auto:'+runId};
 const launch={reservation,cwd,kind,model:{provider:'faux',model:'faux-1'},prompt:'Review source and report.'};
 const current=()=>agents.getRun('p','o','wf',runId);
 const wait=async f=>{const end=Date.now()+12000;while(Date.now()<end){const r=f();if(r)return r;await new Promise(r=>setTimeout(r,20));}throw Error('Runtime proof condition timed out');};
 return {state,agents,ledger,faux,events,launch,current,wait,get host(){return host;},async reopen(signal){await host.close();if(signal)callbacks.lifetimeSignal=signal;host=new DurableRunHost(callbacks);},async close(){await host.close();agents.close();ledger.close();rmSync(root,{recursive:true,force:true});}};
}

function protectWorkspace(x){
 const {cwd,model}=x.launch;
 return installProductionPolicy(x.state,parseProductionPolicy({
  mode:'production',projectRoots:[cwd],models:[model],maxWorkspaceBytes:1024*1024,
 }));
}

async function parkBeforeInput(x){
 await assert.rejects(x.host.launch({...x.launch,assertAdmitted(){
  if(x.current()?.phase==='configured')throw Error('Pause before input');
 }}),/Pause before input/);
 assert.equal(x.faux.state.callCount,0);
 return x.current();
}

for(const interrupted of [false,true]){
 test('Production recovery rechecks Workspace before '+(interrupted?'pending work':'first input'),async()=>{
  const x=fixture(undefined,undefined,10);
  let uninstall;
  try{
   // Seed a real checkpoint without requiring namespaces on the portable job.
   // The host being tested starts under the production policy below.
   if(interrupted){
    x.faux.setResponses([fauxAssistantMessage('Delayed response '.repeat(500))]);
    await x.host.launch(x.launch);
    await x.wait(()=>x.faux.state.callCount===1);
    await x.host.stopRun(x.current());
   }else await parkBeforeInput(x);
   const original=x.current(),before=x.faux.state.callCount;
   await x.host.close();
   uninstall=protectWorkspace(x);
   writeFileSync(join(x.launch.cwd,'oversized'),Buffer.alloc(1024*1024+1));
   await x.reopen();
   x.faux.setResponses([fauxAssistantMessage('Unexpected recovery')]);
   await assert.rejects(interrupted
    ?x.host.reconnect(original,x.launch.cwd,'qc')
    :x.host.resumeUnstarted(original,x.launch),/Workspace byte budget/);
   assert.equal(x.faux.state.callCount,before);
   assert.equal(x.current().sessionId,original.sessionId);
   assert.equal(x.current().phase,original.phase);
   assert.equal(x.host.connected(original.sessionId),false);
  }finally{await x.close();uninstall?.();}
 });
}

if(process.env.MM_REQUIRE_SANDBOX==='1'){
 test('Production recovery runs the original input once in a fresh isolated worker',async()=>{
  const x=fixture(undefined,undefined,100000,'implementation'),uninstall=protectWorkspace(x);
  const cwd=x.launch.cwd,marker=join(x.state,'host-only'),oversized=join(cwd,'oversized');
  try{
   writeFileSync(marker,'synthetic');
   const original=await parkBeforeInput(x);
   await x.reopen();
   writeFileSync(oversized,Buffer.alloc(1024*1024+1));
   await assert.rejects(x.host.resumeUnstarted(original,x.launch),/Workspace byte budget/);
   assert.equal(x.faux.state.callCount,0);
   rmSync(oversized);
   writeFileSync(join(cwd,'probe.cjs'),`
    const fs=require('node:fs'),assert=require('node:assert/strict');
    assert.equal(process.cwd(),'/workspace');
    assert.equal(fs.existsSync(${JSON.stringify(marker)}),false);
    assert.notEqual(fs.readlinkSync('/proc/self/ns/net'),${JSON.stringify(readlinkSync('/proc/self/ns/net'))});
    fs.appendFileSync('proof','isolated');
   `);
   x.faux.setResponses([
    fauxAssistantMessage([fauxToolCall('bash',{command:'node probe.cjs'},{id:'probe'})],{stopReason:'toolUse'}),
    fauxAssistantMessage('Finished'),
   ]);
   await x.host.resumeUnstarted(original,x.launch);
   await x.wait(()=>x.current()?.phase==='settled');
   x.host.assertProvedCompleted(x.current());
   assert.equal(x.current().sessionId,original.sessionId);
   // Reconciling an already settled input must not start work or require a new sandbox.
   await x.reopen();
   writeFileSync(oversized,Buffer.alloc(1024*1024+1));
   assert.equal(await x.host.reconnect(x.current(),cwd,'implementation'),'settled');
   assert.equal(x.faux.state.callCount,2);
   assert.equal(readFileSync(join(cwd,'proof'),'utf8'),'isolated');
  }finally{await x.close();uninstall();}
 });
}

test('S01 real Harness: provisional QC PASS followed by terminal provider error never settles successfully',async()=>{
 const x=fixture();try{
 x.faux.setResponses([fauxAssistantMessage([fauxToolCall('mm_qc_report',{verdict:'pass',summary:'Provisional result'},{id:'report'})],{stopReason:'toolUse'}),
  fauxAssistantMessage([fauxText('Provider rejected final request')],{stopReason:'error',errorMessage:'Invalid request body'})]);
 await x.host.launch(x.launch);await x.wait(()=>x.current()?.phase==='uncertain');
 assert.equal(x.ledger.report(x.current()).verdict,'pass');
 assert.throws(()=>x.host.assertProvedCompleted(x.current()),/persisted successful/);
 assert.equal(x.events.some(e=>e.kind==='agent_settled'&&e.text==='Agent settled'),false);
 const count=x.faux.state.callCount;await x.reopen();await assert.rejects(x.host.reconnect(x.current(),x.launch.cwd,'qc'),/not successful/);assert.equal(x.faux.state.callCount,count);
 }finally{await x.close();}
});
test('S03 real Harness: model request budget is enforced before a second provider call',async()=>{
 const x=fixture({...DEFAULT_LIMITS,maxModelRequests:1});try{
 x.faux.setResponses([fauxAssistantMessage([fauxToolCall('mm_qc_report',{verdict:'pass',summary:'Provisional result'},{id:'report'})],{stopReason:'toolUse'}),fauxAssistantMessage('Should never be requested')]);
 await x.host.launch(x.launch);await x.wait(()=>x.current()?.phase==='uncertain');assert.equal(x.faux.state.callCount,1);
 assert.equal(x.events.some(e=>e.kind==='agent_settled'&&e.text==='Agent settled'),false);
 }finally{await x.close();}
});
test('S01 real Harness: proved normal completion still settles once and reconnect makes no provider request',async()=>{
 const x=fixture();try{x.faux.setResponses([fauxAssistantMessage([fauxToolCall('mm_qc_report',{verdict:'pass',summary:'Reviewed exact source'},{id:'report'})],{stopReason:'toolUse'}),fauxAssistantMessage('Done')]);
 await x.host.launch(x.launch);await x.wait(()=>x.current()?.phase==='settled');assert.equal(x.faux.state.callCount,2);await x.reopen();assert.equal(await x.host.reconnect(x.current(),x.launch.cwd,'qc'),'settled');assert.equal(x.faux.state.callCount,2);
 }finally{await x.close();}
});

test('S03 real Harness: tool budget exhaustion invalidates an earlier QC PASS across restart',async()=>{
 const x=fixture({...DEFAULT_LIMITS,maxToolCalls:1});
 try{
  x.faux.setResponses([
   fauxAssistantMessage([
    fauxToolCall('mm_qc_report',{verdict:'pass',summary:'Provisional before exhaustion'},{id:'early-report'}),
    fauxToolCall('read',{path:join(x.launch.cwd,'source.txt')},{id:'over-budget'}),
   ],{stopReason:'toolUse'}),
   fauxAssistantMessage('Must not rescue an exhausted run'),
  ]);
  await x.host.launch(x.launch);
  await x.wait(()=>x.current()?.phase==='uncertain');
  assert.equal(x.ledger.report(x.current()).verdict,'pass');
  assert.equal(x.faux.state.callCount,1,'No later provider request after the failed budget latch');
  assert.equal(x.events.some(e=>e.kind==='agent_settled'&&e.text==='Agent settled'),false);
  await x.reopen();
  await assert.rejects(x.host.reconnect(x.current(),x.launch.cwd,'qc'),/not successful/);
  assert.equal(x.faux.state.callCount,1);
 }finally{await x.close();}
});


test('#80 Durable API: lifetime loss joins a delayed provider and cannot resume it under a fresh owner', {timeout:8000}, async()=>{
 const lifetime=new AbortController(),x=fixture(undefined,lifetime.signal,10);
 try{
  x.faux.setResponses([fauxAssistantMessage('Delayed provider response '.repeat(500))]);
  await x.host.launch(x.launch);await x.wait(()=>x.faux.state.callCount===1);
  lifetime.abort(new Error('Synthetic ownership loss'));await x.host.close();
  assert.equal(x.current().abortRequested,1);assert.equal(x.current().phase,'uncertain');
  assert.equal(x.events.some(e=>e.kind==='agent_settled'&&e.text==='Agent settled'),false);
  const count=x.faux.state.callCount;
  await x.reopen(new AbortController().signal);
  await assert.rejects(x.host.reconnect(x.current(),x.launch.cwd,'qc'),/not successful/);
  assert.equal(x.faux.state.callCount,count);
 }finally{await x.close();}
});

test("Idle advisory observes a silent provider without stopping or resubmitting",async()=>{
  const x=fixture({...DEFAULT_LIMITS,idleWarningMs:1000});
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const warnings=()=>x.events.filter(e=>e.text.includes("No model progress"));
  try{
    x.faux.setResponses([async()=>{await pending;return fauxAssistantMessage("Ready.");}]);
    await x.host.launch(x.launch);
    await x.wait(()=>warnings().length);
    assert.equal(x.current().phase,"running");
    assert.equal(x.current().abortRequested,0);
    assert.equal(x.faux.state.callCount,1);
    release();
    await x.wait(()=>x.current()?.phase==="settled");
    x.host.assertProvedCompleted(x.current());
    assert.equal(warnings().length,1);
    assert.equal(x.faux.state.callCount,1);
  }finally{release();await x.close();}
});

test('S01 planning: provisional typed Plan followed by provider failure stays non-authoritative after restart',async()=>{
 const x=fixture(undefined,undefined,100000,'planning');
 try{
  x.faux.setResponses([
   fauxAssistantMessage([fauxToolCall('mm_plan_intervention',{
     summary:'Provisional plan before terminal failure',
     agents:[{id:'review',title:'Review independently',role:'reviewer',model:'faux/faux-1'}]},
     {id:'provisional-plan'})],{stopReason:'toolUse'}),
   fauxAssistantMessage([fauxText('Provider failed after the plan tool')],
     {stopReason:'error',errorMessage:'Synthetic provider rejected the request'}),
  ]);
  await x.host.launch(x.launch);
  await x.wait(()=>x.current()?.phase==='uncertain');
  assert.equal(x.ledger.report(x.current())?.kind,'plan');
  assert.throws(()=>x.host.assertProvedCompleted(x.current()),/persisted successful/);
  assert.equal(x.events.some(e=>e.kind==='agent_settled'&&e.text==='Agent settled'),false);
  const count=x.faux.state.callCount;
  await x.reopen();
  await assert.rejects(x.host.reconnect(x.current(),x.launch.cwd,'planning'),/not successful/);
  assert.equal(x.faux.state.callCount,count,'Failed Plan must not restart its model');
 }finally{await x.close();}
});

function recordDiagnosticBudget(x,changes={}){
 const budget={episodeId:'auto-diag-'+'e'.repeat(32),maxModelRequests:1,maxToolCalls:10,
  deadline:Date.now()+60000,maxOutputTokens:512,...changes};
 const l=x.launch;
 x.ledger.recordLaunch({...l.reservation,kind:l.kind,model:l.model,prompt:l.prompt,diagnosticBudget:budget});
 return budget;
}
test('ADR19 actual Harness enforces a persisted diagnostic share before second model call, including reopen',async()=>{
 const x=fixture(undefined,undefined,100000,'diagnosis');
 try{
  recordDiagnosticBudget(x);
  x.faux.setResponses([fauxAssistantMessage([fauxToolCall('mm_task_report',{summary:'Provisional diagnostic report'},{id:'diagnostic-report'})],{stopReason:'toolUse'}),
   fauxAssistantMessage('Must never be requested')]);
  await x.host.launch(x.launch);await x.wait(()=>x.current()?.phase==='uncertain');
  assert.equal(x.faux.state.callCount,1);
  assert.throws(()=>x.host.assertProvedCompleted(x.current()),/persisted successful/);
  await x.reopen();await assert.rejects(x.host.reconnect(x.current(),x.launch.cwd,'diagnosis'),/not successful/);
  assert.equal(x.faux.state.callCount,1);
 }finally{await x.close();}
});
test('ADR19 actual Harness has no successful report after diagnostic tool-share exhaustion',async()=>{
 const x=fixture(undefined,undefined,100000,'diagnosis');
 try{
  recordDiagnosticBudget(x,{maxModelRequests:4,maxToolCalls:1});
  x.faux.setResponses([fauxAssistantMessage([
   fauxToolCall('read',{path:join(x.launch.cwd,'source.txt')},{id:'first'}),
   fauxToolCall('mm_task_report',{summary:'Not authoritative after tool exhaustion'},{id:'too-many'}),
  ],{stopReason:'toolUse'}),fauxAssistantMessage('No report rescue')]);
  await x.host.launch(x.launch);await x.wait(()=>x.current()?.phase==='uncertain');
  assert.equal(x.faux.state.callCount,1);assert.equal(x.ledger.report(x.current()),undefined);
  assert.throws(()=>x.host.assertProvedCompleted(x.current()),/persisted successful/);
 }finally{await x.close();}
});
test('ADR19 expired diagnostic deadline and an implementation using diagnostic-only authority are refused before input',async()=>{
 for(const kind of ['diagnosis','implementation']){
  const x=fixture(undefined,undefined,100000,kind);
  try{
   recordDiagnosticBudget(x,{deadline:kind==='diagnosis'?Date.now()-1:Date.now()+60000});
   await assert.rejects(x.host.launch(x.launch),/deadline exhausted|wrong Run kind/);
   assert.equal(x.faux.state.callCount,0);assert.equal(x.current(),undefined);
  }finally{await x.close();}
 }
});

function readStep(id, path) {
  return fauxAssistantMessage([fauxToolCall("read", {path}, {id})], {stopReason:"toolUse"});
}

test("Durable delivers one advisory for alternating errors and allows recovery",async()=>{
  const x=fixture({...DEFAULT_LIMITS,maxRepeatedToolErrors:4});
  let context;
  try{
    x.faux.setResponses([
      ...Array.from("abababab",(p,i)=>readStep("alt"+i,"private-"+p)),
      ctx=>{context=ctx;return readStep("corrected","source.txt");},
      fauxAssistantMessage("Recovered."),
    ]);
    await x.host.launch(x.launch);
    await x.wait(()=>x.current()?.phase==="settled");
    const results=context.messages.filter(m=>m.role==="toolResult"&&m.isError);
    assert.equal(results.length,8);
    assert.deepEqual(results.flatMap((r,i)=>JSON.stringify(r.content).includes("cycle of failing")?[i]:[]),[5]);
    assert.equal(x.events.filter(e=>e.text.includes("cycle of failing")).length,1);
    assert.doesNotMatch(JSON.stringify(x.events),/private-[ab]/);
    x.host.assertProvedCompleted(x.current());
  }finally{await x.close();}
});

test("Durable gives the model one recovery hint for repeated identical errors, then accepts progress", async () => {
  const x=fixture();
  let context;
  try {
    const missing="private-missing-path";
    x.faux.setResponses([
      readStep("r1",missing),readStep("r2",missing),readStep("r3",missing),readStep("r4",missing),
      ctx=>{context=ctx;return readStep("inspect","source.txt");},
      readStep("r5",missing),readStep("r6",missing),
      fauxAssistantMessage("Stopped after checking the actual file."),
    ]);
    await x.host.launch(x.launch);
    await x.wait(()=>x.current()?.phase==="settled");
    const errors=context.messages.filter(m=>m.role==="toolResult"&&m.isError);
    assert.equal(errors.length,4);
    assert.deepEqual(errors.map(m=>JSON.stringify(m.content).includes("Change approach")), [false,false,true,false]);
    assert.equal(x.events.filter(e=>e.text.includes("Change approach")).length,1);
    assert.ok(!JSON.stringify(x.events).includes(missing));
    assert.equal(x.faux.state.callCount,8);
    x.host.assertProvedCompleted(x.current());
    assert.equal(x.ledger.report(x.current()),undefined);
  } finally {await x.close();}
});

test("An owner-selected repeated-error cap latches failure before another request or restart",async()=>{
  const x=fixture({...DEFAULT_LIMITS,maxRepeatedToolErrors:4});
  try{
    x.faux.setResponses([
      fauxAssistantMessage([fauxToolCall("mm_qc_report",{verdict:"pass",summary:"Provisional"},{id:"early"})],{stopReason:"toolUse"}),
      ...[1,2,3,4].map(i=>readStep("e"+i,"missing.txt")),
      fauxAssistantMessage("This request must never reach the provider"),
    ]);
    await x.host.launch(x.launch);
    await x.wait(()=>["settled","uncertain"].includes(x.current()?.phase));
    assert.equal(x.current().phase,"uncertain");
    assert.equal(x.faux.state.callCount,5);
    assert.ok(x.events.some(e=>e.text.includes("Repeated tool error limit")));
    assert.throws(()=>x.host.assertProvedCompleted(x.current()),/persisted successful/);
    await x.reopen();
    await assert.rejects(x.host.reconnect(x.current(),x.launch.cwd,"qc"),/not successful/);
    assert.equal(x.faux.state.callCount,5);
  }finally{await x.close();}
});

test("A workflow shares its request ceiling across attempts, roles and host restarts",async()=>{
  const x=fixture({...DEFAULT_LIMITS,maxWorkflowModelRequests:1});
  const run=async (workflowId,runId,seat)=>{
    const reservation={...x.launch.reservation,workflowId,runId,seat,requestId:"auto:"+runId};
    await x.host.launch({...x.launch,reservation,kind:seat==="qc"?"qc":"planning"});
    return x.wait(()=>{
      const b=x.agents.getRun("p","o",workflowId,runId);
      return ["settled","uncertain"].includes(b?.phase)&&b;
    });
  };
  try{
    x.faux.setResponses([fauxAssistantMessage("First"),fauxAssistantMessage("Independent")]);
    const first=await run("wf","plan-one","planner");
    assert.equal(first.phase,"settled");
    await x.reopen();
    const next=await run("wf","qc-two","qc");
    assert.equal(next.phase,"uncertain");
    assert.equal(x.faux.state.callCount,1);
    assert.throws(()=>x.host.assertProvedCompleted(next),/successful/);
    const other=await run("other","qc-two","qc");
    assert.equal(other.phase,"settled");
    assert.equal(x.faux.state.callCount,2);
  }finally{await x.close();}
});

test("Durable Pi usage survives a restart without replay or duplicate token accounting",async()=>{
  const x=fixture();
  const {spawnSync}=await import("node:child_process");
  const usage=()=>{
    // Recovery fixtures can keep the private host state outside the worktree parent.
    const state=x.state??join(x.launch.cwd,"..");
    const result=spawnSync(process.execPath,["dist/commands/usage.js",state],{encoding:"utf8"});
    assert.equal(result.status,0,result.stderr);
    return JSON.parse(result.stdout);
  };
  try{
    x.faux.setResponses([readStep("inspect","source.txt"),fauxAssistantMessage("private-answer-xyz")]);
    await x.host.launch(x.launch);
    await x.wait(()=>x.current()?.phase==="settled");
    const report=usage();
    assert.equal(report.requests,2);
    assert.equal(report.measured,2);
    assert.equal(report.priced,0);
    assert.equal(report.estimatedUsd,null);
    assert.equal(report.rows.length,1);
    const row=report.rows[0];
    assert.equal(row.seat,"qc");
    assert.equal(row.model,"faux-1");
    assert.ok(row.knownOutput>0);
    assert.ok(row.knownInput+row.knownCacheWrite>0);
    assert.ok(!JSON.stringify(report).includes("private-answer-xyz"));
    await x.reopen();
    assert.equal(await x.host.reconnect(x.current(),x.launch.cwd,"qc"),"settled");
    assert.deepEqual(usage(),report);
    assert.equal(x.faux.state.callCount,2);
  }finally{await x.close();}
});
