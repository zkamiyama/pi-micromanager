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
