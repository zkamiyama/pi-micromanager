import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { nextAttempt } from "../dist/automation/attempt.js";

const rows = execFileSync("lean", ["-DwarningAsError=true","--run","NextAttempt.lean"],
  {cwd:new URL(".",import.meta.url),encoding:"utf8"}).trim().split("\n");
const levels = ["low","medium","high","xhigh","max"];
const base = {provider:"test",model:"0",effort:"low"};
let n=0;
for(const task of [0,1]) for(const role of ["implementer","qc"])
for(const manual of [false,true]) for(const enabled of [false,true])
for(let failures=0;failures<8;failures++){
  const empty={version:0,implementer:null,qc:null,auto:null};
  const policies=[{...empty,implementer:manual?{...base,model:"1",effort:"xhigh"}:null,
    auto:enabled?{...base,levels}:null},empty];
  const {model,after}=nextAttempt(policies[task],role,base,failures);
  policies[task]=after;
  assert.equal(rows[n++], [model.model,levels.indexOf(model.effort),!!policies[0].implementer].join(" "));
}
assert.equal(n,128);
console.log(n,"next-attempt transitions matched Lean");
