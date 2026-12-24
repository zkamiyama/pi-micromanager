import assert from "node:assert/strict";
import test from "node:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {AutopilotLedger} from "../dist/automation/ledger.js";
import {fixture} from "./helpers/roam-node.mjs";
import {compatibleAttempts} from "../dist/runtime/dialogue.js";
import {internalRunId} from "../dist/core/identifiers.js";

const base={provider:"pi",model:"astra",effort:"low"};
const config={models:Object.fromEntries(["implementer","qc","planner","architect"].map(k=>[k,base])),
  workspaces:{code:"work"},test:{file:"node",args:["--test"]},maxAttempts:6};
const auto={...base,levels:["low","medium","high","xhigh","max"]};
const manual={provider:"pi",model:"luna",effort:"high"};

test("next seat is consumed atomically with its frozen launch, across retries, sibling starts and restarts",t=>{
 const root=mkdtempSync(join(tmpdir(),"attempt-"));
 const open=()=>new AutopilotLedger(join(root,"ledger.db"));
 let db=open();
 t.after(()=>{db.close();rmSync(root,{recursive:true,force:true})});
 const scope=["p","o","w"],key=[...scope,"a"];
 const {generation}=db.save(...scope,config);
 const profile=()=>db.attemptPolicy(...key);
 const job=(runId,seat="implementer",taskId="a")=>({projectId:"p",orchestraWorkspaceId:"o",workflowId:"w",taskId,seat,
   runId,kind:seat==="qc"?"qc":"implementation",model:base,prompt:"scope",workspaceId:"work",controlGeneration:generation});
 const current=job("running");
 db.reserveAttempt(current,0);
 const choice={...profile(),auto,implementer:manual,qc:{...base,effort:"max"}};
 db.saveAttempt(...key,generation,choice);
 const other=open();
 assert.throws(()=>other.saveAttempt(...key,generation,choice),/generation/);
 other.close();
 assert.deepEqual(db.reserveAttempt(current,1).model,base);
 assert.deepEqual(db.reserveAttempt(job("sibling","implementer","b"),3).model,base);
 assert.deepEqual(db.reserveAttempt(job("qc","qc"),1).model.effort,"max");
 assert.deepEqual(profile().implementer,manual);
 assert.equal(profile().qc,null);
 assert.throws(()=>db.reserveAttempt({...job("oversize"),prompt:"x".repeat(40001)},2),/budget/);
 db.close();db=open();
 assert.deepEqual(db.reserveAttempt(job("next"),1).model,manual);
 assert.equal(profile().implementer,null);
 assert.deepEqual(db.reserveAttempt(job("next"),3).model,manual);
 assert.deepEqual(db.reserveAttempt(job("following"),2).model,{...base,effort:"high"});
 assert.equal(db.reserveAttempt(job("cap"),20).model.effort,"max");
 assert.equal(db.reserveAttempt(job("cleared"),0).model.effort,"low");
 db.saveAttempt(...key,generation,{...profile(),auto:null});
 assert.deepEqual(db.reserveAttempt(job("disabled"),3).model,base);
 for(const s of [["other","o","w","a"],["p","o","other","a"],["p","other","w","a"]])
   assert.equal(db.attemptPolicy(...s).version,0);
});

test("same model cannot import another seat's conversation",()=>{
 const qc={projectId:"p",orchestraWorkspaceId:"o",workflowId:"w",taskId:"a",seat:"qc",kind:"qc",model:base,
   runId:internalRunId("qc","a",2),workspaceId:"work",dialogue:{attempt:2,scope:"x"}};
 for(const seat of ["architect","implementer","qc"]){
   const prior={...qc,seat,runId:internalRunId("qc","a",1),dialogue:{attempt:1,scope:"x"}};
   const agents={getRun:()=>({...prior,...base,phase:"sealed",requestId:"auto:review",sessionId:"id",evidenceRef:"ref"})};
   const ledger={findLaunch:()=>prior,evidence:()=>({ref:"ref",sessionId:"id"})};
   assert.equal([...compatibleAttempts(qc,agents,ledger)].length,seat==="qc"?1:0);
 }
});

test("node editor rejects stale and unsupported settings and restores only its own task",async t=>{
 const x=await fixture(t,{getModel:(provider,id)=>({provider,id,reasoning:true})});
 await x.pause();
 const at=await x.target();
 const list=await x.call("roles.list",{project:at.project});
 const read=async target=>x.call("node.attempt",{...target,change:null});
 const before=await read(at);
 const change={version:before.version,catalog:list.revision,implementer:{index:0,effort:"high"},qc:null,auto:true};
 for(const bad of [{version:999},{catalog:"old"},{implementer:{index:1,effort:"low"}},{qc:{index:0,effort:"max"}}])
   assert.equal((await x.rpc("node.attempt",{...at,change:{...change,...bad}})).ok,false);
 const saved=await x.call("node.attempt",{...at,change});
 assert.equal(saved.implementer.effective.effort,"high");
 assert.equal((await x.rpc("node.attempt",{...at,change})).ok,false);
 await x.restart();
 assert.deepEqual(await read(await x.target()),saved);
 assert.equal((await read({...await x.target(),taskId:"step-2"})).auto,false);
});
