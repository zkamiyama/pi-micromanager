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
