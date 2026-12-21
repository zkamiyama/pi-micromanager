import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
import {stage,retryAllowed} from "../dist/core/cascade.js";
const rows=execFileSync("lean",["--run","Cascade.lean"],{cwd:new URL(".",import.meta.url),encoding:"utf8"}).trim().split("\n");
for(const row of rows){
  const [n,a,k,permit,level,ok]=row.split(" ");
  assert.equal(stage(+n,+a,+k),+level,row);
  assert.equal(retryAllowed(+n,{limit:+a + +k + 1,ceiling:10,permit:+permit}),ok==="true",row);
}
assert.equal(new Set(rows).size,3168);
console.log("Cascade:",rows.length,"Lean cases");
const {checkedVerdict}=await import("../dist/core/cascade.js");
for(const host of [true,false])for(const verdict of ["pass","fail","inconclusive"])
  assert.equal(checkedVerdict(host,verdict)==="pass",host&&verdict==="pass");
