import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,mkdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {tmpdir} from "node:os";
import {createModels} from "@earendil-works/pi-ai/models";
import {fauxProvider,fauxToolCall,fauxAssistantMessage,fauxText}
  from "@earendil-works/pi-ai/providers/faux";
import {RunSafetyLedger} from "../dist/security/run-safety.js";
import {AgentRegistry} from "../dist/runtime/registry.js";
import {AutopilotLedger,parseAutopilotConfig} from "../dist/automation/ledger.js";
import {DurableRunHost,isDurableSession,durableActivity,isSafeBashCommand,createDurableModels} from "../dist/runtime/durable-runner.js";

function fixture(kind="qc"){
 const home=mkdtempSync(join(tmpdir(),"mm-durable-real-"));
 const project=join(home,"worktree"),data=join(home,"state");
 mkdirSync(project,{recursive:true});mkdirSync(data,{recursive:true});
 writeFileSync(join(project,"README.md"),"Durable fixture");
 const agents=new AgentRegistry(join(data,"agents.sqlite"));
 const ledger=new AutopilotLedger(join(data,"ledger.sqlite"));
 const faux=fauxProvider({tokensPerSecond:100000});
 const models=createModels();
 models.setProvider(faux.provider);
 const events=[],reports=[],wakes=[],transitions=[];
 const options={dataDirectory:data,agents,ledger,models,
   activity(binding,event,operation){events.push({binding,event});agents.record(binding,event,operation);},
   changed(binding){transitions.push(binding);},
   report(binding,report){reports.push(report);ledger.recordReport(binding,report);},
   wake(binding){wakes.push(binding);}};
 let durable=new DurableRunHost(options);
 const planning=kind==="planning",runId=planning?"plan-alpha-1":"qc-alpha-1";
 const r={projectId:"p",orchestraWorkspaceId:"o",workflowId:"workflow",
   taskId:"alpha",runId,workspaceId:"wt-alpha",seat:planning?"planner":"qc",
   requestId:"auto:"+runId};
 const launch={reservation:r,cwd:project,kind,
   model:{provider:"faux",model:"faux-1"},prompt:"Provide a structured local review."};
 const current=()=>agents.getRun("p","o","workflow",runId);
 const waitFor=async(predicate,timeoutMs=8000)=>{
   const deadline=Date.now()+timeoutMs;
   while(Date.now()<deadline){
     const result=predicate();
     if(result)return result;
     await new Promise(resolve=>setTimeout(resolve,20));
   }
   throw Error("Durable harness condition not met before timeout");
 };
 return {home,project,data,agents,ledger,faux,options,events,reports,wakes,transitions,
   r,launch,current,waitFor,get durable(){return durable;},set durable(v){durable=v;},
   async close(){
     await durable.close();agents.close();ledger.close();
     rmSync(home,{recursive:true,force:true});
   }};
}
test("New workflows default to Durable; explicit native and legacy saved configurations remain native",()=>{
 const x=fixture();
 try{
   const cfg={models:Object.fromEntries(["planner","qc","architect","implementer"]
     .map(role=>[role,{provider:"faux",model:"faux-1"}])),
     workspaces:{alpha:"wt-alpha"},test:{execution:"trusted-host",file:"node",args:["--test"]},
     maxAttempts:3};
   assert.equal(parseAutopilotConfig(cfg).runtime,"durable");
   assert.equal(parseAutopilotConfig({...cfg,runtime:"pi-web"}).runtime,"pi-web");
   assert.throws(()=>parseAutopilotConfig({...cfg,runtime:"unknown"}),/Agent runtime/);
   x.ledger.save("p","o","workflow",cfg);
   assert.equal(x.ledger.get("p","o","workflow").config.runtime,"durable");
   // An older saved row without a runtime must not silently switch a
   // potentially active native Pi Session after a server upgrade.
   const legacy=new DatabaseSync(join(x.data,"ledger.sqlite"));
   legacy.prepare("UPDATE autopilots SET config_json=? WHERE scope=? AND workflow_id=?")
     .run(JSON.stringify(cfg),JSON.stringify(["p","o"]),"workflow");
   legacy.close();
   assert.equal(x.ledger.get("p","o","workflow").config.runtime,"pi-web");
   assert.equal(x.ledger.list()[0].config.runtime,"pi-web");
 }finally{void x.close();}
});
test("Real Pi Durable Harness commits a typed QC tool, emits public events and settles once",async()=>{
 const x=fixture();
 try{
   x.faux.setResponses([
     fauxAssistantMessage([fauxToolCall("mm_qc_report",
       {verdict:"pass",summary:"Read-only review and exact evidence passed"},
       {id:"report-a"})],{stopReason:"toolUse"}),
     fauxAssistantMessage([fauxText("QC report committed.")]),
   ]);
   const launched=await x.durable.launch(x.launch);
   assert.ok(isDurableSession(launched.sessionId));
   assert.equal(launched.provider,"faux");
   await x.waitFor(()=>x.current()?.phase==="settled");
   assert.equal(x.reports.length,1);
   assert.equal(x.reports[0].kind,"qc");
   assert.equal(x.reports[0].runId,x.r.runId);
   assert.equal(x.ledger.report(x.current()).kind,"qc");
   assert.ok(x.events.some(e=>e.event.kind==="tool_started"));
   assert.ok(x.events.some(e=>e.event.kind==="tool_finished"));
   assert.ok(x.events.some(e=>e.event.kind==="agent_settled"));
   assert.equal(x.wakes.length,1);
   await assert.rejects(x.durable.launch(x.launch),/already reserved/);
   assert.equal(x.faux.state.callCount,2,"No extra model request on duplicate launch");
 }finally{await x.close();}
});
test("A plain Durable model completion without QC report cannot forge PASS",async()=>{
 const x=fixture();
 try{
   x.faux.setResponses([fauxAssistantMessage("No structured report")]);
   await x.durable.launch(x.launch);
   await x.waitFor(()=>x.current()?.phase==="settled");
   assert.equal(x.ledger.report(x.current()),undefined);
   assert.equal(x.reports.length,0);
 }finally{await x.close();}
});
test("Pi Durable observation strips hidden thinking and never forwards tool arguments",()=>{
 const original="safe";
 const delta=durableActivity({type:"message_update",usage:{},
   changes:[{type:"thinking_delta",contentIndex:0,delta:"secret"},
     {type:"text_delta",contentIndex:1,delta:" public"}]},original,1);
 assert.equal(delta.event.kind,"message_delta");
 assert.equal(delta.event.text,"safe public");
 assert.equal(delta.event.text.includes("secret"),false);
 const tool=durableActivity({type:"tool_execution_start",toolCallId:"a",
   toolName:"bash",args:{command:"cat private.secret"}},original,2);
 assert.equal(tool.event.text,"bash");
 assert.ok(!JSON.stringify(tool).includes("private.secret"));
 const commit=(role,content)=>durableActivity({type:"message_end",entry:{model:[{role,content}]}},"partial",3);
 assert.equal(commit("assistant",[{type:"thinking",thinking:"private"},{type:"text",text:"結果"},
    {type:"toolCall",args:{cmd:"secret"}},{type:"text",text:"です。"}]).event.text,"結果です。");
 for(const role of ["user","toolResult","system"])
    assert.equal(commit(role,[{type:"text",text:"private"}]).event.text,"Assistant message committed");
 assert.equal(commit("assistant",[{type:"text",text:"Bearer private " + "文".repeat(600)}]).event.text,"[withheld]");
});
test("Durable real Harness rejects unsupported models without allocating Pi Session IDs",async()=>{
 const x=fixture();
 try{
   await assert.rejects(x.durable.launch({...x.launch,model:{
     provider:"faux",model:"nonexistent"} }),/not in the configured Pi catalog/);
   assert.equal(x.current(),undefined,
     "Invalid model must not strand an unreplayable Run reservation");
   assert.equal(x.faux.state.callCount,0);
 }finally{await x.close();}
});

