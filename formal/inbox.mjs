import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { actionable, disposition } from "../roam/inbox-policy.ts";
const cases = execFileSync("lean", ["-DwarningAsError=true", "--run", "Inbox.lean"], {
  cwd: new URL(".", import.meta.url), encoding: "utf8",
}).trim().split("\n");
assert.equal(new Set(cases).size,44);
for(const row of cases){
  const [kind,needed,active,answered,expected]=row.split(" ");
  assert.equal(actionable(kind),needed==="true");
  assert.equal(disposition(active==="true",answered==="true"),expected);
}
console.log("44 native Inbox policy cases matched Lean");
const {incidentPage}=await import("../studio/roam-incidents.mjs");
const traces=execFileSync("lean",["-DwarningAsError=true","--run","Incidents.lean"],{
  cwd:new URL(".",import.meta.url), encoding:"utf8",
}).trim().split("\n");
assert.equal(new Set(traces).size,128);
for(const line of traces){
 const [review,task,run,accepted,resume,receipt,enabled,attach,restart]=line.split(" ").map(x=>x==="true");
 const {items}=incidentPage({errors:[],reviews:[{token:"a",event:"review",taskId:"t",runId:"r",at:1}],
  owner:{rows:[{id:"id",kind:"recovery",reviewId:review?"a":"b",taskId:task?"t":"u",runId:run?"r":"s",
    at:2,label:resume?"resume":"rejected",answered:accepted?3:null}],
    starts:enabled?[{reply:receipt?"id":"other",generation:1,at:4}]:[]}});
 const steps=items.flatMap(x=>x.steps);
 assert.equal(!!steps.find(x=>x.event==="recovery").parent,attach);
 assert.equal(!!steps.find(x=>x.event==="started")?.parent,restart);
 for(const item of items)item.steps.forEach((step,i)=>assert.ok(!step.parent||step.parent<=i));
}
console.log("128 incident ancestry cases matched Lean");
