import test from "node:test";
import assert from "node:assert/strict";
import {architectReview, parseArchitectReview} from "../dist/automation/architect-review.js";
import {localPermissions} from "../dist/core/permissions.js";
import {recoveryContext} from "../dist/automation/recovery-plan.js";

const record={projectId:"p",workflowId:"w",orchestraWorkspaceId:"o",config:{maxAttempts:6}};
const graph={definition:{id:"w",maxQcRounds:6},revision:3,tasks:{}};
for(let i=0;i<512;i++) graph.tasks["t-"+i]={spec:{id:"t-"+i,title:"task",
  dependsOn:i?[{taskId:"t-"+(i-1),gate:"qc_passed"}]:[]},
  status:i===511?"running":"passed",attempts:1,qcRounds:0};
const issue={reason:"silent",taskId:"t-511",role:"supervisor",runId:"r",reminders:2};
test("Supervisor counts the full graph and prioritizes the target and its neighbors",()=>{
  const b={...record,taskId:"t-511",phase:"running",seat:"implementer",latestText:"private"};
  const snapshot=recoveryContext(record,graph,[b,{...b,projectId:"different"}],issue);
  assert.deepEqual(snapshot.counts,{passed:511,running:1});
  assert.ok(snapshot.omittedNodes>0);
  assert.equal(snapshot.nodes.length+snapshot.omittedNodes,512);
  assert.equal(snapshot.nodes[0].id,"t-511");
  assert.equal(snapshot.nodes[1].id,"t-510");
  assert.deepEqual(snapshot.nodes[0].sessions,["implementer/running"]);
  assert.ok(!JSON.stringify(snapshot).includes("private"));
  assert.throws(()=>recoveryContext(record,graph,[],{...issue,taskId:"missing"}));
});

import {recoveryPrompt,parseRecoveryPlan} from "../dist/automation/recovery-plan.js";
test("An incident cannot authorize actions outside its host-selected set",()=>{
  const plan=(action,fault=issue)=>parseRecoveryPlan(JSON.stringify({action,advice:"Check the trace."}),fault);
  const capabilities=recoveryContext(record,graph,[],issue).capabilities;
  assert.deepEqual(capabilities.allowed,["wait","pause"]);
  assert.match(capabilities.unavailable.advise,/verified rework/);
  assert.equal(plan("wait").action,"wait");
  for(const action of ["advise","approve","release","extend","retry","pass","merge","run"])assert.throws(()=>plan(action));
  const missing={...issue,reason:"missing-qc"};
  assert.throws(()=>plan("wait",missing));
  assert.equal(plan("pause",missing).action,"pause");
  assert.equal(plan("advise",{...issue,reason:"rework"}).action,"advise");
  for(const value of ["{}",null,"private provider error",{action:"pause",advice:""},
    {action:"wait",advice:"ok",taskId:"other"},{action:"wait",advice:"x".repeat(751)}])
    assert.throws(()=>parseRecoveryPlan(JSON.stringify(value),issue),/^Error: Invalid recovery plan$/);
});
test("Architect protocol requires both parts, exact fields and a host-selected stage",()=>{
  const change="調査して修正する",check="Reproduce before and after.";
  const fix={action:"repair",change,check}, dead={action:"impasse",obstacle:"No viable repair",need:"Specify an input"};
  const parse=(v,stage="decision")=>parseArchitectReview(JSON.stringify(v),{stage});
  for(const stage of ["return","blind","decision"]){
    assert.deepEqual(parse(fix,stage),{action:"advise",advice:"Repair: "+change+" Check: "+check});
    assert.equal(parse(dead,stage).action,stage==="decision"?"pause":"advise");
    assert.equal(parse({...dead,action:"block",reason:"owner"},stage).action,"pause");
    for(const p of [fix,dead,{...dead,action:"block",reason:"authority"}]){
      const longest=Object.fromEntries(Object.keys(p).map(k=>[k,["action","reason"].includes(k)?p[k]:"x".repeat(350)]));
      assert.ok(parse(longest,stage).advice.length<=750);
    }
  }
  for(const v of [null,[],{},1,"pause",{...fix,action:"approve"},{...fix,taskId:"other"},{...fix,check:" "},
    {...fix,check:1},{...fix,check:"x".repeat(351)},{...fix,change:"\u0000"},{...dead,stage:"return"},
    {...dead,action:"block",reason:"technical"},{...dead,action:"block",reason:" owner"},{...dead,need:null},
    {action:"advise",advice:"missing proof"},{action:"pause",advice:"missing reason"}])
    assert.throws(()=>parse(v),/Invalid Architect/);
  for(const text of ["invalid"," ".repeat(8193)])assert.throws(()=>parseArchitectReview(text,{stage:"return"}));
});

test("Architect protocol never widens other recovery contexts or implicit permissions",()=>{
  const g={...graph,definition:{...graph.definition,permissions:localPermissions(true)},tasks:{
    ...graph.tasks,[issue.taskId]:{...graph.tasks[issue.taskId],spec:{...graph.tasks[issue.taskId].spec,kind:"implementation"},cascade:{limit:5}},
  }};
  const c={recovery:{},managedWorktrees:true,quality:{},runtime:"durable",test:{execution:"sandbox"},maxAttempts:6};
  const fault={taskId:issue.taskId,reason:"rework",role:"architect",failures:[{attempt:1}]};
  const r={...record,config:c}, review=architectReview(r,g,fault);
  assert.deepEqual(review,{stage:"decision",attemptsUsed:1,automaticLimit:5});
  for(const change of [{publication:{}},{automaticDiagnosis:{}},{finalization:{}},{runtime:"pi-web"},{test:{}},{quality:undefined}])
    assert.equal(architectReview({...r,config:{...c,...change}},g,fault),undefined);
  for(const permissions of [undefined,{default:"allow"},localPermissions(false),{...localPermissions(true),actions:{"git.commit":"allow"}},
    {...localPermissions(true),actions:{...localPermissions(true).actions,"git.push":"allow"}}])
    assert.equal(architectReview(r,{...g,definition:{...g.definition,permissions}},fault),undefined);
  for(const other of [issue,{...fault,role:"supervisor"},{...fault,gap:{}},{...fault,failures:[]}])
    assert.equal(architectReview(r,g,other),undefined);
  const snapshot=recoveryContext(r,g,[],fault);
  snapshot.criteria=Array(20).fill("\u0002".repeat(240));
  const prompt=recoveryPrompt(snapshot,fault,review,"Prior untrusted evidence. ");
  const data=JSON.parse(prompt.split("\n").at(-1));
  assert.deepEqual(data.capabilities.allowed,["repair","impasse","block"]);
  assert.deepEqual(data.architectReview,review);
  assert.ok(data.detailOmitted && prompt.length<=32000);
  assert.doesNotMatch(prompt,/Choose pause|exactly action and advice/);
});

test("Oversized escaped data never cuts off a recovery JSON document",()=>{
  const context=recoveryContext(record,graph,[],issue);
  context.criteria=Array(20).fill("\u0002".repeat(240));
  const prompt=recoveryPrompt(context,issue);
  assert.ok(prompt.length<32000);
  assert.equal(JSON.parse(prompt.split("\n").at(-1)).detailOmitted,true);
});