test("Owner build GitHub reads do not grant publication",()=>{
  for (const command of ["curl -fsSL https://github.com/a/b/archive/main.tar.gz",
    "wget -q https://raw.githubusercontent.com/a/b/main/file", "wget https://github.com/a/b"]) {
    assert.equal(isSafeBashCommand(command,false,true),true);
  }
  assert.equal(isSafeBashCommand("curl https://github.com/a/b"),false);
  for(const command of ["git push origin main","gh release create x","gh pr create --fill",
    "curl -X POST https://api.github.com/repos/a/b/releases","git reset --hard",
    "wget --post-data=body https://github.com/a/b"])
    assert.equal(isSafeBashCommand(command,false,true),false);
});

test("Only the final integration Durable worker may request local Git merges",()=>{
  assert.equal(isSafeBashCommand("git merge --no-ff deadbeef"),false);
  assert.equal(isSafeBashCommand("git merge --no-ff deadbeef",true),true);
  assert.equal(isSafeBashCommand("git merge --abort",true),true);
  assert.equal(isSafeBashCommand("git add . && git commit -m integrate",true),true);
  for(const blocked of [
    "git push origin main","git fetch origin","git pull origin main",
    "git remote add other https://github.com/example/repo",
    "git reset --hard HEAD~1","gh pr create --fill",
  ]){
    assert.equal(isSafeBashCommand(blocked,true),false,blocked);
    assert.equal(isSafeBashCommand(blocked),false,blocked);
  }
});

test("Durable SQLite conversation can be reopened without replaying an already settled turn",async()=>{
 const x=fixture();
 try{
   x.faux.setResponses([
     fauxAssistantMessage([fauxToolCall("mm_qc_report",
       {verdict:"pass",summary:"Persisted across host recreation"},
       {id:"report-restart"})],{stopReason:"toolUse"}),
     fauxAssistantMessage([fauxText("Done.")]),
   ]);
   await x.durable.launch(x.launch);
   await x.waitFor(()=>x.current()?.phase==="settled");
   assert.equal(x.faux.state.callCount,2);
   const oldSession=x.current().sessionId;
   await x.durable.close();
   x.durable=new DurableRunHost(x.options);
   const status=await x.durable.reconnect(x.current(),x.project,"qc");
   assert.equal(status,"settled");
   assert.equal(x.current().sessionId,oldSession);
   assert.equal(x.ledger.report(x.current())?.kind,"qc");
   assert.equal(x.faux.state.callCount,2,"Never duplicate model turns on settled recovery");
 }finally{await x.close();}
});

test("Default Durable Models load stored Pi provider auth through the public SDK",async()=>{
 const x=fixture();
 try{
   // An isolated synthetic credential store proves integration without reading
   // or logging a real user's ~/.pi/agent/auth.json in automated tests.
   const authFile=join(x.data,"synthetic-pi-auth.json");
   writeFileSync(authFile,JSON.stringify({openai:{
     type:"api_key",key:"unit-test-only-not-a-real-credential",
   }}),{mode:0o600});
   const models=await createDurableModels(authFile);
   assert.ok(models.getModel("openai","gpt-5.5"),
     "The installed Pi coding-agent catalog is available to Durable");
   const auth=await models.getAuth("openai");
   assert.ok(auth,"The same Pi credential store resolves model auth");
   assert.ok(auth.source,"Auth resolution has provenance, without exposing it to logs");
 }finally{await x.close();}
});

test("F12: unsupported effort fails before immutable Durable reservation",async()=>{
  const x=fixture();
  try{
    await assert.rejects(x.durable.launch({...x.launch,model:{
      ...x.launch.model,effort:"typo"}}),/Unsupported Pi Durable thinking/);
    assert.equal(x.current(),undefined);
    x.faux.setResponses([fauxAssistantMessage("No report")]);
    await x.durable.launch(x.launch);
    assert.ok(x.current().sessionId.startsWith("durable:"));
  }finally{await x.close();}
});
test("F06: abort intent survives lost event and Durable restart",async()=>{
  const x=fixture(),slow=fauxProvider({tokensPerSecond:100});
  const models=createModels();models.setProvider(slow.provider);
  x.options.models=models;
  const original=x.options.activity;let dropped;
  x.options.activity=(binding,event)=>{
    if(event.kind==="agent_settled"){dropped=event;return;}
    original(binding,event);
  };
  try{
    slow.setResponses([
      fauxAssistantMessage([fauxToolCall("mm_qc_report",{
        verdict:"pass",summary:"Provisional QC before abort"},{id:"pre-abort"})],
        {stopReason:"toolUse"}),
      fauxAssistantMessage([fauxText("Still reviewing. ".repeat(1000))]),
    ]);
    await x.durable.launch(x.launch);
    await x.waitFor(()=>x.reports.length===1);
    await x.durable.command(x.current(),x.project,"qc","abort","audit-abort");
    await x.waitFor(()=>dropped);
    assert.equal(dropped.text,"Agent interrupted");
    assert.equal(x.current().abortRequested,1);
    assert.throws(()=>x.durable.assertProvedCompleted(x.current()),/persisted successful/);
    await x.durable.close();
    x.options.activity=original;
    x.durable=new DurableRunHost(x.options);
    await x.durable.reconnect(x.current(),x.project,"qc");
    await x.waitFor(()=>x.current().phase==="settled");
    assert.equal(x.current().latestText,"Agent interrupted");
    assert.equal(x.ledger.report(x.current()).verdict,"pass");
    assert.throws(()=>x.durable.assertProvedCompleted(x.current()),/persisted successful/);
  }finally{await x.close();}
});

