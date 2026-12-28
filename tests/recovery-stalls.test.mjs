import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxProvider, fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { RecoverySupervisor } from "../dist/automation/recovery-supervisor.js";
import { WorkflowStore } from "../dist/core/store.js";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { DurableRunHost } from "../dist/runtime/durable-runner.js";

async function until(check) {
  const end = performance.now() + 5000;
  while (!check()) {
    if (performance.now() > end) throw Error("Expected recovery event did not arrive");
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

// Exercise the real worker, Pi inbox and host ledgers. Only the provider,
// supervisor response, observation delay and clock are test controls.
async function fixture(t, action, maxConcurrentRuns = 2) {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
  const dir = mkdtempSync(join(tmpdir(), "mm-stalls-")), cwd = join(dir, "work"), dataDirectory = join(dir, "data");
  mkdirSync(cwd);
  mkdirSync(dataDirectory);
  const agents = new AgentRegistry(join(dataDirectory, "agents.sqlite"));
  const ledger = new AutopilotLedger(join(dataDirectory, "ledger.sqlite"));
  const store = new WorkflowStore(join(dataDirectory, "store.sqlite"));
  const scope = ["p", "o", "w"], state = () => ledger.get(...scope), graph = () => store.get(...scope);
  const history = () => ledger.recovery.history(state()).map(row => row.event);
  const worker = { provider: "faux", model: "faux-1" }, supervisorModel = { provider: "test", model: "supervisor" };
  store.create("p","o",{
    id:"w",title:"Workflow",maxQcRounds:3,
    maxParallelByRole:{implementer:2,reviewer:2,architect:1,planner:1},
    tasks:[{id:"api",title:"Build API",kind:"implementation",role:"implementer",dependsOn:[]}],
  });
  store.act(...scope,graph().revision,"initial",{type:"start",taskId:"api"});
  ledger.save(...scope,{
    workspaces:{api:"linked"}, maxAttempts:3, maxConcurrentRuns, test:{file:"node",args:["--test"]},
    models:{implementer:worker,planner:worker,qc:worker,architect:{provider:"test",model:"architect"}},
    recovery:{supervisor:supervisorModel},
  });
  ledger.setStatus(...scope,true,"running");
  const first = Promise.withResolvers(), review = Promise.withResolvers(), wait = Promise.withResolvers();
  const second = Promise.withResolvers(), pending = { value:false };
  const faux = fauxProvider({tokensPerSecond:100000}), models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    async () => { await first.promise; return fauxAssistantMessage("Work resumed"); },
    async () => { await second.promise; return fauxAssistantMessage("Processed first reminder"); },
    fauxAssistantMessage("Processed second reminder"),
  ]);
  const reviews = [], stalls = [];
  let waiting = false;
  const durable = new DurableRunHost({
    dataDirectory, agents, ledger, models,
    changed(){}, wake(){}, activity:(b,e)=>agents.record(b,e), report:(b,r)=>ledger.recordReport(b,r),
    canNudge:b=>supervisor.canNudge(b), onNudge:(b,n)=>ledger.recovery.reminder(b,n),
    onStall(b,detail){ stalls.push(detail); supervisor.stall(b,detail); },
  });
  const supervisor = new RecoverySupervisor({
    dataDirectory, store, agents, ledger, durable, permissions:{hasPending:()=>pending.value}, signal:new AbortController().signal,
    homeFeedback:workflowId=>workflowId==="w"?["api · Resume scheduling"]:[],
    async request(req) {
      req.assertAdmitted();
      reviews.push(req);
      await review.promise;
      if(action==="cite")return JSON.stringify({action,source:"criterion"});
      return JSON.stringify({action,advice:"Check the provider and review input receipts."});
    },
    async delay(){ waiting=true; await wait.promise; },
  });
  t.after(async () => {
    first.resolve(); second.resolve(); review.resolve(); wait.resolve();
    await supervisor.close(); await durable.close();
    agents.close(); ledger.close(); store.close();
    rmSync(dir,{recursive:true,force:true});
  });
  const reservation = {projectId:"p",orchestraWorkspaceId:"o",workflowId:"w",taskId:"api",runId:"impl-api-1",
    seat:"implementer",workspaceId:"linked",requestId:"auto:impl-api-1"};
  const job = {kind:"implementation",model:worker,prompt:"Implement the API"};
  ledger.recordLaunch({...job,...reservation,controlGeneration:state().generation});
  const binding = await durable.launch({...job,cwd,reservation});
  const current = () => agents.getRun(...scope,binding.runId);
  await until(()=>faux.state.callCount===1);
  const escalate = async () => {
    t.mock.timers.tick(300_000);
    await until(()=>history().length===1);
    t.mock.timers.tick(180_000);
    await until(()=>history().length===2);
    t.mock.timers.tick(180_000);
    await until(()=>stalls.length===1);
    assert.equal(faux.state.callCount,1);
    assert.equal(current().phase,"running");
    assert.equal(stalls[0].reminders,2);
    assert.equal(stalls[0].reason,"silent");
  };
  return { current, state, graph, history, ledger, store, durable, supervisor, supervisorModel,
    reviews, stalls, escalate, first, second, review, wait, pending, waiting:()=>waiting };
}

