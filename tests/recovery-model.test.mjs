import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {chmodSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import test from "node:test";
import {ModelRuntime} from "@earendil-works/pi-coding-agent";
import {createModels} from "@earendil-works/pi-ai/models";
import {fauxProvider,fauxAssistantMessage} from "@earendil-works/pi-ai/providers/faux";
import {installProductionPolicy,parseProductionPolicy} from "../dist/security/policy.js";
import {usageSummary} from "../dist/security/model-usage.js";
import {RunSafetyLedger} from "../dist/security/run-safety.js";
import {requestRecoveryAdvice} from "../dist/runtime/recovery-model.js";

const scope={projectId:"p",orchestraWorkspaceId:"o",workflowId:"w"};
const model={provider:"faux",model:"faux-1"};
const answer='{"action":"advise","advice":"synthetic-answer"}';
function fixture(t,limits={}){
  const root=mkdtempSync(join(tmpdir(),"mm-advice-"));
  const dataDirectory=join(root,"state"),project=join(root,"project"),auth=join(root,"auth.json");
  for(const path of [dataDirectory,project])mkdirSync(path,{mode:0o700});
  writeFileSync(auth,"{}",{mode:0o600});
  const policy=parseProductionPolicy({mode:"production",models:[model],projectRoots:[project],modelAuthFile:auth,limits});
  const uninstall=installProductionPolicy(dataDirectory,policy);
  const original=ModelRuntime.create,init=[];
  const models=createModels(),faux=fauxProvider({tokensPerSecond:100000});
  models.setProvider(faux.provider);
  ModelRuntime.create=async options=>{init.push(options);return models;};
  const controller=new AbortController(),runs=[],dbPath=join(dataDirectory,"run-safety.sqlite");
  const request=overrides=>requestRecoveryAdvice({
    dataDirectory,scope,incidentId:"incident-01",role:"architect",model,
    prompt:"synthetic-prompt",signal:controller.signal,assertAdmitted(){},
    agents:{listWorkflow:(p,o,w)=>runs.filter(r=>r.projectId===p&&r.orchestraWorkspaceId===o&&r.workflowId===w)},
    ...overrides,
  });
  const summary=()=>{
    const db=new DatabaseSync(dbPath,{readOnly:true});
    try{return usageSummary(db);}finally{db.close();}
  };
  t.after(()=>{ModelRuntime.create=original;uninstall();rmSync(root,{recursive:true,force:true});});
  return {request,init,models,faux,auth,summary,dbPath,runs,controller,limits:policy.limits,uninstall};
}

test("One bounded Pi request has no tools, uses the owner's auth source and cannot replay",async t=>{
  const x=fixture(t);
  let transcript,options;
  x.faux.setResponses([(context,opts)=>{
    transcript=context.messages;
    options=opts;
    return fauxAssistantMessage([{type:"thinking",thinking:"synthetic-reasoning"},{type:"text",text:answer}]);
  }]);
  assert.equal(await x.request({model:{...model,effort:"high"}}),answer);
  assert.deepEqual(x.init,[{authPath:x.auth,modelsPath:null,allowModelNetwork:false,refreshOnCreate:false}]);
  assert.deepEqual(transcript.map(m=>m.role),["system","user"]);
  assert.match(transcript[0].content,/read-only architect/);
  assert.ok(transcript.every(m=>!m.toolsAdded?.length));
  assert.equal(transcript[1].content,"synthetic-prompt");
  assert.equal(options.reasoning,"high");
  assert.equal(options.maxTokens,4096);
  assert.equal(options.maxRetries,0);
  assert.equal(options.timeoutMs,90000);
  await assert.rejects(x.request({role:"supervisor"}),/already reserved/);
  assert.equal(x.faux.state.callCount,1);
  const summary=x.summary();
  assert.equal(summary.requests,1);
  assert.equal(summary.measured,1);
  assert.equal(summary.rows[0].kind,"recovery");
  assert.equal(summary.rows[0].seat,"architect");
  assert.ok(!readFileSync(x.dbPath).includes("synthetic-"));
});

test("Missing policy, unapproved models, unsafe credentials and stale authority prevent billing",async t=>{
  const x=fixture(t);
  await assert.rejects(x.request({model:{...model,model:"unlisted"}}),/allowlist/);
  await assert.rejects(x.request({model:{provider:"agy",model:"default"}}),/owner-approved/);
  await assert.rejects(x.request({model:{...model,effort:"invented"}}),/level/);
  await assert.rejects(x.request({prompt:"x".repeat(32001)}),/context/);
  chmodSync(x.auth,0o644);
  await assert.rejects(x.request(),/credential source/);
  chmodSync(x.auth,0o600);
  assert.equal(x.init.length,0);
  let active=true;
  x.models.getAuth=async()=>{active=false;return {};};
  await assert.rejects(x.request({assertAdmitted(){if(!active)throw Error("stale generation");}}),/stale generation/);
  x.models.getAuth=async()=>undefined;
  await assert.rejects(x.request(),/authentication/);
  x.models.getAuth=async()=>{throw Error("sensitive auth failure");};
  await assert.rejects(x.request(),/^Error: Recovery model unavailable or interrupted$/);
  x.uninstall();
  await assert.rejects(x.request(),/owner-approved/);
  assert.equal(x.faux.state.callCount,0);
});

test("Malformed, interrupted and untrusted responses never become advice",async t=>{
  const x=fixture(t);
  let i=0;
  for(const patch of [
    {stopReason:"length"}, {provider:"unapproved"}, {model:"unapproved"},
    {content:[{type:"thinking",thinking:"private"}]},
    {content:[{type:"text",text:"x".repeat(8193)}]},
    {content:[{type:"text",text:answer},{type:"toolCall",name:"write"}]},
  ]){
    x.models.completeSimple=async()=>({role:"assistant",...model,stopReason:"stop",
      content:[{type:"text",text:answer}],...patch});
    await assert.rejects(x.request({incidentId:"malformed-"+String(i++)}),/final text|answer length/);
  }
  x.models.completeSimple=()=>new Promise(()=>{x.controller.abort();});
  await assert.rejects(x.request(),/interrupted/);
  assert.equal(x.summary().requests,i+1);
  assert.equal(x.summary().measured,0);
});

test("Durable workers and advisors share the workflow budget across connections and lost replies",async t=>{
  const x=fixture(t,{maxWorkflowModelRequests:2});
  const runs=new RunSafetyLedger(x.dbPath);
  t.after(()=>runs.close());
  const id=createHash("sha256").update(JSON.stringify(["p","o","w","impl-1"])).digest("hex");
  x.runs.push({...scope,runId:"impl-1",sessionId:"durable:"+id});
  await assert.rejects(x.request({incidentId:"bad-inventory"}),/inventory is incomplete/);
  runs.reserve(id,"writer",x.limits,Date.now());
  // An old request with no usage record is still a spent request.
  runs.consume(id,"model",Date.now(),{limit:2,members:()=>[id]});
  x.models.completeSimple=async()=>{throw Error("disconnect");};
  await assert.rejects(x.request({role:"supervisor"}),/unavailable/);
  assert.throws(()=>runs.consume(id,"model",Date.now(),{
    limit:2,members:()=>[id],usage:{...scope,...model,seat:"implementer",kind:"implementation"},
  }),/Workflow model request budget/);
  await assert.rejects(x.request({incidentId:"second"}),/Workflow model request budget/);
  assert.equal(x.summary().requests,2);
  assert.equal(x.summary().unattributed,1);
  assert.equal(x.summary().rows[0].seat,"supervisor");
  x.models.completeSimple=async()=>({role:"assistant",...model,stopReason:"stop",content:[{type:"text",text:answer}]});
  assert.equal(await x.request({scope:{...scope,workflowId:"other"}}),answer);
});

test("Expired crashed advice releases only its host lease, never its claim or a Durable worker slot",t=>{
  const x=fixture(t,{maxConcurrentRuns:1,maxRunMs:1000});
  const runs=new RunSafetyLedger(x.dbPath);
  t.after(()=>runs.close());
  const record=runs.reserveAdvice(scope,"incident",x.limits);
  assert.equal(runs.hasCapacity(x.limits),false);
  assert.throws(()=>runs.reserve("b".repeat(64),"worker",x.limits,Date.now()),/Host-wide/);
  const db=new DatabaseSync(x.dbPath);
  try{db.prepare("UPDATE safety_runs SET deadline=0 WHERE key=?").run(record.key);}finally{db.close();}
  assert.equal(runs.hasCapacity(x.limits),true);
  assert.throws(()=>runs.reserveAdvice(scope,"incident",x.limits),/already reserved/);
  runs.reserve("b".repeat(64),"worker",x.limits,Date.now()-2000);
  assert.equal(runs.hasCapacity(x.limits),false);
  assert.throws(()=>runs.reserveAdvice(scope,"next",x.limits),/Host-wide/);
});

test("DAG supervisor persists Pi turns, scoped by workflow and policy, without tools",async t=>{
 const x=fixture(t),seen=[];
 const call=(n,policy="fixed",workflowId="w")=>x.request({scope:{...scope,workflowId},role:"supervisor",incidentId:"plan-"+n,
  conversation:{purpose:"dag",permissions:policy},prompt:"revision-"+n});
 x.faux.setResponses([1,2,3,4].map(()=>ctx=>{
  seen.push(ctx.messages);
  return fauxAssistantMessage(answer);
 }));
 for(const args of [[1],[2],[3,"changed"],[4,"fixed","other"]])assert.equal(await call(...args),answer);
 assert.match(JSON.stringify(seen[1]),/revision-1/);
 assert.doesNotMatch(JSON.stringify(seen.slice(2)),/revision-1/);
 assert.ok(seen.flat().every(m=>!m.toolsAdded?.length));
 assert.equal(x.summary().requests,4);
});

test("Pi automatically compacts long DAG consultations and meters the summary",async t=>{
 const x=fixture(t);
 const faux=fauxProvider({tokensPerSecond:100000,models:[{id:"faux-1",contextWindow:36000,maxTokens:4096}]});
 x.models.setProvider(faux.provider);
 let compacted=0,restored=0;
 faux.setResponses(Array.from({length:15},()=>ctx=>{
  const transcript=JSON.stringify(ctx.messages);
  if(transcript.includes("context summarization assistant")){
   compacted++;
   return fauxAssistantMessage("remember-checkpoint");
  }
  if(transcript.includes("remember-checkpoint"))restored++;
  return fauxAssistantMessage(answer);
 }));
 for(let i=1;i<=6;i++)assert.equal(await x.request({role:"supervisor",conversation:{purpose:"dag",permissions:"same"},
   incidentId:"large-"+i,prompt:"revision-"+i+"x".repeat(30000)}),answer);
 assert.ok(compacted>0);
 assert.ok(restored>0);
 assert.equal(x.summary().requests,6+compacted);
});

test("cascade memory is private to a workflow, task and tier even for identical models",async t=>{
 const x=fixture(t),seen=[];
 x.faux.setResponses([1,2,3,4].map(()=>ctx=>{
  seen.push(JSON.stringify(ctx.messages));
  return fauxAssistantMessage(answer);
 }));
 for(const [taskId,level] of [["a",0],["a",1],["b",0],["a",0]]){
   assert.equal(await x.request({conversation:{purpose:"cascade",permissions:"fixed",taskId,level},
     incidentId:"tier-"+seen.length,prompt:"decision-"+seen.length}),answer);
 }
 assert.doesNotMatch(seen[1]+seen[2],/decision-0/);
 assert.match(seen[3],/decision-0/);
 assert.equal(x.summary().requests,4);
});