test("F14: shutdown joins an opening Harness and never leaves a live Run",async()=>{
  const x=fixture();let release,entered;
  const gate=new Promise(resolve=>{release=resolve;});
  const inside=new Promise(resolve=>{entered=resolve;});
  const original=x.durable.validatedModels.bind(x.durable);
  let calls=0;
  x.durable.validatedModels=async model=>{
    calls++;
    if(calls===2){entered();await gate;}
    return original(model);
  };
  try{
    const launching=x.durable.launch(x.launch);
    await inside;
    const closing=x.durable.close();
    release();
    await assert.rejects(launching,/shutting down|closed/);
    await closing;
    assert.equal(x.durable.connected("durable:unused"),false);
    assert.equal(x.current()?.phase,"reserved");
  }finally{release();await x.close();}
});
test("F13: failed input proof cannot be bypassed by a second reconnect",async()=>{
  const x=fixture(),original=x.durable.open.bind(x.durable);
  x.durable.open=async(...args)=>{
    const live=await original(...args);
    live.root.submit=async()=>{throw Error("Synthetic failure before input commit");};
    return live;
  };
  try{
    await assert.rejects(x.durable.launch(x.launch),/Synthetic failure/);
    await x.durable.close();
    x.durable=new DurableRunHost(x.options);
    await assert.rejects(x.durable.reconnect(x.current(),x.project,"qc"),
      /input receipt missing/);
    await assert.rejects(x.durable.reconnect(x.current(),x.project,"qc"),
      /input receipt missing/);
    assert.equal(x.faux.state.callCount,0);
  }finally{await x.close();}
});

test("Audit F18: Durable final QC must fetch every full source contract before PASS",async()=>{
 const x=fixture();
 const r={...x.r,taskId:"mm-final-integration",runId:"qc-mm-final-integration-1"};
 const contracts=[
  {taskId:"a",title:"Source A",description:"A".repeat(3900),
   acceptanceCriteria:["A contract"],qcSha:"a".repeat(40)},
  {taskId:"b",title:"Source B",description:"B".repeat(3900),
   acceptanceCriteria:["B contract"],qcSha:"b".repeat(40)},
 ];
 x.options.finalContracts=()=>contracts;
 try{
  x.faux.setResponses([
   fauxAssistantMessage([fauxToolCall("mm_final_qc_contract",{index:0},{id:"page-0"})],{stopReason:"toolUse"}),
   fauxAssistantMessage([fauxToolCall("mm_final_qc_contract",{index:1},{id:"page-1"})],{stopReason:"toolUse"}),
   fauxAssistantMessage([fauxToolCall("mm_qc_report",{verdict:"pass",summary:"Reviewed A and B"},{id:"qc-final"})],{stopReason:"toolUse"}),
   fauxAssistantMessage([fauxText("Final review done.")]),
  ]);
  const binding=await x.durable.launch({...x.launch,reservation:r,
    prompt:"Use mm_final_qc_contract for every index; then report PASS."});
  await x.waitFor(()=>x.agents.getRun("p","o","workflow",r.runId)?.phase==="settled");
  assert.equal(x.ledger.report(binding)?.kind,"qc",JSON.stringify({calls:x.faux.state.callCount,events:x.events.map(x=>x.event.kind+":"+x.event.text),reports:x.reports}));
  assert.equal(x.ledger.report(binding)?.verdict,"pass");
  assert.equal(x.reports.length,1);
 }finally{await x.close();}
});
test("Audit F18: missing source pages make a final-QC PASS invalid",async()=>{
 const x=fixture();
 const r={...x.r,taskId:"mm-final-integration",runId:"qc-mm-final-integration-1"};
 x.options.finalContracts=()=>[
  {taskId:"a",title:"A",qcSha:"a".repeat(40)},
  {taskId:"b",title:"B",qcSha:"b".repeat(40)},
 ];
 try{
  x.faux.setResponses([
   fauxAssistantMessage([fauxToolCall("mm_qc_report",{verdict:"pass",summary:"Not checked"},{id:"early-qc"})],{stopReason:"toolUse"}),
   fauxAssistantMessage([fauxText("Terminated.")]),
  ]);
  const binding=await x.durable.launch({...x.launch,reservation:r});
  await x.waitFor(()=>x.agents.getRun("p","o","workflow",r.runId)?.phase==="settled");
  assert.equal(x.ledger.report(binding),undefined);
 }finally{await x.close();}
});

test('R14 real Durable: explicit zero-input recovery uses the original Harness after configured Pause',async()=>{
 const x=fixture();try{
  await assert.rejects(x.durable.launch({...x.launch,assertAdmitted(){if(x.current()?.phase==='configured')throw Error('Operator paused before first input');}}),/Operator paused/);
  const original=x.current();assert.equal(original.phase,'configured');assert.equal(x.faux.state.callCount,0);
  await x.durable.close();x.durable=new DurableRunHost(x.options);
  x.faux.setResponses([fauxAssistantMessage([fauxToolCall('mm_qc_report',{verdict:'pass',summary:'Recovered the exact original zero-input run'},{id:'recovered'})],{stopReason:'toolUse'}),fauxAssistantMessage('Done')]);
  await x.durable.resumeUnstarted(original,x.launch);await x.waitFor(()=>x.current()?.phase==='settled');
  assert.equal(x.current().sessionId,original.sessionId);assert.equal(x.reports.length,1);assert.equal(x.faux.state.callCount,2);
  await assert.rejects(x.durable.resumeUnstarted(x.current(),x.launch),/unstarted/);
 }finally{await x.close();}
});

test("F06 planning: interrupted provisional Plan cannot become an accepted settlement after lost event and reopen",async()=>{
  const x=fixture("planning"),slow=fauxProvider({tokensPerSecond:100});
  const models=createModels();models.setProvider(slow.provider);
  x.options.models=models;
  const original=x.options.activity;let lost;
  x.options.activity=(binding,event)=>{
    if(event.kind==="agent_settled"){lost=event;return;}
    original(binding,event);
  };
  try{
    slow.setResponses([
      fauxAssistantMessage([fauxToolCall("mm_plan_intervention",{
        summary:"Provisional planning before interruption",
        agents:[{id:"review",title:"Independent analysis",role:"reviewer",
          model:"faux/faux-1"}]},{id:"plan-before-abort"})],{stopReason:"toolUse"}),
      fauxAssistantMessage([fauxText("Still planning. ".repeat(1000))]),
    ]);
    await x.durable.launch(x.launch);
    await x.waitFor(()=>x.reports.length===1);
    assert.equal(x.reports[0].kind,"plan");
    await x.durable.command(x.current(),x.project,"planning","abort","audit-plan-abort");
    await x.waitFor(()=>lost);
    assert.equal(lost.text,"Agent interrupted");
    assert.equal(x.current().abortRequested,1);
    assert.throws(()=>x.durable.assertProvedCompleted(x.current()),/persisted successful/);
    const submitted=slow.state.callCount;
    await x.durable.close();
    x.options.activity=original;
    x.durable=new DurableRunHost(x.options);
    try{await x.durable.reconnect(x.current(),x.project,"planning");}
    catch(error){assert.match(String(error),/terminal|successful|input outcome|aborted/);}
    assert.equal(x.current().abortRequested,1);
    assert.notEqual(x.current().latestText,"Agent settled");
    assert.equal(x.ledger.report(x.current())?.kind,"plan");
    assert.throws(()=>x.durable.assertProvedCompleted(x.current()),/persisted successful/);
    assert.equal(slow.state.callCount,submitted,"Aborted Plan must never resubmit to the provider");
  }finally{await x.close();}
});

