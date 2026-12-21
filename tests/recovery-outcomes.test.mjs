import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AutopilotEngine } from "../dist/automation/engine.js";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { digest } from "../dist/automation/quality.js";
import { recoveryHandoffs } from "../dist/automation/report-recovery.js";
import { recoveryOutcomes, recoveryProofs } from "../dist/automation/recovery-outcomes.js";
import { WorkflowStore } from "../dist/core/store.js";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { DurableRunHost } from "../dist/runtime/durable-runner.js";
import { RunSafetyLedger, DEFAULT_LIMITS } from "../dist/security/run-safety.js";

const row = (event, at = 1, taskId = "api") => ({
  at, taskId, event, role: event === "advise" ? "architect" : "host", summary: "private material",
});
const history = [row("recovered",9),row("recheck",8),row("qc_ack",7),row("nudge",6),
  row("nudge",5),row("advise",4),row("review",3),row("failed",2),row("stale",1)];

// Exercise actual workflow commits and evidence joins. The model, host test
// results, intervention events and Durable completion records are simulated.
async function fixture(t, fault) {
  const missing = fault === "missing";
  const dataDirectory = mkdtempSync(join(tmpdir(),"recovery-outcomes-"));
  const store = new WorkflowStore(join(dataDirectory,"workflows.sqlite"));
  const ledger = new AutopilotLedger(join(dataDirectory,"autopilot.sqlite"));
  const agents = new AgentRegistry(join(dataDirectory,"agents.sqlite"));
  const safety = new RunSafetyLedger(join(dataDirectory,"run-safety.sqlite"));
  const durable = new DurableRunHost({ dataDirectory, agents, ledger });
  const scope = ["p","o","wf"];
  const model = {provider:"faux",model:"fixture"};
  store.create("p","o",{
    id:"wf",title:"Repair API",maxQcRounds:1,
    maxParallelByRole:{implementer:1,reviewer:1,architect:1,planner:1},
    tasks:[{id:"api",title:"API",role:"implementer",kind:"implementation",dependsOn:[]}],
  });
  ledger.save(...scope,{
    runtime:"durable",models:{implementer:model,architect:{...model,model:"advisor"},qc:model,planner:model},
    ...(missing?{recovery:{supervisor:model}}:{}),
    workspaces:{api:"work"},test:{file:"node",args:["--test"]},maxAttempts:1,
  });
  ledger.setStatus(...scope,true,"Enabled");
  const engine = new AutopilotEngine(store,agents,ledger,{
    async launch(job){
      const key = digest(JSON.stringify([...scope,job.runId]));
      const reservation = {...job,requestId:"auto:"+job.runId};
      agents.reserve(reservation);
      const b = agents.assign(reservation,"durable:"+key);
      agents.update(b,"running",model);
      safety.reserve(key,"fixture",DEFAULT_LIMITS,Date.now());
      safety.finish(key,fault === "uncertain" && job.kind === "qc" ? "uncertain" : "completed");
      if(job.kind === "qc" && !(missing && job.runId==="qc-api-1")) ledger.recordReport(b,{
        kind:"qc",runId:b.runId,verdict:"pass",summary:"Synthetic result",at:Date.now(),
      });
      agents.record(b,{kind:"agent_settled",text:"done",sequence:1,at:Date.now()});
      return agents.getRun(...scope,b.runId);
    },
    ...(missing?{
      assertCompleted:b=>durable.assertProvedCompleted(b),
      checkSnapshot:async(_b,sha)=>assert.equal(sha,"a".repeat(40)),
    }:{}),
    async verify(b){
      return {headSha:"a".repeat(40),clean:true,testsCompleted:true,
        testsPassed:!(fault === "hostFail" && b.seat === "qc"),details:"Synthetic suite"};
    },
  });
  t.after(async()=>{
    await engine.stop();
    await durable.close();
    safety.close(); agents.close(); ledger.close(); store.close();
    rmSync(dataDirectory,{recursive:true,force:true});
  });
  const record = ledger.get(...scope);
  for(let i=0;i<5;i++) await engine.tick(record);
  if(missing){
    t.mock.timers.tick(10);
    await engine.tick(record);
  }
  const workflow = store.get(...scope), known = agents.listWorkflow(...scope,"all");
  const observed = recoveryHandoffs(ledger,known,Infinity);
  const prove = (runs=known) => recoveryProofs(record,workflow,runs,ledger,store,missing?observed:history,durable);
  return { workflow,known,prove,observed };
}

