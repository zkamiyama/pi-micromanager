import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { WorkflowReports } from "../dist/automation/workflow-reports.js";
test("Only the exact delivered, unanswered legacy cascade stop following Start can be inspected", async t => {
  const dir=mkdtempSync(join(tmpdir(),"outbox-")), path=join(dir,"autopilot.sqlite");
  const ledger=new AutopilotLedger(path), db=new DatabaseSync(path);
  const snapshot={
    workflow:{definition:{id:"wf",maxQcRounds:4},revision:7,amendments:[],
      tasks:{task:{spec:{id:"task",title:"Example",kind:"implementation"},status:"needs_human",
        cascade:{limit:3,ceiling:4},attempts:3,qcRounds:0}}},
    auto:{generation:5,enabled:false,status:"Cascade exhausted for task. Owner review required.",config:{maxAttempts:4}},
    approvals:[],canExtend:false,
  };
  const reports=new WorkflowReports(path,{projectId:"p",workspaceId:"o",
    origin:()=>({requestedBy:"home",requestId:"batch",conversationId:"original"}),deliver:()=>true},
    async()=>snapshot,()=>assert.fail());
  t.after(async()=>{await reports.close();db.close();ledger.close();rmSync(dir,{recursive:true,force:true});});
  reports.bind("wf");
  const read=()=>reports.stalledReview("wf",7,5);
  await reports.refresh("wf");
  assert.equal(read(),undefined);
  db.exec("INSERT INTO incident_starts SELECT scope,workflow_id,4,1,NULL FROM report_routes");
  const initial=read();
  assert.equal(initial.task,"task");
  assert.equal(reports.stalledReview("wf",6,5),undefined);
  assert.equal(reports.stalledReview("wf",7,6),undefined);
  for(const [sql,reset] of [
    ["UPDATE report_routes SET pending=1","UPDATE report_routes SET pending=0"],
    ["UPDATE report_routes SET dirty=1","UPDATE report_routes SET dirty=0"],
    ["UPDATE report_routes SET payload=json_set(payload,'$.posts[0].taskId','other')",
      "UPDATE report_routes SET payload=json_set(payload,'$.posts[0].taskId','task')"],
    ["UPDATE incident_posts SET kind='review'","UPDATE incident_posts SET kind='intervention'"],
    ["INSERT INTO report_answers SELECT scope,workflow,id,1,'rethink','subject' FROM incident_posts",
      "DELETE FROM report_answers"],
    ["INSERT INTO report_intents SELECT scope,workflow,id,1,'rethink','subject',NULL,0 FROM incident_posts",
      "DELETE FROM report_intents"],
  ]){
    db.exec(sql);
    assert.equal(read(),undefined,sql);
    db.exec(reset);
    assert.deepEqual(read(),initial);
  }
  snapshot.canExtend=true;
  await reports.refresh("wf");
  assert.equal(read(),undefined);
});

test("A failed receiver retains the last report, redelivers on restart and cannot redirect a pending answer", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "outbox-")),
    path = join(dir, "autopilot.sqlite");
  const ledger = new AutopilotLedger(path);
  const db = new DatabaseSync(path);
  const rows = [];
  const snapshot = {
    auto: {
      enabled: false,
      generation: 3,
      status: "Paused by operator",
      config: {},
    },
    workflow: {
      definition: { id: "wf" },
      revision: 4,
      tasks: {},
      amendments: [],
    },
    approvals: [],
  };
  let failRead = false;
  let ready = false,
    route = "original";
  const open = () =>
    new WorkflowReports(
      path,
      {
        projectId: "project",
        workspaceId: "main",
        origin: () => ({
          requestedBy: "home",
          requestId: "batch",
          conversationId: route,
        }),
        deliver: (m) => {
          rows.push(m);
          if (!ready) throw Error("simulated outage");
          return true;
        },
      },
      async () => {
        if (failRead) throw Error("Source busy");
        return snapshot;
      },
      () => {},
    );
  let router = open();
  t.after(async () => {
    await router.close();
    db.close();
    ledger.close();
    rmSync(dir, { recursive: true, force: true });
  });
  router.bind("wf");
  const state = () => db.prepare("SELECT * FROM report_routes").get();
  await router.refresh("wf");
  assert.equal(state().pending, 1);
  assert.equal(router.acknowledged("wf"), undefined);
  assert.equal(rows[0].posts[0].kind, "paused");
  await router.close();
  ready = true;
  route = "other";
  router = open();
  await router.retry();
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], rows[1]);
  assert.equal(rows[1].conversationId, "original");
  assert.equal(state().pending, 0);
  assert.equal(router.acknowledged("wf"), rows[1].sequence);
  await router.refresh("wf");
  assert.equal(rows.length, 2);
  const input = {
    ...rows[0].posts[0],
    choice: "resume",
    workflowId: "wf",
    conversationId: "other",
  };
  const apply = () => assert.fail("A stale or redirected reply was executed");
  await assert.rejects(router.answer(input, apply), /changed/);
  input.conversationId = "original";
  snapshot.auto.generation++;
  await assert.rejects(router.answer(input, apply), /changed/);
  assert.equal(rows.at(-1).generation, 4);
  failRead = true;
  router.changed("wf");
  await router.settled("wf");
  assert.ok(state().dirty);
  assert.equal(router.acknowledged("wf"), undefined);
  failRead = false;
  await router.retry();
  assert.equal(state().dirty, 0);
  snapshot.workflow.revision--;
  await assert.rejects(router.refresh("wf"), /backward/);
  assert.equal(state().revision, 4);
});

