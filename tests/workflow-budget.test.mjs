import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import test from "node:test";
import {RunSafetyLedger,DEFAULT_LIMITS,validateRunLimits} from "../dist/security/run-safety.js";

test("Two ledger connections cannot spend the last shared request twice", t=>{
  const dir=mkdtempSync(join(tmpdir(),"workflow-request-limit-"));
  const a=new RunSafetyLedger(join(dir,"s.sqlite")),b=new RunSafetyLedger(join(dir,"s.sqlite"));
  t.after(()=>{a.close();b.close();rmSync(dir,{recursive:true,force:true});});
  const now=Date.now(),one="1".repeat(64),two="2".repeat(64),three="3".repeat(64);
  const scope={limit:2,members:()=>[one,two,three,one]};
  a.reserve(one,"writer",DEFAULT_LIMITS,now);
  a.consume(one,"model",now);
  a.finish(one,"failed");
  b.reserve(two,"review",{...DEFAULT_LIMITS,maxWorkflowModelRequests:2},now);
  a.reserve(three,"retry",{...DEFAULT_LIMITS,maxWorkflowModelRequests:2},now);
  b.consume(two,"tool",now);
  b.consume(two,"model",now,scope);
  assert.throws(()=>a.consume(three,"model",now,{...scope,limit:3}),/Workflow model request budget/);
  assert.equal(b.get(three).requests,0);
  assert.equal(b.get(three).outcome,"failed");
  assert.equal(b.get(two).requests,1);
  assert.equal(b.get(two).tools,1);
});

test("Missing historical usage fails closed, disabled ceilings skip membership lookup",t=>{
  const dir=mkdtempSync(join(tmpdir(),"workflow-request-scope-"));
  const db=new RunSafetyLedger(join(dir,"s.sqlite"));
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  const now=Date.now(),key="4".repeat(64);
  db.reserve(key,"existing",DEFAULT_LIMITS,now);
  db.consume(key,"model",now,{limit:0,members:()=>assert.fail("unnecessary inventory read")});
  assert.throws(()=>db.consume(key,"model",now,{limit:5,members:()=>[key,"5".repeat(64)]}),/incomplete/);
  assert.equal(db.get(key).requests,1);
  assert.equal(db.get(key).outcome,"failed");
  for(const limit of [-1,1.1,null,"12",1000001])
    assert.throws(()=>validateRunLimits({...DEFAULT_LIMITS,maxWorkflowModelRequests:limit}),/Invalid run budget/);
});