test("Recovery counts unique intervened Tasks and later sealed QC independently of activity retention",async t=>{
  const {workflow,prove} = await fixture(t);
  assert.equal(workflow.tasks.api.status,"passed");
  workflow.events = [];
  const proofs = prove(), observed = recoveryOutcomes(history,workflow,proofs);
  assert.deepEqual(observed.tasks,{intervened:1,qcAcknowledged:1,reportRecovered:1,
    verifiedPassed:1,held:0,needsHuman:0,pending:0,unknown:0});
  assert.equal(observed.events.nudge,2);
  assert.equal(observed.events.failed,1);
  assert.ok(!JSON.stringify(observed).includes("private"));
  assert.equal(recoveryOutcomes([row("qc_ack"),row("recovered")],workflow,proofs).tasks.intervened,0);
  assert.equal(recoveryOutcomes(history,workflow).tasks.unknown,1);
  for(const offset of [0,1]){
    const late = [row("nudge",proofs.get("api").at+offset)];
    assert.equal(recoveryOutcomes(late,workflow,proofs).tasks.unknown,1);
  }
  workflow.tasks.api.lastQc.headSha = "b".repeat(40);
  assert.equal(recoveryOutcomes(history,workflow,proofs).tasks.unknown,1);
  assert.equal(prove().size,0);
});

test("Unsealed, aborted, missing and misbound Runs leave recovery unverified",async t=>{
  const {workflow,known,prove} = await fixture(t);
  for(const role of ["implementer","qc"]){
    for(const patch of [{phase:"settled"},{abortRequested:1},{sessionId:"other"},{evidenceRef:"wrong"},
      {projectId:"other"},{requestId:"manual"},{workspaceId:"other"},{taskId:"other"}]){
      const altered = known.map(b=>b.seat===role ? {...b,...patch} : b);
      assert.equal(recoveryOutcomes(history,workflow,prove(altered)).tasks.unknown,1);
    }
    assert.equal(prove(known.filter(b=>b.seat!==role)).size,0);
  }
});

test("A host failure overrides PASS and an uncertain Durable result never earns credit",async t=>{
  for(const fault of ["hostFail","uncertain"]){
    const {workflow,prove} = await fixture(t,fault);
    const {tasks} = recoveryOutcomes(history,workflow,prove());
    assert.equal(tasks.verifiedPassed,0);
    assert.equal(fault==="hostFail"?tasks.needsHuman:tasks.unknown,1);
  }
});

test("Queued reminders, acknowledgments, holds and missing Tasks cannot inflate pass counts",()=>{
  const task = status=>({status,spec:{kind:"implementation"}});
  const workflow = { tasks:{ api:task("held"), other:task("running") } };
  const rows = [row("nudge"),row("qc_ack",3),row("wait",3),row("pause",4),row("nudge",2,"other"),
    row("qc_ack",1,"other"),row("review",5,"missing"),row("advise",1,"toString")];
  assert.equal(recoveryOutcomes(rows,workflow).events.wait,1);
  assert.deepEqual(recoveryOutcomes(rows,workflow).tasks,{intervened:4,qcAcknowledged:1,
    reportRecovered:0,verifiedPassed:0,held:1,needsHuman:0,pending:1,unknown:2});
});


test("One missing report followed by a successful read-only retry counts once from real handoff receipts",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.now()});
  const {workflow,observed,prove} = await fixture(t,"missing");
  const {events,tasks} = recoveryOutcomes(observed,workflow,prove());
  assert.equal(events.qc_ack,2);
  assert.equal(events.recheck,1);
  assert.equal(events.recovered,1);
  assert.equal(tasks.intervened,1);
  assert.equal(tasks.reportRecovered,1);
  assert.equal(tasks.verifiedPassed,1);
  assert.equal(workflow.tasks.api.attempts,1);
});