async function untilObserved(condition) {
  // A real upper bound even when the liveness clock advances in virtual time.
  const deadline=performance.now()+5000;
  while(!condition()){
    if(performance.now()>=deadline)throw Error("Expected Durable observation did not arrive");
    await new Promise(resolve=>setTimeout(resolve,10));
  }
}

test("A stalled implementation receives two same-conversation steers then one escalation, never a synthetic completion", async t=>{
  t.mock.timers.enable({apis:["Date","setInterval"],now:Date.now()});
  const x=fixture("implementation"),reminders=[],stalls=[],seen=[];
  x.r.seat="implementer";
  x.options.canNudge=()=>true;
  x.options.onNudge=(binding,count)=>reminders.push([binding.runId,count]);
  x.options.onStall=(binding,info)=>stalls.push([binding.runId,info]);
  let release;
  const blocked=new Promise(resolve=>{release=resolve;});
  const respond=({messages})=>{
    seen.push(...messages.filter(m=>m.role==="user").map(m=>m.content));
    return fauxAssistantMessage("Finishing existing work");
  };
  x.faux.setResponses([async()=>{await blocked;return fauxAssistantMessage("Progress");},respond,respond]);
  try{
    const binding=await x.durable.launch(x.launch);
    await untilObserved(()=>x.faux.state.callCount===1);
    const start=x.durable.liveness(binding).lastProgressAt;
    assert.equal(x.durable.liveness({...binding,workflowId:"unrelated"}),undefined);
    t.mock.timers.tick(285_000);
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(reminders.length,0);
    t.mock.timers.tick(15_000);
    await untilObserved(()=>reminders.length===1);
    t.mock.timers.tick(180_000);
    await untilObserved(()=>reminders.length===2);
    t.mock.timers.tick(180_000);
    await untilObserved(()=>stalls.length===1);
    t.mock.timers.tick(300_000);
    assert.deepEqual(reminders,[[x.r.runId,1],[x.r.runId,2]]);
    assert.deepEqual(stalls,[[x.r.runId,{reminders:2,lastProgressAt:start,reason:"silent"}]]);
    assert.equal(x.ledger.qualityReceipt(binding,"live-stall"),"silent");
    assert.equal(x.durable.liveness(binding).state,"escalated");
    assert.equal(x.faux.state.callCount,1);
    assert.equal(x.current().phase,"running");
    assert.equal(x.reports.length,0);
    assert.throws(()=>x.durable.assertProvedCompleted(x.current()));
    release();
    await untilObserved(()=>x.current().phase==="settled");
    assert.equal(x.current().sessionId,binding.sessionId);
    assert.match(JSON.stringify(seen),/Host reminder 1 of 2/);
    assert.match(JSON.stringify(seen),/Host reminder 2 of 2/);
    assert.equal(x.durable.liveness(binding),undefined);
    x.durable.assertProvedCompleted(x.current());
    assert.equal(x.wakes.length,1);
  }finally{release();await x.close();}
});

test("Held QC receives no input, recovers after release, and stops reminders as soon as the report is stored", async t=>{
  t.mock.timers.enable({apis:["Date","setInterval"],now:Date.now()});
  const x=fixture(),reminders=[],stalls=[];
  let permitted=false,release,finish,observed;
  const first=new Promise(resolve=>{release=resolve;});
  const last=new Promise(resolve=>{finish=resolve;});
  x.options.canNudge=()=>permitted;
  x.options.onNudge=(_,count)=>reminders.push(count);
  x.options.onStall=(_,info)=>stalls.push(info);
  x.faux.setResponses([
    async()=>{await first;return fauxAssistantMessage("Finishing review");},
    ({messages})=>{
      observed=JSON.stringify(messages);
      return fauxAssistantMessage([fauxToolCall("mm_qc_report",
        {verdict:"inconclusive",summary:"Source evidence unavailable"},
        {id:"reported"})],{stopReason:"toolUse"});
    },
    async()=>{await last;return fauxAssistantMessage("Review recorded");},
  ]);
  try{
    const binding=await x.durable.launch(x.launch);
    await untilObserved(()=>x.faux.state.callCount===1);
    assert.equal(x.durable.liveness(binding).state,"waiting");
    t.mock.timers.tick(300_000);
    await new Promise(resolve=>setTimeout(resolve,20));
    permitted=true;
    t.mock.timers.tick(285_000);
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.deepEqual(reminders,[]);
    t.mock.timers.tick(15_000);
    await untilObserved(()=>reminders.length===1);
    release();
    await untilObserved(()=>x.faux.state.callCount===3);
    assert.match(observed,/submit mm_qc_report exactly once/);
    assert.equal(x.reports.length,1);
    assert.equal(x.ledger.report(binding).verdict,"inconclusive");
    assert.equal(x.durable.liveness(binding).state,"waiting");
    t.mock.timers.tick(600_000);
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.deepEqual(reminders,[1]);
    assert.deepEqual(stalls,[]);
    assert.throws(()=>x.durable.assertProvedCompleted(x.current()));
    finish();
    await untilObserved(()=>x.current().phase==="settled");
    x.durable.assertProvedCompleted(x.current());
  }finally{release();finish();await x.close();}
});

for (const timing of ["steer", "followUp"]) {
  test("Retrying a Durable "+timing+" ID delivers one copy of the instruction", async () => {
    const x = fixture();
    const blocked = Promise.withResolvers();
    let transcript;
    x.faux.setResponses([
      async () => { await blocked.promise; return fauxAssistantMessage("First pass"); },
      ({ messages }) => {
        transcript = JSON.stringify(messages.filter((m) => m.role === "user"));
        return fauxAssistantMessage("Second pass");
      },
    ]);
    try {
      const binding = await x.durable.launch(x.launch);
      await untilObserved(() => x.faux.state.callCount === 1);
      const send = () => x.durable.command(binding, x.project, "qc", timing,
        "same-instruction", "Verify the invoice totals");
      const first = await send();
      assert.equal(first.status, "ok");
      assert.deepEqual(await send(), first);
      blocked.resolve();
      await untilObserved(() => x.current().phase === "settled");
      assert.equal(x.faux.state.callCount, 2);
      assert.equal(transcript.match(/Verify the invoice totals/g)?.length, 1);
    } finally {
      blocked.resolve();
      await x.close();
    }
  });
}

