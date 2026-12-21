import test from "node:test";
import assert from "node:assert/strict";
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
test("Oversized escaped data never cuts off a recovery JSON document",()=>{
  const context=recoveryContext(record,graph,[],issue);
  context.criteria=Array(20).fill("\u0002".repeat(240));
  const prompt=recoveryPrompt(context,issue);
  assert.ok(prompt.length<32000);
  assert.equal(JSON.parse(prompt.split("\n").at(-1)).detailOmitted,true);
});
