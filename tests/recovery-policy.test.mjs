import test from "node:test";
import assert from "node:assert/strict";
import {parseAutopilotConfig} from "../dist/automation/ledger.js";
import {assertProductionConfig} from "../dist/security/policy.js";

const base={models:Object.fromEntries(["qc","implementer","planner","architect"].map(model=>
  [model,{provider:"pi",model}])),workspaces:{code:"work"},test:{file:"node",args:["--test"]},maxAttempts:2};
const recovery={supervisor:base.models.architect};
const parse=(settings,other={})=>parseAutopilotConfig({...base,...other,recovery:settings});

test("Recovery only uses reviewed sandboxed role profiles and preserves smaller budgets",()=>{
  assert.equal("recovery" in parse(undefined),false);
  assert.deepEqual(parse(recovery).recovery,recovery);
  assert.equal(parse(recovery).maxAttempts,2);
  for(const settings of [{...recovery,architectAfter:0},{...recovery,supervisorAfter:3},
    {...recovery,architectAfter:2.2},{...recovery,supervisorAfter:10},{...recovery,execute:true},
    {supervisor:{provider:"agy",model:"default"}},{supervisor:{...base.models.qc,token:"hidden"}}])
    assert.throws(()=>parse(settings));
  assert.throws(()=>parse(recovery,{models:{...base.models,architect:base.models.qc}}),/distinct/);
  assert.throws(()=>parse(recovery,{runtime:"pi-web"}),/Durable/);
  assert.throws(()=>parse(recovery,{test:{...base.test,execution:"trusted-host"}}),/sandbox/);
  const config=parse({supervisor:{provider:"unknown",model:"unsanctioned"}});
  assert.throws(()=>assertProductionConfig({models:Object.values(base.models)},config,{}),/allowlist/);
});