test("Pending operator steering has priority, and direct messages cannot spoof a reminder", async t=>{
  t.mock.timers.enable({apis:["Date","setInterval"],now:Date.now()});
  const x=fixture(),reminders=[];
  let release;
  const first=new Promise(resolve=>{release=resolve;});
  x.options.canNudge=()=>true;
  x.options.onNudge=(_,count)=>reminders.push(count);
  x.faux.setResponses([
    async()=>{await first;return fauxAssistantMessage("Need more evidence");},
    fauxAssistantMessage("Followed operator request"),
  ]);
  try{
    const binding=await x.durable.launch(x.launch);
    await untilObserved(()=>x.faux.state.callCount===1);
    await assert.rejects(x.durable.command(binding,x.project,"qc","steer","mm:reminder:1","user"),
      /Reserved Durable reminder/);
    const receipt=await x.durable.command(binding,x.project,"qc","steer","user-message","Inspect the new test");
    assert.equal(receipt.requestId,"user-message");
    assert.equal(receipt.status,"ok");
    t.mock.timers.tick(900_000);
    await new Promise(resolve=>setTimeout(resolve,20));
    release();
    await untilObserved(()=>x.current().phase==="settled");
    assert.deepEqual(reminders,[]);
    assert.equal(x.faux.state.callCount,2);
    x.durable.assertProvedCompleted(x.current());
  }finally{release();await x.close();}
});

test("A missing admitted reminder escalates once without replay or successful settlement", async t=>{
  t.mock.timers.enable({apis:["Date","setInterval"],now:Date.now()});
  const x=fixture(),reminders=[],stalls=[];
  let release;
  const first=new Promise(resolve=>{release=resolve;});
  x.options.canNudge=()=>true;
  x.options.onNudge=(_,count)=>reminders.push(count);
  x.options.onStall=(_,info)=>stalls.push(info.reason);
  x.faux.setResponses([async()=>{await first;return fauxAssistantMessage("Done");}]);
  try{
    const binding=await x.durable.launch(x.launch);
    await untilObserved(()=>x.faux.state.callCount===1);
    // Model the crash between reserving an input and committing its Pi inbox entry.
    const db=new DatabaseSync(join(x.data,"run-safety.sqlite"));
    try{
      db.prepare("INSERT INTO safety_inputs VALUES(?,?)").run(binding.sessionId.slice(8),"mm:reminder:1");
    }finally{db.close();}
    t.mock.timers.tick(300_000);
    await untilObserved(()=>stalls.length===1);
    t.mock.timers.tick(600_000);
    release();
    await untilObserved(()=>x.current().phase==="uncertain");
    assert.deepEqual(stalls,["uncertain_input"]);
    assert.deepEqual(reminders,[]);
    assert.equal(x.faux.state.callCount,1);
    assert.throws(()=>x.durable.assertProvedCompleted(x.current()));
  }finally{release();await x.close();}
});

for(const budget of ["run","workflow","advisor","input"]){
test("Exhausted "+budget+" capacity escalates once without a new steer or a change to proof rules", async t=>{
  t.mock.timers.enable({apis:["Date","setInterval"],now:Date.now()});
  const x=fixture(),reminders=[],stalls=[];
  let release;
  const first=new Promise(resolve=>{release=resolve;});
  x.options.canNudge=()=>true;
  x.options.onNudge=(_,count)=>reminders.push(count);
  x.options.onStall=(_,info)=>stalls.push(info);
  x.options.limits={maxWorkflowModelRequests:budget==="workflow"?1:budget==="advisor"?2:0,
    maxModelRequests:budget==="run"?1:10,maxToolCalls:5,
    maxRunMs:3_600_000,maxConcurrentRuns:2};
  x.faux.setResponses([async()=>{await first;return fauxAssistantMessage("Finished");}]);
  try{
    const binding=await x.durable.launch(x.launch);
    await untilObserved(()=>x.faux.state.callCount===1);
    const worker=binding.sessionId.slice(8);
    if(budget==="advisor"){
      const runs=new RunSafetyLedger(join(x.data,"run-safety.sqlite"));
      try{
        const {key}=runs.reserveAdvice(binding,"existing-incident",x.options.limits);
        runs.consume(key,"model",Date.now(),{limit:2,members:()=>[worker],
          usage:{...binding,seat:"supervisor",kind:"recovery"}});
        runs.finish(key,"failed");
      }finally{runs.close();}
    }
    if(budget==="input"){
      const runs=new RunSafetyLedger(join(x.data,"run-safety.sqlite"));
      try{
        // Simulate a full inventory of unconfirmed direct inputs.
        for(let i=0;i<255;++i)runs.trackInput(worker,"test-"+i);
      }finally{runs.close();}
    }
    t.mock.timers.tick(300_000);
    await untilObserved(()=>stalls.length===1);
    assert.equal(stalls[0].reason,"silent");
    assert.equal(stalls[0].reminders,0);
    assert.equal(x.ledger.qualityReceipt(binding,"live-stall"),"budget");
    assert.equal(x.current().phase,"running");
    t.mock.timers.tick(300_000);
    assert.equal(stalls.length,1);
    release();
    await untilObserved(()=>x.current().phase===(budget==="input"?"uncertain":"settled"));
    assert.deepEqual(reminders,[]);
    if(budget==="input")assert.throws(()=>x.durable.assertProvedCompleted(x.current()));
    else x.durable.assertProvedCompleted(x.current());
  }finally{release();await x.close();}
});
}
test("Every Durable request receives the current SDK tools and consumed report restriction",async()=>{
 const x=fixture();
 const seen=[];
 const {getCurrentSystemPrompt,getCurrentTools}=await import("@earendil-works/pi-ai");
 const observe=ctx=>{
   const prompt=getCurrentSystemPrompt(ctx.messages);
   const line=prompt.split("\n").find(s=>s.startsWith('{"role":"qc","available":'));
   seen.push({permissions:line?JSON.parse(line):null,tools:getCurrentTools(ctx.messages).map(t=>t.name)});
 };
 try{
   x.faux.setResponses([
     ctx=>{observe(ctx);return fauxAssistantMessage([fauxToolCall("mm_qc_report",{verdict:"pass",summary:"Checked."},{id:"ok"})],{stopReason:"toolUse"});},
     ctx=>{observe(ctx);return fauxAssistantMessage("Done");},
   ]);
   await x.durable.launch(x.launch);await x.waitFor(()=>x.current()?.phase==="settled");
   assert.equal(seen.length,2);
   assert.deepEqual(seen[0].permissions?.available,seen[0].tools);
   assert.ok(seen[0].permissions.available.includes("mm_qc_report"));
   assert.match(seen[0].permissions.unavailable.write,/Read-only/);
   assert.match(seen[1].permissions.unavailable.mm_qc_report,/already submitted/);
   assert.ok(!seen[1].permissions.available.includes("mm_qc_report"));
 }finally{await x.close();}
});

