import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {roamDashboard} from "../studio/roam.mjs";
import {activityReader} from "../studio/roam-activity.mjs";
import {NoticeCursor} from "../roam/spatial.ts";

const cases=execFileSync("lean",["-DwarningAsError=true","--run","RoamObservation.lean"],
  {cwd:new URL(".",import.meta.url),encoding:"utf8"}).trim().split("\n");
const times=[[0,5416],[7017,9521],[11517,14286],[16019,18544],[20520,22784]];
const specs=times.map((_,i)=>({id:"step-"+(i+1),title:"Step",role:"implementer",kind:"implementation",description:"Example",dependsOn:[]}));
const workflow={definition:{id:"work",title:"Work",tasks:specs},revision:1,
  tasks:Object.fromEntries(specs.map(spec=>[spec.id,{spec,status:"ready",attempts:0,qcRounds:0}]))};
const records=specs.map(({id},i)=>({id:"req-"+i,taskId:id,workflowId:"work",runId:"impl-"+id+"-1",action:"git.commit",target:"sample",headSha:"pre-commit"}));
let approvals=[];
const dashboard=roamDashboard({execute:async op=>{
  assert.equal(op,"overview");
  return {projects:[{id:"sample",tasks:[{workflow,approvals,runs:[]}]}]};
}},"workspace",()=>{});
const read=async()=> (await dashboard.snapshot()).flows[0];
const cursor=new NoticeCursor();
const heard=[];
for(const line of cases){
  const [t,expected]=line.split(" ");
  approvals=records.flatMap((a,i)=>+t<times[i][0]?[]:[{...a,state:+t<times[i][1]?"pending":"approved"}]);
  const flow=await read();
  assert.equal(specs.map(s=>Number(flow.approvals.some(a=>a.taskId===s.id))).join(""),expected);
  heard.push(...cursor.take([],flow.steps,flow.approvals,0).map(n=>n.row.taskId));
}
assert.deepEqual(heard,specs.slice(0,4).map(s=>s.id));
const resolved=await read();
approvals=[];
assert.deepEqual(await read(),resolved);
console.log("9 reads: observed 1-4 only; resolved and absent project identically with graph fixed");
const pending={...records[4],state:"pending"};
const fresh=new NoticeCursor();
let repeats=0;
for(const list of [[pending],[],[pending]]){
  approvals=list;
  const f=await read();
  repeats+=fresh.take([],f.steps,f.approvals,0).length;
}
assert.equal(repeats,1);
console.log("Same ID, omitted then restored: one notification (synthetic omission)");
const burst=new NoticeCursor();
const errors=Array.from({length:33},(_,i)=>({id:i+1,at:100+i}));
const taskId="step-1", sessionId="test", workflowId="work";
const run={taskId,sessionId,workflowId,seat:"implementer",phase:"running",runId:"impl-step-1-1",
  latestKind:"error",updatedAt:new Date(132).toISOString()};
const task={spec:specs[0],status:"running",attempts:1};
const host={label:"sample",async request(op){
  if(op==="agents.list")return [run];
  if(op==="get")return {...workflow,tasks:{[taskId]:task}};
  if(op==="auto.status")return undefined;
  assert.equal(op,"agents.history");
  return errors.map(e=>({...e,kind:"error",sessionId,text:""}));
}};
const activity=activityReader(host,"standalone","test",true);
const data=await activity({instance:"test",project:"sample",workflowId,revision:1,generation:null});
const row=data.speech[0];
assert.deepEqual(row.errors,errors.slice(1));
assert.equal(burst.take([row],[],[],0).length,32);
assert.equal(burst.take([{...row,errors}],[],[],0).length,1);
console.log("33 errors in one history read: snapshot omits first; late lower receipt recovered");
