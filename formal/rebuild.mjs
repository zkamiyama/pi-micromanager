import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {applyAction,newWorkflow} from "../dist/core/workflow.js";
import {compatibleAttempts} from "../dist/runtime/dialogue.js";
import {internalRunId} from "../dist/core/identifiers.js";

const rows=execFileSync("lean",["-DwarningAsError=true","--run","Rebuild.lean"],
  {cwd:new URL(".",import.meta.url),encoding:"utf8"}).trim().split("\n");
const bool=[false,true];
const spec={id:"a",title:"Write",role:"implementer",kind:"implementation",dependsOn:[]};
for(const used of bool)for(const attempts of [4,5,6])for(const ceiling of [5,6])for(const budget of [4,5,6]){
  const g=newWorkflow({id:"g",title:"Test",tasks:[spec],maxQcRounds:budget,
    maxParallelByRole:{implementer:1,planner:1,architect:1,reviewer:1}},"now");
  if(used)g.rebuild={taskId:"a",phase:"declined",runId:"qc"};
  Object.assign(g.tasks.a,{status:"needs_human",attempts,qcRounds:attempts,cascade:{limit:5,ceiling},
    lastQc:{runId:"qc",verdict:"fail",attempt:attempts}});
  let admitted=false;
  try{admitted=applyAction(g,{type:"claim_rebuild",taskId:"a"},"now",ceiling).rebuild.phase==="planning";}
  catch(e){assert.ok(["invalid_cascade","invalid_transition"].includes(e.code),String(e));}
  assert.equal(String(admitted),rows.shift());
}
for(const writer of bool)for(const same of bool)for(const valid of bool)for(const level of [0,1]){
  const prefix=writer?"impl":"qc";
  const job={projectId:"p",orchestraWorkspaceId:"o",workflowId:"w",taskId:"a",workspaceId:"work",
    kind:writer?"implementation":"qc",seat:writer?"implementer":"qc",model:{provider:"p",model:"m",effort:level?"high":"low"},
    runId:internalRunId(prefix,"a",2),dialogue:{scope:"x",attempt:2}};
  const prior={...job,seat:same?job.seat:"architect",runId:internalRunId(prefix,"a",1),
    model:{...job.model,effort:"low"},dialogue:{scope:"x",attempt:1}};
  const agents={getRun:()=>({...prior,...prior.model,effort:valid?"low":"high",phase:"sealed",
    requestId:"auto:review",sessionId:"id",evidenceRef:"ref"})};
  const ledger={findLaunch:()=>prior,evidence:()=>({ref:"ref",sessionId:"id"})};
  assert.equal(String(!!compatibleAttempts(job,agents,ledger).next().value),rows.shift());
}
assert.equal(rows.length,0);
console.log("Supervisor rebuild and Pi continuity: 52 matching cases");