test("Native QC reopens the Pi root with tool history but independent evidence",async()=>{
 const x=fixture();
 try{
   const save=(launch,attempt)=>x.ledger.recordLaunch({...launch.reservation,model:launch.model,
     kind:"qc",prompt:launch.prompt,dialogue:{native:true,attempt,scope:"a".repeat(64)}});
   save(x.launch,1);
   x.faux.setResponses([
     fauxAssistantMessage([fauxToolCall("mm_qc_report",{verdict:"fail",summary:"missing header"},{id:"old-call"})],{stopReason:"toolUse"}),
     fauxAssistantMessage("Inspect response casing again.")
   ]);
   await x.durable.launch(x.launch);
   await x.waitFor(()=>x.current()?.phase==="settled");
   const b=x.current(),receipt=x.ledger.sealEvidence(b,"qc","failed");
   x.agents.seal("p","o",b.sessionId,receipt.ref);
   await x.durable.close();
   x.durable=new DurableRunHost(x.options);
   let seen;
   let lookup;
   x.faux.setResponses([ctx=>{seen=JSON.stringify(ctx.messages);return fauxAssistantMessage([fauxToolCall("mm_history",{query:"casing"},{id:"lookup"})],{stopReason:"toolUse"});},
     ctx=>{lookup=JSON.stringify(ctx.messages.filter(m=>m.role==="toolResult"));return fauxAssistantMessage("Review complete.");}]);
   const next={...x.launch,prompt:"Check updated response.",reservation:{...x.r,runId:"qc-alpha-2",requestId:"auto:qc-alpha-2"}};
   save(next,2);
   const run=await x.durable.launch(next);
   await x.waitFor(()=>lookup);
   assert.match(lookup,/qc-alpha-1/);
   assert.match(lookup,/old-call/);
   assert.notEqual(run.sessionId,b.sessionId);
   assert.match(seen,/Inspect response casing again/);
   assert.match(seen,/missing header/);
   assert.match(seen,/old-call/);
   assert.match(x.ledger.qualityReceipt(run,"pi-root"),/^[a-f0-9]{64}$/);
   assert.equal(x.ledger.qualityReceipt(run,"pi-root"),x.ledger.qualityReceipt(b,"pi-root"));
   await assert.rejects(x.durable.reconnect(b,x.project,"qc"),/Sealed Run/);
   assert.ok(seen.indexOf("Inspect response")<seen.indexOf("Check updated"));
   assert.equal(x.ledger.report(run),undefined);
 }finally{await x.close();}
});

test("Implementation history follows effort changes but is isolated by launch scope and model",async()=>{
 const x=fixture("implementation");
 try{
   const scope="f".repeat(64);
   const first={...x.launch,reservation:{...x.r,seat:"implementer",runId:"impl-alpha-1",requestId:"auto:impl-alpha-1"}};
   const job={...first.reservation,model:first.model,kind:first.kind,prompt:first.prompt,dialogue:{native:true,attempt:1,scope}};
   x.ledger.recordLaunch(job);
   x.faux.setResponses([fauxAssistantMessage("Changed the decoder to accept tabs.")]);
   const original=await x.durable.launch(first);
   const prior=await x.waitFor(()=>{
     const b=x.agents.getRun("p","o","workflow",original.runId);
     return b?.phase==="settled"&&b;
   });
   const receipt=x.ledger.sealEvidence(prior,"implementation","done");
   x.agents.seal("p","o",original.sessionId,receipt.ref);
   const next={...job,runId:"impl-alpha-2",requestId:"auto:impl-alpha-2",dialogue:{native:true,attempt:2,scope}};
   const {restoreDialogue}=await import("../dist/runtime/dialogue.js");
   let recalled=false;
   await restoreDialogue({...next,model:{...job.model,effort:"high"}},x.agents,x.ledger,()=>{recalled=true;return "";},100000);
   assert.equal(recalled,true);
   for(const changed of [{workspaceId:"other"},{model:{...job.model,provider:"other"}},
     {model:{...job.model,model:"other"}},{dialogue:{attempt:2,scope:"other"}},
     {dialogue:{attempt:2,scope,reset:true}},{taskId:"beta"},{seat:"qc"},{workflowId:"other"}]){
     let read=false;
     assert.equal(await restoreDialogue({...next,...changed},x.agents,x.ledger,()=>{read=true;return "";},100000),undefined);
     assert.equal(read,false);
   }
   x.ledger.recordLaunch(next);
   let seen;
   x.faux.setResponses([ctx=>{seen=JSON.stringify(ctx.messages);return fauxAssistantMessage("Updated");}]);
   await x.durable.launch({...first,reservation:{...first.reservation,runId:next.runId,requestId:next.requestId}});
   await x.waitFor(()=>seen);
   assert.match(seen,/Changed the decoder to accept tabs/);
   const current=await x.waitFor(()=>{
     const b=x.agents.getRun("p","o","workflow",next.runId);
     return b?.phase==="settled"&&b;
   });
   assert.equal(x.ledger.qualityReceipt(current,"pi-root"),x.ledger.qualityReceipt(original,"pi-root"));
   const proof=x.ledger.sealEvidence(current,"implementation","revised");
   x.agents.seal("p","o",current.sessionId,proof.ref);
   const third={...next,runId:"impl-alpha-3",requestId:"auto:impl-alpha-3",dialogue:{native:true,attempt:3,scope,reset:true}};
   x.ledger.recordLaunch(third);
   let fresh;
   x.faux.setResponses([ctx=>{fresh=JSON.stringify(ctx.messages);return fauxAssistantMessage("Independent");}]);
   const restart=await x.durable.launch({...first,reservation:{...first.reservation,runId:third.runId,requestId:third.requestId}});
   await x.waitFor(()=>fresh);
   assert.notEqual(x.ledger.qualityReceipt(restart,"pi-root"),x.ledger.qualityReceipt(current,"pi-root"));
   assert.doesNotMatch(fresh,/Changed the decoder to accept tabs/);
 }finally{await x.close();}
});

async function parkQuestion(x){
   x.options.ownerInput=true;
   const request={category:"missing",question:"What is the unit?",impact:"The timeout contract is ambiguous",alternative:"Milliseconds",criterion:1};
   x.faux.setResponses([
    fauxAssistantMessage([fauxToolCall("read",{path:"README.md"})],{stopReason:"toolUse"}),
    fauxAssistantMessage([fauxToolCall("mm_request_input",request)],{stopReason:"toolUse"}),
    fauxAssistantMessage("Waiting for owner")
   ]);
   const b=await x.durable.launch(x.launch);
   await x.waitFor(()=>x.durable.waiting(b));
   return b;
}

