// Requires working Linux namespaces. Real local owner host, private socket,
// temporary Git project and Durable tool calls. No API key or platform jobs.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { executionHost } from "../studio/execution-host.mjs";
import { roamDashboard } from "../studio/roam.mjs";
import { routingUsage } from "../studio/planner-usage.mjs";
import { resourceAgent } from "../application/project-resources.mjs";
import { AutopilotLedger } from "../dist/automation/ledger.js";

for (const scenario of ["facts", "ordinary", "failed", "parked", "online", "omitted", "fenced", "bytes", "retired", "automatic", "examined", "drain"]) test({
  facts:"Local YOLO screens two distinct facts including Architect referral, then independent QC input",
  drain:"A previously admitted writer with no check seals on automatic drain without another Start",
  automatic:"Technical quiescence vetoes only the interrupted attempt during local YOLO",
  examined:"A paused interruption gains a scheduling option after inspection and rechecks at start",
  bytes: "Non-UTF-8 exit zero vetoes success and only a corrected version enters independent QC",
  retired: "Owner attestation retires a revoked exclusive check only after a separate start",
  fenced: "Unissued check after pause → restart without replay → new writer and independent QC",
  omitted: "Unissued check without a tool call → bounded new writer → genuinely verified independent QC",
  online: "On restart a waiting owner build uses the current service environment and loopback",
  ordinary: "Owner goal → prepare check → local execution → transcript + source → sealed QC",
  failed: "Joined project failure → fresh writer and changed SHA → independent sealed QC",
  parked: "A parked project writer can use its first check after pause, owner reply, restart and resume",
}[scenario], async (t) => {
  const facts=scenario==="facts";
  const fenced = scenario === "fenced";
  const automatic=scenario==="automatic",examined=scenario==="examined";
  const retired = scenario === "retired" || automatic || examined, bytes = scenario === "bytes";
  let available=automatic, probes=0;
  if(automatic||examined)t.mock.method(resourceAgent,"inspect",async (scope,commit)=>{
    if(!available)throw Error("Busy");
    assert.equal(scope.entry,"reproduce.sh");
    assert.equal(scope.run,"impl-step-1-1");
    probes++;
    return commit({kind:"windows-job-v1",scope:"a".repeat(64),observation:"b".repeat(64),files:9,samples:3});
  });
  const drain=scenario==="drain";
  const omitted = scenario === "omitted" || drain, failed = scenario === "failed" || bytes || retired, parked = scenario === "parked", online = scenario === "online";
  let endpoint = "";
  if (online) {
    const marker = process.env.MM_SYNTHETIC_BUILD_FLAG;
    delete process.env.MM_SYNTHETIC_BUILD_FLAG;
    const server = createServer((_req, res) => res.end("fixture"));
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    endpoint = "http://127.0.0.1:" + server.address().port;
    t.after(async () => {
      if (marker === undefined) delete process.env.MM_SYNTHETIC_BUILD_FLAG;
      else process.env.MM_SYNTHETIC_BUILD_FLAG = marker;
      await new Promise(resolve => server.close(resolve));
    });
  }
  const root = mkdtempSync(join(tmpdir(),"mm-project-owner-")), state = join(root,"state"), repo = join(root,"repo");
  const previous = ModelRuntime.create, home = process.env.HOME;
  process.env.HOME = root;
  let h;
  t.after(async () => {
    await h?.close();
    ModelRuntime.create = previous;
    if (home === undefined) delete process.env.HOME;
    else process.env.HOME = home;
    rmSync(root, { recursive:true, force:true });
  });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(join(repo,"PROCEDURE.md"),"Use the sum of twelve and eight.");
  execFileSync("git", ["-C",repo,"add","PROCEDURE.md"]);
  execFileSync("git", ["-C",repo,"-c","user.name=Example","-c","user.email=fixture@example.invalid",
    "commit","--allow-empty","-qm","fixture"]);
  const project = "reports", entry = "reproduce.sh", goal = "Test local arithmetic and report the actual result.";
  const owner = "Implement PROCEDURE.md. Do not contact production.", reference = "\n\nReferenced work: local fixture only.";
  const criteria = ["Compute 12 + 8.", "Check the observed result is 20."];
  const step = { title: "Check addition", requirements:goal, constraints:"Local", nonGoals:online ? "No off-host traffic" : "No network",
    resource:"project-exclusive",criteria,after:[] };
  const models = createModels(), faux = fauxProvider({tokensPerSecond:100000});
  models.setProvider(faux.provider);
  let index=0;
  const call = (name,args) => fauxAssistantMessage(
    [fauxToolCall(name,args,{id:"fixture-"+ ++index})],{stopReason:"toolUse"});
  const verdict = { verdict:"pass",summary:"Result equals 20",counterexample:"Tried 19; inconsistent with the output.",
    checks:[...criteria,"Observed transcript and script agree"].map((evidence,i)=>({
      id:i+1,file:entry,line:1,evidence,verdict:"pass",
    })) };
  const errors=[], scopes=[], documentTools=[], history=[];
  let sawDocument = false;
  function observe({messages},i){
    const last=messages.at(-1);
    if (messages.some(m=>m.toolsAdded?.some(t=>t.name==="mm_read_project_document"))) documentTools.push(i);
    if (i===1) sawDocument=last?.role==="toolResult" && last.toolName==="mm_read_project_document" &&
      JSON.stringify(last.content).includes("sum of twelve and eight");
    if(last?.role==="toolResult" && last.toolName==="mm_git_history" && !last.isError)
      history.push(JSON.parse(last.content[0].text));
    if (i===2 || i===6+(facts?9:online||examined?5:failed||fenced?4:parked||omitted?3:0)) scopes.push(messages.some(m=>m.role==="user" &&
      (typeof m.content==="string" ? [m.content] : m.content.map(part=>part.text??""))
        .some(text=>text.includes(JSON.stringify({owner,reference})))));
    if(last?.role==="toolResult"&&last.isError) errors.push([last.toolName,last.content?.[0]?.text?.slice(0,200)]);
  }
  const askFact=(question)=>[
    call("mm_request_input",{category:"missing",criterion:1,question,
      impact:"This check depends on it.",alternative:"Check locally."}),
    fauxAssistantMessage("Waiting for a fact."),
  ];
  const inspect=fauxAssistantMessage(JSON.stringify({action:"observe",source:"host-tools"}));
  faux.setResponses([
    call("mm_read_project_document",{path:"PROCEDURE.md",line:1}),
    call("propose_workspace_plan",{message:"Prepare local check",tasks:[{project,goal,steps:[step]}]}),
    ...(facts ? [
      call("read",{path:"PROCEDURE.md"}),
      ...askFact("Which build tools are visible?"),inspect,
      call("read",{path:"PROCEDURE.md"}),
      ...askFact("Which two numbers were specified?"),fauxAssistantMessage('{"action":"architect"}'),
      fauxAssistantMessage('{"action":"cite","source":"criterion"}'),
    ] : failed || omitted || fenced ? [
      call("write",{path:entry,content:retired ? "kill -TERM $$\n" : bytes ? "printf '\\377'\n" : "echo 19; exit 1\n"}),
      call("mm_git_commit",{message:"First check"}),
      ...(omitted ? [] : [call("mm_project_check",{entry})]),
      fauxAssistantMessage(omitted ? "No check." : "The arithmetic check failed."),
      ...(examined?[fauxAssistantMessage(JSON.stringify({action:"pause",advice:"Inspect the interrupted check."}))]:[]),
    ] : parked || online ? [
      call("read",{path:"PROCEDURE.md"}),
      call("mm_request_input",{category:"ambiguous",criterion:1,question:"Which numeric base?",
        impact:"The expected result depends on it.",alternative:"Use decimal."}),
      fauxAssistantMessage("Waiting for clarification."),
    ] : []),
    ...(online ? [call("mm_git_history",{action:"log",path:"PROCEDURE.md",text:"twelve"}),
      call("bash", {command:
      `test -n "$MM_SYNTHETIC_BUILD_FLAG" && node -e 'fetch("${endpoint}").then(r=>r.text()).then(t=>process.exit(t==="fixture"?0:1))'`})] : []),
    call("write",{path:entry,content:(online ? 'test -n "$MM_SYNTHETIC_BUILD_FLAG" || exit 1\n' : "") +
      "n=$((12 + 8)); echo $n; test $n = 20\n"}),
    call("mm_git_commit",{message:"Verify the sum"}),
    call("mm_project_check",{entry}),
    fauxAssistantMessage("Computed the sum."),
    online ? call("mm_git_history",{action:"file",path:entry}) : call("read",{path:entry}),
    ...(facts?[...askFact("Is node visible to the build host?"),inspect]:[]),
    call("mm_qc_report", {...verdict,summary:"Premature verdict"}),
    fauxAssistantMessage([
      fauxToolCall("read",{path:entry},{id:"first-read"}),
      fauxToolCall("mm_project_evidence",{},{id:"first-inventory"}),
      fauxToolCall("mm_project_evidence",{index:1},{id:"first-page"}),
      fauxToolCall("mm_qc_report",{...verdict,summary:"Before seeing the results"},{id:"too-early"}),
    ],{stopReason:"toolUse"}),
    call("mm_qc_report",verdict),
    fauxAssistantMessage("Reviewed the sum."),
  ].map((reply,i) => async ctx=>{
    observe(ctx,i);
    if((drain||fenced) && i===4)await gate;
    return reply;
  }));
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  ModelRuntime.create = async () => models;
  let dashboard, instance;
  async function start(){
    h = await executionHost({state,projects:{[project]:repo},defaults:{tdd:"off",...((automatic||examined||facts)&&{roles:{architect:{model:0}}})},semanticMemory:false,
      models:[{provider:"faux",model:"faux-1"}]},true);
    h.attach();
    dashboard = roamDashboard(h.engine,"workspace",()=>{});
    instance = (await dashboard.snapshot()).instance;
  }
  await start();
  async function request(op,args) {
    const result = await dashboard.owner.request({op,instance,payload:JSON.stringify(args)});
    assert.ok(result.ok,result.error);
    return JSON.parse(result.value);
  }
  const {routing,version} = await request("goal.context",{project});
  const requestId=randomUUID();
  await request("goal.submit",{project,text:owner+reference,intentUnits:owner.length,requestId,autoStart:true,routing,version,codingMode:"yolo",chat:true});
  await dashboard.owner.drain();
  const status=await request("goal.status",{requestId});
  assert.equal(status.phase,"complete",JSON.stringify({status,calls:faux.state.callCount, diagnostics:await request("goal.diagnostics",{requestId})}));
  const until = Date.now()+45000;
  if(drain){
    const {workflowId}=status.results[0];
    while(faux.state.callCount<5){assert.ok(Date.now()<until);await delay(50);}
    const base=join(state,"host-"+project);
    const ledger=new AutopilotLedger(join(base,"autopilot.sqlite"));
    const db=new DatabaseSync(join(base,"agents.sqlite"),{readOnly:true});
    try {
      const before=ledger.listEnabled().find(r=>r.workflowId===workflowId);
      assert.equal(ledger.setProgress(before,false,"Automatic sibling stop",true),true);
      release();
      const scope=[before.projectId,before.orchestraWorkspaceId,workflowId];
      while(ledger.get(...scope).settling){assert.ok(Date.now()<until);await delay(100);}
      const after=ledger.get(...scope);
      assert.equal(after.enabled,false);
      assert.equal(after.generation,before.generation+1);
      const run="impl-step-1-1";
      assert.equal(db.prepare("SELECT phase FROM execution_runs WHERE run_id=?").get(run).phase,"sealed",after.status);
      const info=new DatabaseSync(join(base,"autopilot.sqlite"),{readOnly:true});
      try {
        const rows=info.prepare("SELECT stage FROM quality_receipts WHERE run_id=?").all(run).map(x=>x.stage);
        assert.ok(rows.includes("project-unissued-v1")&&!rows.includes("verification-v1"));
      }finally{info.close();}
      assert.equal(after.status,"Automatic sibling stop");
      assert.equal(faux.state.callCount,5);
      assert.equal(existsSync(join(base,"project-checks")),false);
    } finally { release();db.close();ledger.close(); }
    await h.close();await start();
    assert.equal(faux.state.callCount,5);
    return;
  }
  if (fenced) {
    const {workflowId} = status.results[0];
    async function change(action) {
      const {revision,generation} = await request("home.cards",{project,workflowId});
      assert.equal(await dashboard.command({instance,project,workflowId,revision,generation,action}),"ok");
    }
    while(faux.state.callCount<5){assert.ok(Date.now()<until);await delay(50);}
    try { await change("pause"); } finally { release(); }
    const runs=new DatabaseSync(join(state,"host-"+project,"agents.sqlite"),{readOnly:true});
    try{
      while(!runs.prepare("SELECT 1 FROM execution_runs WHERE phase='settled' AND run_id='impl-step-1-1'").get()){
        assert.ok(Date.now()<until,JSON.stringify({errors,calls:faux.state.callCount}));await delay(50);
      }
    } finally {runs.close();}
    await h.close();await start();
    assert.equal(faux.state.callCount,6);
    await change("resume");
  }
  if (parked || online) {
    const {workflowId} = status.results[0];
    const frame = () => request("home.cards",{project,workflowId});
    const command = async action => {
      const {revision,generation} = await frame();
      assert.equal(await dashboard.command({instance,project,workflowId,revision,generation,action}),"ok");
    };
    while (!(await frame()).cards.some(c=>c.kind==="clarification")) {
      assert.ok(Date.now()<until,JSON.stringify({errors,calls:faux.state.callCount}));
      await delay(100);
    }
    if (online) {
      await h.close();
      process.env.MM_SYNTHETIC_BUILD_FLAG = randomUUID();
      await start();
      assert.equal(faux.state.callCount,5);
    } else await command("pause");
    const {cards,revision,generation} = await frame();
    assert.equal((await request("home.reply",{project,workflowId,revision,generation,
      id:cards.find(c=>c.kind==="clarification").id,choice:"clarify",
      answer:online ? "Use decimal. Reference https://github.com/example/renderer/tree/main/modules/verification " + "ab".repeat(20) : "Use decimal."})).status,"accepted");
    if (parked) {
      await h.close();
      await start();
      assert.equal(faux.state.callCount,5);
      await command("resume");
    }
  }
  if(retired && !automatic) {
    const {workflowId}=status.results[0];
    const frame=()=>request("home.cards",{project,workflowId});
    const lock=join(state,"project-exclusive","active");
    let view,card;
    do {
      await delay(100);
      view=await frame();
      card=view.cards.find(c=>c.options.some(o=>o.id==="retire-check"));
      if(!view.enabled && !card && view.cards.length && Date.now()>until-32000)
        assert.fail(JSON.stringify({view,errors,calls:faux.state.callCount}));
    } while (!card && Date.now()<until);
    assert.ok(card,JSON.stringify(view));
    const ticket=readFileSync(lock,"utf8");
    assert.equal(card.kind,"recovery");
    assert.equal(card.taskId,"step-1");
    assert.ok(card.advice.includes(ticket.slice(0,16)));
    assert.equal(faux.state.callCount,examined?7:6);
    const decide=(generation)=>request("home.reply",{project,workflowId,revision:view.revision,generation,
      id:card.id,choice:"retire-check"});
    assert.equal((await decide(view.generation-1)).status,"stale");
    if(!examined){
      assert.equal((await decide(view.generation)).status,"accepted");
      assert.equal((await decide(view.generation)).status,"stale");
    }
    assert.equal(readFileSync(lock,"utf8"),ticket);
    await h.close();
    available=examined;await start();
    if(examined){
      const current=await frame();
      assert.equal(current.cards[0]?.kind,"paused");
      assert.deepEqual(current.cards[0].options.map(o=>o.id),["resume"]);
      assert.equal((await decide(view.generation)).status,"stale");
      assert.ok(probes>0);
    }
    assert.equal(readFileSync(lock,"utf8"),ticket);
    assert.equal(faux.state.callCount,examined?7:6);
    const {revision,generation,enabled}=await frame();
    assert.equal(enabled,false);
    assert.equal(await dashboard.command({instance,project,workflowId,revision,generation,action:"resume"}),"ok");
  }
  let task, record;
  do {
    await delay(100);
    const data = await h.engine.execute("overview",{activity:{}});
    record = data.projects[0].tasks[0];
    task = record.workflow.tasks["step-1"];
    if (task.lastQc || !record.enabled) break;
  } while (Date.now()<until);
  assert.equal(task.lastQc?.verdict,"pass",JSON.stringify({
    status:task.status, progress:record.status,calls:faux.state.callCount,errors,
  }));
  if(facts){
    const safety=new DatabaseSync(join(state,"host-"+project,"run-safety.sqlite"),{readOnly:true});
    try{
      const rows=safety.prepare("SELECT run_key,body,screened,spent,source,answer FROM owner_questions ORDER BY rowid").all();
      assert.deepEqual(rows.map(x=>x.source),["Supervisor host fact: host-tools","Technical proxy: current acceptance criterion","Supervisor host fact: host-tools"]);
      assert.ok(rows.every(x=>x.screened===1&&x.spent===1&&Number.isInteger(JSON.parse(x.body).localGeneration)));
      assert.notEqual(rows[1].run_key,rows[2].run_key);
      assert.equal(rows[1].run_key,rows[0].run_key);
      assert.equal(rows[1].answer,criteria[0]);
      assert.match(rows[2].answer,/node/);
      assert.equal(safety.prepare("SELECT COUNT(*) n FROM safety_runs WHERE fingerprint='advice' AND outcome='completed'").get().n,4);
    }finally{safety.close();}
  }
  if (online) {
    assert.equal(history.length,2,JSON.stringify(errors));
    assert.match(history[0].text,/fixture/);
    assert.match(history[1].text,/12 \+ 8/);
    assert.equal(history[1].head,task.lastQc.headSha);
    assert.notEqual(history[0].head,history[1].head);
  }
  assert.ok(sawDocument, "The selected Planner must receive the actual specification before planning");
  assert.deepEqual(documentTools,[0,1],"No planner-only document tool in either worker");
  assert.equal(routingUsage(state)?.planner,2,"Account both the document turn and the single proposal");
  assert.deepEqual(scopes,[true,true],"Both workers must see the original owner boundary, not just the plan");
  if(retired) {
    assert.equal(errors[0]?.[0],"mm_project_check");
    assert.match(errors.shift()[1],/abnormally/);
  }
  if(fenced) {
    assert.equal(errors[0]?.[0],"mm_project_check");
    assert.match(errors.shift()[1],/fenced before reservation/);
  }
  assert.deepEqual(errors.map(([name])=>name),["mm_qc_report","mm_qc_report"]);
  // A history read of the exact commit is useful but is not a citation.
  assert.match(errors[0][1],online||facts ? /must cite a line returned by read/ : /mm_project_evidence/);
  assert.match(errors[1][1],/in a separate response/);
  assert.equal(task.spec.verification,"project-exclusive-v1");
  const db = new DatabaseSync(join(state,"host-"+project,"autopilot.sqlite"), { readOnly:true });
  try {
    const rows = db.prepare("SELECT run_id, receipt FROM quality_receipts WHERE stage='verification-v1'").all();
    assert.equal(rows.length,2);
    assert.equal(task.attempts,failed||omitted||fenced?2:1);
    const skipped=db.prepare("SELECT run_id FROM quality_receipts WHERE stage='project-unissued-v1'").all();
    assert.deepEqual(skipped.map(r=>r.run_id),omitted||fenced?["impl-step-1-1"]:[]);
    assert.ok(!rows.some(row=>row.run_id===skipped[0]?.run_id));
    const negatives=db.prepare("SELECT run_id,receipt FROM quality_receipts WHERE stage='project-failure-v1'").all();
    assert.deepEqual(negatives.map(r=>r.run_id),failed&&!retired?["impl-step-1-1"]:[]);
    if(bytes)assert.equal(JSON.parse(negatives[0].receipt).outputError,"invalid-utf8");
    const stopped=db.prepare("SELECT run_id,receipt FROM quality_receipts WHERE stage='project-retired-v1'").all();
    assert.deepEqual(stopped.map(r=>r.run_id),retired?["impl-step-1-1"]:[]);
    if(retired){
      const receipt=JSON.parse(stopped[0].receipt);
      assert.equal(receipt.state,"retired");
      assert.equal(receipt.exitCode,undefined);
      if(automatic||examined){
        assert.ok(probes>=(examined?2:1));
        assert.equal(receipt.inspection.kind,"windows-job-v1");
        assert.equal(db.prepare("SELECT count(*) AS n FROM report_answers WHERE label='retire-check'").get().n,0);
        assert.equal(db.prepare("SELECT count(*) AS n FROM quality_receipts WHERE stage='project-retire-owner-v1'").get().n,0);
        assert.equal(db.prepare("SELECT receipt FROM quality_receipts WHERE stage='project-quiescence-v1'").get().receipt,stopped[0].receipt);
      } else assert.equal(db.prepare("SELECT label FROM report_answers WHERE id=?").get(receipt.decision).label,"retire-check");
      assert.equal(readFileSync(join(state,"project-exclusive","retired-"+receipt.ticket),"utf8"),receipt.ticket);
      assert.equal(readFileSync(join(state,"host-"+project,"project-checks",receipt.ticket+".stop"),"utf8"),"revoked");
      assert.ok(!existsSync(join(state,"host-"+project,"project-checks",receipt.ticket)));
      assert.ok(!rows.some(row=>row.run_id===stopped[0].run_id));
    }
    assert.ok(!rows.some(row=>row.run_id===negatives[0]?.run_id));
    if (parked) {
      const epochs=db.prepare("SELECT stage FROM quality_receipts WHERE stage LIKE 'verification-input-v1:%'").all();
      assert.equal(epochs.length,1);
    }
    assert.ok(rows.some(row => row.run_id === task.lastQc.runId));
    assert.notEqual(rows[0].run_id, rows[1].run_id);
    assert.match(rows[0].receipt,/^[a-f0-9]{64}$/);
    assert.equal(rows[0].receipt, rows[1].receipt);
    const reports = db.prepare("SELECT report_json FROM autopilot_reports WHERE run_id=?").all(task.lastQc.runId);
    assert.equal(reports.length,1);
    assert.equal(JSON.parse(reports[0].report_json).summary,verdict.summary);
  } finally { db.close(); }
  const files = readdirSync(join(state,"host-"+project,"project-checks"));
  assert.equal(files.filter(name=>name.endsWith(".verified")).length,1);
  assert.equal(files.filter(name=>name.endsWith(".request")).length,failed?2:1);
});
