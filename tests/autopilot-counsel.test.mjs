import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkflowStore } from "../dist/core/store.js";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { AutopilotEngine } from "../dist/automation/engine.js";
import { failureHistory } from "../dist/automation/counsel.js";

const ids = ["project", "studio", "workflow"];
const profile = model => ({provider:"faux", model});
const defaults = { supervisor:profile("supervisor") };

function fixture(t, {recovery = defaults, maxAttempts = 6, maxQcRounds = 6} = {}) {
  const dir = mkdtempSync(join(tmpdir(),"mm-counsel-"));
  const store = new WorkflowStore(join(dir,"workflow.sqlite"));
  const registry = new AgentRegistry(join(dir,"registry.sqlite"));
  const ledger = new AutopilotLedger(join(dir,"ledger.sqlite"));
  t.after(() => {
    ledger.close();
    registry.close();
    store.close();
    rmSync(dir, {recursive:true,force:true});
  });
  store.create(ids[0], ids[1], {
    id:ids[2], title:"Prepare a release", maxQcRounds,
    maxParallelByRole:{implementer:1, reviewer:1, planner:1, architect:1},
    tasks:[{id:"api", title:"Implement", kind:"implementation", role:"implementer", dependsOn:[]}],
  });
  ledger.save(...ids, {
    workspaces:{api:"linked"},
    models:{implementer:profile("writer"),qc:profile("reviewer"),architect:profile("architect"),planner:profile("planner")},
    test:{file:"node", args:["--test"]}, maxAttempts,
    ...(recovery ? {recovery} : {}),
  });
  ledger.setStatus(...ids,true,"running");
  const task = () => store.get(...ids).tasks.api;
  const status = () => ledger.get(...ids);
  const known = () => registry.listWorkflow(...ids);
  const history = (bindings=known()) => failureHistory(status(),task(),bindings,ledger,store);
  const launches = [];
  let verification;
  const port = {
    async launch(job) {
      launches.push(job);
      const {projectId,orchestraWorkspaceId,workflowId,taskId,runId,workspaceId,seat} = job;
      const reservation = {projectId,orchestraWorkspaceId,workflowId,taskId,runId,workspaceId,seat,requestId:"auto:"+runId};
      registry.reserve(reservation);
      registry.assign(reservation,"session-"+runId);
      return registry.update(registry.getRun(...ids,runId),"running");
    },
    async verify(){return verification;},
  };
  const engine = new AutopilotEngine(store,registry,ledger,port);
  const tick = () => engine.tick(status());
  async function settle(kind, testsPassed, completed, verdict) {
    const {runId} = launches.at(-1);
    assert.equal(launches.at(-1).kind,kind);
    const binding = registry.getRun(...ids,runId);
    verification = {headSha:String(task().attempts).repeat(40),clean:true,testsPassed,
      testsCompleted:completed,details:"Checks verified for "+runId+" "+
        "X".repeat(500)+" redactedFailure=fixture check privateDiagnostic=do-not-disclose"};
    if (verdict) ledger.recordReport(binding,{kind:"qc",runId,verdict,summary:"Review "+runId,at:Date.now()});
    registry.record(binding,{kind:"agent_settled",sequence:1,at:Date.now(),text:"Agent settled"});
    await tick();
    assert.equal(registry.getRun(...ids,runId).phase,"sealed",status().status);
  }
  async function attempt({verdict,completed=true,hostReject=false} = {}) {
    await tick(); await tick();
    await settle("implementation",!!verdict,verdict ? true : completed);
    if (verdict) {
      await tick();
      await settle("qc",!hostReject,completed,verdict);
    }
  }
  return {status,task,known,history,attempt,ledger,store,port,launches,tick};
}

test("Count sealed failures once in attempt order, including host overrides of QC",async t => {
  const x = fixture(t);
  await x.attempt();
  await x.attempt({verdict:"fail"});
  await x.attempt({verdict:"pass",hostReject:true});
  assert.deepEqual(x.history(x.known().reverse()).map(f=>[f.attempt,f.runId,f.kind,f.headSha]),[
    [1,"impl-api-1","implementation","1".repeat(40)],
    [2,"qc-api-2","qc","2".repeat(40)],
    [3,"qc-api-3","qc","3".repeat(40)],
  ]);
  assert.equal(x.history()[0].summary,"Host checks failed. redactedFailure=fixture check");
  assert.equal(x.history()[1].summary,"Review qc-api-2");
  assert.equal(x.history()[2].summary,"Host checks failed. redactedFailure=fixture check");
  for(const patch of [{phase:"settled"},{requestId:"manual"},{evidenceRef:"wrong"},{projectId:"other"}]) {
    const history = x.history(x.known().map(b => b.runId==="qc-api-2" ? {...b,...patch} : b));
    assert.deepEqual(history.map(f=>f.attempt),[3]);
  }
  assert.deepEqual(x.history(x.known().filter(b=>b.runId!=="impl-api-3")),[]);
});

test("Unknown host outcomes, inconclusive reviews and passing runs break the streak",async t => {
  const x = fixture(t);
  await x.attempt();
  await x.attempt({completed:false});
  assert.deepEqual(x.history(),[]);
  await x.attempt({verdict:"inconclusive"});
  assert.deepEqual(x.history(),[]);
  await x.attempt({verdict:"fail",hostReject:true,completed:false});
  assert.deepEqual(x.history(),[]);
  await x.attempt({verdict:"fail"});
  assert.deepEqual(x.history().map(f=>f.attempt),[5]);
  await x.attempt({verdict:"pass"});
  assert.deepEqual(x.history(),[]);
});