for(const missing of [false,true]){
test("reconnect after a crash before parking "+(missing?"rejects an unproved input":"recovers a proved question"),async()=>{
 const x=fixture();
 try{
   const binding=await parkQuestion(x);
   const q=x.durable.waiting(binding);
   await x.durable.close();
   // Restore the safety ledger to the crash boundary: Pi committed the input
   // and the tool recorded its draft, but the idle proof has not yet been saved.
   const db=new DatabaseSync(join(x.data,"run-safety.sqlite"));
   try{
     db.prepare("UPDATE owner_questions SET parked=NULL WHERE id=?").run(q.id);
     if(missing)db.prepare("INSERT INTO safety_inputs VALUES(?,?)").run(binding.sessionId.slice(8),"unconfirmed");
   }finally{db.close();}
   x.durable=new DurableRunHost(x.options);
   assert.equal(x.durable.waiting(binding),undefined);
   assert.equal(x.durable.occupied(),1);
   const phase=missing?"uncertain":"running";
   assert.equal(await x.durable.reconnect(binding,x.project,"qc"),phase);
   assert.equal(x.durable.waiting(x.current())?.id,missing?undefined:q.id);
   assert.equal(x.durable.occupied(),missing?1:0);
   assert.equal(x.current().phase,phase);
   assert.equal(x.faux.state.callCount,3);
   assert.throws(()=>x.durable.assertProvedCompleted(x.current()));
 }finally{await x.close();}
});
}

test("host pressure before or during admission preserves the same answer for a later tick",async()=>{
 const x=fixture();
 x.options.limits={maxModelRequests:10,maxToolCalls:5,maxRunMs:3_600_000,maxConcurrentRuns:1};
 const runs=new RunSafetyLedger(join(x.data,"run-safety.sqlite"));
 try{
   const binding=await parkQuestion(x);
   const q=x.durable.waiting(binding),key=binding.sessionId.slice(8);
   assert.equal(x.durable.inputState(binding),"waiting");
   x.durable.answer(binding,q.id,"seconds");
   assert.equal(x.durable.inputState(binding),"queued");
   const initial=runs.inputs(key);
   const hold=id=>runs.reserveAdvice(binding,id,x.options.limits).key;
   const first=hold("other");
   await x.durable.resumeInput(binding,x.project,"qc",()=>{});
   assert.equal(x.durable.queued(binding),true);
   runs.finish(first,"completed");
   let checks=0,second;
   await x.durable.resumeInput(binding,x.project,"qc",()=>{
     if(++checks===2)second=hold("racing");
   });
   assert.equal(x.durable.queued(binding),true);
   assert.deepEqual(runs.inputs(key),initial);
   assert.equal(x.durable.inputState(binding),"queued");
   assert.equal(x.faux.state.callCount,3);
   runs.finish(second,"completed");
   x.faux.setResponses([fauxAssistantMessage("Rechecked")]);
   await x.durable.resumeInput(binding,x.project,"qc",()=>{});
   await x.waitFor(()=>x.current().phase==="settled");
   assert.equal(x.faux.state.callCount,4);
   assert.equal(x.durable.inputState(binding),undefined);
   assert.deepEqual(runs.inputs(key),[...initial,"mm:answer:"+q.id].sort());
   x.durable.assertProvedCompleted(x.current());
 }finally{runs.close();await x.close();}
});

test("owner question parks a proved turn, releases capacity and resumes the same Pi conversation after restart",async()=>{
 const x=fixture();
 try{
   const b=await parkQuestion(x);
   const q=x.durable.waiting(b);
   assert.match(q.evidence,/README.md/);
   assert.equal(x.durable.occupied(),0);
   assert.equal(x.current().phase,"running");
   assert.equal(x.reports.length,0);
   await x.durable.close();
   x.durable=new DurableRunHost(x.options);
   assert.equal(await x.durable.reconnect(x.current(),x.project,"qc"),"running");
   assert.equal(x.durable.waiting(b).id,q.id);
   assert.throws(()=>x.durable.answer(b,"wrong","seconds"));
   const answer="seconds; https://github.com/example/renderer/tree/development/verification/qualification " + "f".repeat(40);
   assert.throws(()=>x.durable.answer(b,q.id,"x".repeat(701)));
   assert.equal(x.durable.inputState(b),"waiting");
   x.durable.answer(b,q.id,answer);
   assert.equal(x.durable.inputState(b),"queued");
   assert.throws(()=>x.durable.answer(b,q.id,"minutes"));
   let transcript;
   x.faux.setResponses([ctx=>{transcript=JSON.stringify(ctx.messages);return fauxAssistantMessage("Rechecked");}]);
   await x.durable.resumeInput(x.current(),x.project,"qc",()=>{});
   await x.waitFor(()=>x.current().phase==="settled");
   assert.equal(transcript.split(answer).length,2);
   assert.doesNotMatch(transcript,/x{701}/);
   assert.match(transcript,/What is the unit/);
   assert.equal(x.current().sessionId,b.sessionId);
   x.durable.assertProvedCompleted(x.current());
 }finally{await x.close();}
});

test("A run with a durable stop request admits no late Now or Next message",async()=>{
  const x=fixture();
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  x.faux.setResponses([async()=>{await gate;return fauxAssistantMessage("Interrupted");}]);
  try{
    const stale=await x.durable.launch(x.launch);
    await x.waitFor(()=>x.faux.state.callCount===1);
    // The abort has been recorded, but Pi has not acknowledged it yet.
    x.agents.requestAbort(stale);
    for(const run of [stale,x.current()])for(const mode of ["steer","followUp"])
      await assert.rejects(x.durable.command(run,x.project,"qc",mode,"late-"+mode,"Late instruction"),/stop|abort|interrupt/i);
    const check=new DatabaseSync(join(x.data,"run-safety.sqlite"));
    try{assert.equal(check.prepare("SELECT count(*) AS n FROM safety_inputs").get().n,1);}
    finally{check.close();}
    const abort=x.durable.command(stale,x.project,"qc","abort","retry-stop");
    release();
    assert.equal((await abort).status,"ok");
    await x.waitFor(()=>x.current().phase==="settled");
    assert.equal(x.faux.state.callCount,1);
    assert.throws(()=>x.durable.assertProvedCompleted(x.current()));
  }finally{release();await x.close();}
});

test("Pi Durable correlates the same failed read across real tool tasks, ignoring a different successful read",async()=>{
 const x=fixture();
 try{
   const read=(id,path)=>fauxAssistantMessage([fauxToolCall("read",{path},{id})],{stopReason:"toolUse"});
   const history=()=>x.agents.timeline("p","o","workflow");
   x.faux.setResponses([
     read("missing","later.md"),read("different","README.md"),
     ()=>{
       writeFileSync(join(x.project,"later.md"),"ready");
       return read("retry","later.md");
     },
     fauxAssistantMessage("Done"),
   ]);
   await x.durable.launch(x.launch);
   await x.waitFor(()=>x.current()?.phase==="settled");
   const finishes=x.events.map(x=>x.event).filter(e=>e.kind==="tool_finished");
   assert.equal(finishes.length,2);
   assert.equal(history().length,1);
   assert.equal(history()[0].recovered,finishes[1].at);
   assert.doesNotMatch(JSON.stringify(history()),/later.md/);
 }finally{await x.close();}
});

