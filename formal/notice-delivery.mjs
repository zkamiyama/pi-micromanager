import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { receive } from "../roam/notice-inbox.ts";
const traces=execFileSync("lean",["-DwarningAsError=true","--run","NoticeDelivery.lean"],
  {cwd:new URL(".",import.meta.url),encoding:"utf8"}).trim().split("\n");
for(const row of traces){
 const [c,h,e,count,final]=row.split(" ").map(Number);
 let state={errors:c,requests:c,items:[],since:0};
 for(const high of [h,h,c]){
   const errors=Array.from({length:high},(_,i)=>({seq:i+1,taskId:"t",runId:"r",seat:"qc",at:i}));
   const approvals=errors.map(({seq,taskId,runId})=>({seq,taskId,runId,id:String(seq),action:"git.commit",state:"pending",event:"pending"}));
   state=receive(JSON.parse(JSON.stringify(state)),{errors,approvals,pending:false});
 }
 assert.equal(state.errors,final);
 assert.equal(state.requests,final);
 for(const prefix of ["e","a"])assert.equal(state.items.filter(i=>i.id===prefix+e).length,count);
}
console.log(traces.length,"Lean traces checked against both inbox streams");