test("Two undelivered reminders trigger one read-only supervisor review and pause only admission", async t=>{
  const x=await fixture(t,"pause");
  await x.escalate();
  x.supervisor.stall(x.current(),x.stalls[0]);
  assert.equal(x.reviews.length,1);
  assert.equal(x.reviews[0].role,"supervisor");
  assert.deepEqual(x.reviews[0].model,x.supervisorModel);
  const context=JSON.parse(x.reviews[0].prompt.split("\n").at(-1));
  assert.deepEqual(context.homeDecisions,["api · Resume scheduling"]);
  assert.equal(context.reminders,2);
  assert.equal(context.runId,x.current().runId);
  x.review.resolve();
  await until(()=>!x.state().enabled);
  assert.deepEqual(x.history(),["pause","review","nudge","nudge"]);
  assert.equal(x.current().phase,"running");
  assert.equal(x.graph().tasks.api.attempts,1);
  assert.equal(x.graph().tasks.api.lastQc,undefined);
  assert.throws(()=>x.durable.assertProvedCompleted(x.current()));
});

test("A single final observation ends in pause if the worker remains silent",async t=>{
  const x=await fixture(t,"wait");
  await x.escalate();
  x.review.resolve();
  await until(x.waiting);
  assert.ok(x.state().enabled);
  assert.ok(x.ledger.recovery.interrupted(x.state()));
  x.wait.resolve();
  await until(()=>!x.state().enabled);
  assert.deepEqual(x.history(),["pause","wait","review","nudge","nudge"]);
  assert.equal(x.reviews.length,1);
});

test("Proved settlement during the observation window clears restart uncertainty without granting QC",async t=>{
  const x=await fixture(t,"wait");
  await x.escalate();
  x.review.resolve();
  await until(x.waiting);
  x.first.resolve(); x.second.resolve();
  await until(()=>x.current().phase==="settled");
  x.durable.assertProvedCompleted(x.current());
  x.wait.resolve();
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(x.state().enabled);
  assert.equal(x.ledger.recovery.interrupted(x.state()),false);
  assert.deepEqual(x.history(),["progress","wait","review","nudge","nudge"]);
  assert.equal(x.graph().tasks.api.status,"running");
  assert.equal(x.graph().tasks.api.lastQc,undefined);
});

test("An intervention during review discards the stale result and preserves the human barrier", async t=>{
  const x=await fixture(t,"pause");
  await x.escalate();
  x.store.act("p","o","w",x.graph().revision,"human",{
    type:"request_intervention",targetTaskId:"api",interventionId:"human",
    afterQcRunId:"next",instruction:"Inspect the contract before continuing",
  });
  x.review.resolve();
  await until(()=>x.history().includes("stale"));
  assert.ok(x.state().enabled);
  assert.equal(x.supervisor.canNudge(x.current()),false);
  assert.equal(x.graph().amendments[0].status,"planning");
});

test("A saturated workflow stops admission without launching the supervisor",async t=>{
  const x=await fixture(t,"wait",1);
  await x.escalate();
  await until(()=>!x.state().enabled);
  assert.equal(x.reviews.length,0);
  assert.deepEqual(x.history(),["nudge","nudge"]);
  assert.equal(x.current().phase,"running");
});

test("Real model progress during observation clears the pending wait but not the completion gate",async t=>{
  const x=await fixture(t,"wait");
  await x.escalate();
  x.review.resolve();
  await until(x.waiting);
  x.first.resolve();
  await until(()=>x.durable.liveness(x.current())?.lastProgressAt>x.stalls[0].lastProgressAt);
  x.wait.resolve();
  await until(()=>x.history().includes("progress"));
  assert.equal(x.ledger.recovery.interrupted(x.state()),false);
  assert.ok(x.state().enabled);
  assert.equal(x.current().phase,"running");
  assert.throws(()=>x.durable.assertProvedCompleted(x.current()));
});

test("A pending approval blocks both the reminder queue and supervisor dispatch",async t=>{
  const x=await fixture(t,"pause");
  x.pending.value=true;
  assert.equal(x.supervisor.canNudge(x.current()),false);
  t.mock.timers.tick(900_000);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(x.history(),[]);
  assert.equal(x.reviews.length,0);
  assert.ok(x.state().enabled);
});

test("access goes directly to Home and a missing fact permits only a read-only Supervisor recommendation",async t=>{
  const x=await fixture(t,"advise");
  const q={id:"q1",category:"access",question:"Provide the dataset?",impact:"Missing fixture",criterion:1,alternative:"Wait",evidence:"read README"};
  const screen=()=>x.supervisor.assessInput(x.state(),x.graph(),x.current(),q);
  assert.equal(await screen(),undefined);
  assert.equal(x.reviews.length,0);
  q.category="missing";
  x.review.resolve();
  assert.equal((await screen()).action,"advise");
  assert.equal(x.reviews.length,1);
  assert.match(x.reviews[0].prompt,/read README/);
  assert.deepEqual(x.reviews[0].model,x.supervisorModel);
  assert.equal(x.current().phase,"running");
  x.pending.value=true;
  await assert.rejects(screen(),/pending operator/);
  assert.equal(x.reviews.length,1);
});

test("a missing fact may cite the frozen criterion only; no retroactive proxy for old requests", async t=>{
  const x=await fixture(t,"cite");
  x.review.resolve();
  const question={id:"fact",category:"missing",question:"What unit?",impact:"Missing parameter",
    criterion:1,alternative:"Ask owner",evidence:"read README",technical:true};
  const graph=x.graph();
  graph.tasks.api.spec.acceptanceCriteria=["Use microseconds."];
  const inspect=q=>x.supervisor.assessInput(x.state(),graph,x.current(),q);
  const answer=await inspect(question);
  assert.equal(answer.action,"cite");
  assert.equal(answer.advice,"Use microseconds.");
  assert.match(answer.source,/Technical proxy/);
  await assert.rejects(inspect({...question,technical:undefined}),/Unverified/);
  await assert.rejects(inspect({...question,category:"ambiguous"}),/Unverified/);
  assert.equal(await inspect({...question,category:"access"}),undefined);
  x.pending.value=true;
  await assert.rejects(inspect(question),/pending operator/);
});