test("a technical reply resumes the exact automatic writer but cannot become an owner receipt or fact",async()=>{
 const x=fixture("implementation");
 try{
   x.options.ownerInput=true;
   const reservation={...x.r,runId:"impl-alpha-1",seat:"implementer",requestId:"auto:impl-alpha-1"};
   const request={category:"missing",question:"Required unit?",impact:"Timeout length",alternative:"Wait",criterion:1};
   const ask=()=>[
     fauxAssistantMessage([fauxToolCall("read",{path:"README.md"})],{stopReason:"toolUse"}),
     fauxAssistantMessage([fauxToolCall("mm_request_input",request)],{stopReason:"toolUse"}),
     fauxAssistantMessage("Waiting")
   ];
   x.faux.setResponses(ask());
   const b=await x.durable.launch({...x.launch,reservation});
   const q=await x.waitFor(()=>x.durable.waiting(b));
   assert.equal(q.technical,true);
   assert.equal(x.durable.reviewingInput(b),false);
   const cfg={models:Object.fromEntries(["planner","qc","architect","implementer"].map(role=>[role,x.launch.model])),
     workspaces:{alpha:"wt-alpha"},test:{file:"node",args:["--test"]},maxAttempts:3,recovery:{supervisor:x.launch.model}};
   x.ledger.save("p","o","workflow",cfg);
   x.ledger.setStatus("p","o","workflow",true,"Started");
   assert.equal(x.durable.reviewingInput(b),true);
   assert.equal(x.durable.claimScreen(b),true);
   assert.equal(x.durable.reviewingInput(b),true);
   assert.equal(x.durable.claimScreen(b),false);
   const fact="Use microseconds.",source="Technical proxy: current acceptance criterion";
   x.durable.answer(b,q.id,fact,source);
   x.durable.finishScreen(q.id);
   assert.equal(x.durable.reviewingInput(b),false);
   const {digest}=await import("../dist/automation/quality.js");
   assert.equal(x.durable.ownerAnswerMatches(b,q.id,digest(fact)),false);
   let transcript;
   const rest=ask();
   x.faux.setResponses([ctx=>{transcript=JSON.stringify(ctx.messages);return rest[0];},...rest.slice(1)]);
   await x.durable.resumeInput(b,x.project,"implementation",()=>{});
   const next=await x.waitFor(()=>x.durable.waiting(b));
   assert.notEqual(next.id,q.id);assert.equal(next.technical,undefined);
   assert.equal(x.durable.firstQuestion(b),false);
   assert.equal(x.durable.reviewingInput(b),false);
   assert.throws(()=>x.durable.answer(b,q.id,fact,source),/changed/);
   assert.ok(transcript.includes(source)&&transcript.includes(fact));
   x.durable.answer(b,next.id,"Seconds here.");
   x.faux.setResponses([fauxAssistantMessage("Updated.")]);
   await x.durable.resumeInput(b,x.project,"implementation",()=>{});
   await x.waitFor(()=>x.agents.getRun("p","o","workflow",b.runId).phase==="settled");
   assert.doesNotMatch(x.durable.ownerFacts([b]),/microseconds/);
   assert.match(x.durable.ownerFacts([b]),/Seconds here/);
   assert.equal(x.reports.length,0);
 }finally{await x.close();}
});

for(const mode of ["answer","unresolved","interrupted","timed out"])test("Supervisor precedes the Home outbox: "+mode,async()=>{
 const x=fixture("implementation");
 const {Supervision}=await import("../dist/automation/supervision.js");
 const {WorkflowReports}=await import("../dist/automation/workflow-reports.js");
 const {WorkflowStore}=await import("../dist/core/store.js");
 const store=new WorkflowStore(join(x.data,"workflow.sqlite"));
 const ids=["p","o","workflow"],delivered=[];
 const projection=new Supervision({store,ledger:x.ledger,agents:x.agents,
   get durable(){return x.durable;},permissions:{list:()=>[]},supervisor:{status:r=>r}});
 const router=new WorkflowReports(join(x.data,"ledger.sqlite"),{
    projectId:"p",workspaceId:"o",origin:()=>({requestedBy:"home",requestId:"one",conversationId:"chat"}),
    deliver:m=>{delivered.push(m);return true;},
 },()=>projection.reportSnapshot(...ids),()=>{});
 try{
   const criteria=["Determine unit"];
   store.create("p","o",{id:"workflow",title:"Endpoint",maxQcRounds:3,
     maxParallelByRole:{implementer:1,reviewer:1,planner:1,architect:1},
     tasks:[{id:"alpha",title:"Timeout",kind:"implementation",role:"implementer",dependsOn:[],acceptanceCriteria:criteria}]});
   store.act(...ids,store.get(...ids).revision,"start",{type:"start",taskId:"alpha"});
   x.ledger.save(...ids,{models:Object.fromEntries(["planner","qc","architect","implementer"].map(role=>[role,x.launch.model])),
     workspaces:{alpha:"wt-alpha"},test:{file:"node",args:["--test"]},maxAttempts:3,recovery:{supervisor:x.launch.model}});
   x.ledger.setStatus(...ids,true,"Running");router.bind("workflow");x.options.ownerInput=true;
   const reservation={...x.r,runId:"impl-alpha-1",seat:"implementer",requestId:"auto:impl-alpha-1"};
   const request={category:"missing",question:"Required unit?",impact:"Timeout length",alternative:"Search specs",criterion:1};
   x.faux.setResponses([
     fauxAssistantMessage([fauxToolCall("read",{path:"README.md"})],{stopReason:"toolUse"}),
     fauxAssistantMessage([fauxToolCall("mm_request_input",request)],{stopReason:"toolUse"}),
     fauxAssistantMessage("Waiting"),
   ]);
   const b=await x.durable.launch({...x.launch,reservation});
   const q=await x.waitFor(()=>x.durable.waiting(b));
   const cards=()=>delivered.flatMap(m=>m.posts).filter(p=>p.kind==="clarification");
   await router.refresh("workflow");assert.equal(cards().length,0);
   if(mode==="timed out"){
     const db=new DatabaseSync(join(x.data,"run-safety.sqlite"));
     db.prepare("UPDATE owner_questions SET parked=parked-31000 WHERE id=?").run(q.id);db.close();
     assert.equal(x.durable.reviewingInput(b),false);
   }else{
     assert.equal(x.durable.claimScreen(b),true);
     await router.refresh("workflow");await router.retry();assert.equal(cards().length,0);
     if(mode==="interrupted"){
       await x.durable.close();x.durable=new DurableRunHost(x.options);
       assert.equal(x.durable.claimScreen(b),false);
     }else{
       if(mode==="answer")x.durable.answer(b,q.id,"Search the changelog.","Supervisor search suggestion only");
       else x.durable.advise(b,q.id,"Need a choice of units.");
       x.durable.finishScreen(q.id);
     }
   }
   await router.refresh("workflow");await router.refresh("workflow");await router.retry();
   assert.equal(cards().length,mode==="answer"?0:1);
   if(mode!=="answer")assert.equal(cards()[0].inputId,q.id);
   if(mode==="unresolved")assert.equal(cards()[0].report.summary,"Need a choice of units.");
 }finally{await router.close();store.close();await x.close();}
});
