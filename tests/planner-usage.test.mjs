import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync,rmSync,existsSync,symlinkSync,statSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ModelRuntime} from "@earendil-works/pi-coding-agent";
import {workspace} from "../studio/workspace.mjs";

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),"mm-routing-"));
  const state=join(dir,"state"),path=join(state,"planner-usage.sqlite");
  const models=[{provider:"faux",model:"faux-1"}];
  const config={state,projects:{},models,newProjectRoot:join(dir,"projects")};
  const previous=ModelRuntime.create;
  let calls=0;
  ModelRuntime.create=async()=>({
    getModel(){return {provider:"faux",id:"faux-1"};},
    async completeSimple(){
      calls++;
      if(calls===3)throw Error("mock disconnect");
      return {role:"assistant",provider:"faux",model:"faux-1",stopReason:"stop",
        content:[{type:"text",text:calls===2?"invalid":"{\"tasks\":[],\"message\":\"private-answer-xyz\"}"}],
        usage:{input:90,output:11,cacheRead:23,cacheWrite:0,
          cost:{input:.5,output:.25,cacheRead:.25,cacheWrite:0,total:1}}};
    },
  });
  t.after(()=>{ModelRuntime.create=previous;rmSync(dir,{recursive:true,force:true});});
  return {dir,state,path,config,get calls(){return calls;},
    open:()=>workspace(config,()=>{}),
    summary(){
      const child=spawnSync(process.execPath,["dist/commands/usage.js","--planner",state],{encoding:"utf8"});
      assert.equal(child.status,0,child.stderr);
      return JSON.parse(child.stdout);
    }};
}

test("Studio records one routing call per plan, including rejected answers and lost replies",async t=>{
  const x=fixture(t);
  let w=await x.open();
  t.after(()=>w.close());
  const plan=()=>w.execute("plan",{text:"private-prompt-xyz"});
  const unavailable=spawnSync(process.execPath,["dist/commands/usage.js","--planner",x.state],{encoding:"utf8"});
  assert.equal(unavailable.status,1);
  assert.match(unavailable.stderr,/Planning usage unavailable/);
  assert.equal(existsSync(x.path),false);
  assert.equal((await plan()).message,"private-answer-xyz");
  assert.equal(x.summary().estimatedUsd,1);
  await w.close();
  w=await x.open();
  await assert.rejects(plan(),/invalid JSON/);
  await assert.rejects(plan(),/request failed/);
  const report=x.summary();
  assert.equal(report.source,"studio-routing");
  assert.equal(report.requests,3);
  assert.equal(report.measured,2);
  assert.equal(report.priced,2);
  assert.equal(report.estimatedUsd,null);
  assert.equal(report.rows[0].knownEstimatedUsd,2);
  assert.equal(report.rows[0].knownCacheRead,46);
  assert.equal(report.rows[0].workflow,"");
  assert.equal(x.calls,3);
  assert.equal(existsSync(join(x.state,"run-safety.sqlite")),false);
  assert.equal(statSync(x.path).mode&0o777,0o600);
  assert.ok(!readFileSync(x.path).includes("private-"));
});

test("Studio refuses an unsafe planner database before any model call",async t=>{
  const x=fixture(t),w=await x.open();
  t.after(()=>w.close());
  symlinkSync(join(x.dir,"other"),x.path);
  await assert.rejects(w.execute("plan",{text:"task"}),/Unsafe planner usage/);
  assert.equal(x.calls,0);
  assert.equal(existsSync(join(x.dir,"other")),false);
});
