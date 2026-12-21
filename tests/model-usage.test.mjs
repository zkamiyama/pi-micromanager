import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {RunSafetyLedger,DEFAULT_LIMITS} from "../dist/security/run-safety.js";
import {withModelBudget} from "../dist/security/model-boundary.js";

const base={projectId:"p",orchestraWorkspaceId:"o",workflowId:"wf",kind:"qc",seat:"qc",provider:"one",model:"m"};
const response={
  role:"assistant",provider:"one",model:"m",stopReason:"stop",
  content:[{type:"text",text:"private-answer-xyz"}],
  usage:{input:41,output:7,cacheRead:23,cacheWrite:11,reasoning:3,cacheWrite1h:4,
    cost:{input:.25,output:.25,cacheRead:.125,cacheWrite:.375,total:1}},
};
function summary(dir){
  const child=spawnSync(process.execPath,["dist/commands/usage.js",dir],{encoding:"utf8"});
  assert.equal(child.status,0,child.stderr);
  return JSON.parse(child.stdout);
}
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),"model-usage-"));
  const path=join(dir,"run-safety.sqlite");
  let db=new RunSafetyLedger(path);
  const now=Date.now();
  const key="a".repeat(64);
  db.reserve(key,"test",DEFAULT_LIMITS,now);
  t.after(()=>{db.close();rmSync(dir,{force:true,recursive:true});});
  return {
    get db(){return db;},dir,key,now,path,
    admit:(scope=base)=>db.consume(key,"model",now,{limit:0,members:()=>[],usage:scope}),
    reopen:()=>{db.close();db=new RunSafetyLedger(path);},
  };
}

test("A reply only completes its admission once, even with out-of-order arrivals and host restarts",t=>{
  const x=fixture(t);
  const a=x.admit(),b=x.admit();
  b(response);
  b({...response,usage:{...response.usage,input:2000}});
  assert.deepEqual(x.db.usage([x.key]),{requests:2,estimatedUsd:null});
  assert.deepEqual(x.db.usage([x.key,"missing"]),{requests:null,estimatedUsd:null});
  const partial=summary(x.dir);
  assert.equal(partial.requests,2);
  assert.equal(partial.measured,1);
  assert.equal(partial.estimatedUsd,null);
  assert.equal(partial.rows[0].knownEstimatedUsd,1);
  a(response);
  x.reopen();
  assert.deepEqual(x.db.usage([x.key]),{requests:2,estimatedUsd:2});
  const all=summary(x.dir);
  assert.equal(all.requests,2);
  assert.equal(all.estimatedUsd,2);
  assert.deepEqual(all.rows,[{project:"p",workspace:"o",workflow:"wf",seat:"qc",kind:"qc",provider:"one",model:"m",
    requests:2,measured:2,priced:2,knownInput:82,knownOutput:14,knownCacheRead:46,knownCacheWrite:22,
    knownEstimatedUsd:2,estimatedUsd:2}]);
  assert.ok(!readFileSync(x.path).includes("private-answer-xyz"));
});

test("Missing prices, old requests, malformed and lost replies remain visible across restarts",t=>{
  const x=fixture(t);
  x.db.consume(x.key,"model",x.now);
  x.admit()({...response,usage:{...response.usage,cost:{...response.usage.cost,cacheRead:0}}});
  x.admit()({...response,usage:{...response.usage,cost:undefined}});
  x.admit()({...response,usage:{...response.usage,cost:{...response.usage.cost,total:0}}});
  for(const change of [{input:-1},{input:1.1},{output:Infinity},{cacheRead:undefined},
    {input:0,cacheWrite:0,cacheRead:0,output:0}]){
    x.admit()({...response,usage:{...response.usage,...change}});
  }
  x.admit()({...response,provider:"other"});
  x.admit();
  x.db.finish(x.key,"failed");
  x.reopen();
  const result=summary(x.dir);
  assert.equal(result.requests,11);
  assert.equal(result.unattributed,1);
  assert.equal(result.measured,3);
  assert.equal(result.priced,0);
  assert.equal(result.rows[0].knownEstimatedUsd,null);
  assert.equal(result.estimatedUsd,null);
  assert.throws(()=>x.admit(),/terminal/);
  assert.equal(summary(x.dir).requests,11);
});

test("A thrown request leaves a gap, a provider error with usage is counted, independent models and roles stay separate",async t=>{
  const x=fixture(t);
  const runtime={complete:async()=>({...response,stopReason:"error"}),streamSimple(){throw Error("cannot start");}};
  const models=withModelBudget(runtime,()=>x.admit());
  assert.throws(()=>models.streamSimple(),/cannot start/);
  await models.complete();
  const scopes=[{model:"n"},{seat:"planner",kind:"synthesis"},{workflowId:"other"},{orchestraWorkspaceId:"else"}];
  for(const change of scopes){
    const key=String(scopes.indexOf(change)+1).repeat(64),usage={...base,...change};
    x.db.reserve(key,"test",DEFAULT_LIMITS,x.now);
    x.db.consume(key,"model",x.now,{limit:0,members:()=>[],usage})({...response,model:usage.model});
  }
  const result=summary(x.dir);
  assert.equal(result.rows.length,5);
  assert.equal(result.requests,6);
  assert.equal(result.measured,5);
  assert.equal(result.priced,5);
  assert.equal(result.estimatedUsd,null);
  assert.equal(result.rows.find(r=>r.requests===2).knownInput,41);
});

test("A distinct response model keeps token counts but cannot establish a price for the requested model",async t=>{
  const {calculateCost}=await import("@earendil-works/pi-ai/models");
  const x=fixture(t);
  const usage=structuredClone(response.usage);
  const requested={provider:"one",id:"m",cost:{input:2,output:10,cacheRead:1,cacheWrite:4}};
  const expected=calculateCost(requested,usage).total;
  assert.ok(expected>0);
  x.admit()({...response,usage,responseModel:"m"});
  x.admit()({...response,usage,responseModel:"unverified-alias"});
  x.reopen();
  const result=summary(x.dir);
  assert.equal(result.measured,2);
  assert.equal(result.rows[0].knownInput,82);
  assert.equal(result.rows[0].knownCacheRead,46);
  assert.equal(result.priced,1);
  assert.equal(result.rows[0].knownEstimatedUsd,expected);
  assert.equal(result.rows[0].estimatedUsd,null);
  assert.equal(result.estimatedUsd,null);
  assert.ok(!readFileSync(x.path).includes("unverified-alias"));
});