test("Only current reports reach a reconnected inbox. Concurrent answers execute once and unproved replies never replay", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "route-delivery-")),
    path = join(dir, "autopilot.sqlite");
  const ledger = new AutopilotLedger(path);
  const snapshot = {
    auto: {
      generation: 2,
      enabled: false,
      status: "Paused by operator",
      config: {},
    },
    workflow: {
      definition: { id: "wf" },
      revision: 4,
      tasks: {},
      amendments: [],
    },
    approvals: [],
  };
  let online = false;
  const delivered = [];
  const port = {
    projectId: "p",
    workspaceId: "main",
    origin: () => ({
      requestedBy: "home",
      conversationId: "owner",
      requestId: "req",
      legacyHistory: [
        {
          id: "old",
          label: "approved",
          subject: "Accepted earlier attempt",
          at: 1,
        },
      ],
    }),
    deliver(packet) {
      if (!online) return false;
      delivered.push(packet);
      return true;
    },
  };
  const router = new WorkflowReports(
    path,
    port,
    async () => snapshot,
    () => {},
  );
  t.after(async () => {
    await router.close();
    ledger.close();
    rmSync(dir, { recursive: true, force: true });
  });
  router.bind("wf");
  assert.deepEqual(router.feedback("wf"), ["Accepted earlier attempt"]);
  assert.deepEqual(router.feedback("another"), []);
  const first = await router.refresh("wf");
  snapshot.auto.generation++;
  await router.refresh("wf");
  online = true;
  await router.retry();
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].generation, 3);
  assert.notEqual(first.posts[0].id, delivered[0].posts[0].id);
  const i = {
    ...delivered[0].posts[0],
    workflowId: "wf",
    conversationId: "owner",
    choice: "resume",
  };
  await assert.rejects(
    router.answer(i, async () => {
      throw Error("preflight failed");
    }),
    /preflight/,
  );
  await router.retry();
  assert.equal(router.feedback("wf").length, 1);
  let applications = 0;
  const answer = () =>
    router.answer(i, async () => {
      applications++;
      snapshot.auto.enabled = true;
      snapshot.auto.generation++;
    });
  await Promise.all([answer(), answer()]);
  assert.equal(applications, 1);
  assert.equal(delivered.at(-1).posts.length, 0);
  assert.equal(delivered.at(-1).history.length, 2);
  await assert.rejects(
    router.answer({ ...i, choice: "approved" }, async () => assert.fail()),
    /recorded/,
  );
});

test("incident escalation, exact decision and scheduling restart survive projection replacement",async t=>{
 const dir=mkdtempSync(join(tmpdir(),"incident-")),path=join(dir,"store.db");
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const ledger=new AutopilotLedger(path);
 const db=new DatabaseSync(path);
 const state={auto:{enabled:false,generation:1,status:"Paused for supervisor review of alpha. Inspect",config:{},
  recoveryHistory:[{taskId:"alpha",role:"supervisor",event:"pause",runId:"run",summary:"private",reviewId:"cause"}]},
  workflow:{definition:{id:"wf"},revision:1,tasks:{alpha:{spec:{id:"alpha",kind:"implementation",dependsOn:[]},status:"ready"}},amendments:[]},approvals:[]};
 const open=()=>new WorkflowReports(path,{projectId:"p",workspaceId:"o",origin:()=>({requestedBy:"home",requestId:"req",conversationId:"conv"}),deliver:()=>true},async()=>state,()=>{});
 const reports=open();
 reports.bind("wf");
 await reports.refresh("wf");
 const post=reports.timeline("wf").rows[0];
 assert.equal(post.reviewId,"cause");
 assert.equal(post.current,1);
 const scope=db.prepare("select scope from report_routes").get().scope;
 db.prepare("INSERT INTO autopilots(scope,workflow_id,enabled,config_json,status,updated_at,generation) VALUES(?,'wf',0,'{}','paused','now',1)").run(scope);
 await reports.answer({workflowId:"wf",conversationId:"conv",id:post.id,choice:"resume",revision:1,generation:1},async()=>{
   db.exec("UPDATE autopilots SET enabled=1,generation=2");
   state.auto.enabled=true;state.auto.generation++;
 });
 await reports.close();
 const reopened=open();
 const {rows,starts}=reopened.timeline("wf");
 assert.equal(rows.length,1);
 assert.equal(rows[0].label,"resume");
 assert.equal(starts[0].reply,post.id);
 assert.equal(JSON.stringify(rows).includes("private"),false);
 assert.deepEqual(reopened.timeline("other"),{rows:[],starts:[]});
 await reopened.close();db.close();ledger.close();
});
