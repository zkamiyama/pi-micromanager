// Requires working Linux namespaces. Real local owner host, private socket,
// temporary Git project and Durable tool calls. No API key or platform jobs.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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

test("Owner goal → prepare check → local execution → transcript + source → sealed QC", async (t) => {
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
  const step = { title: "Check addition", requirements:goal, constraints:"Local", nonGoals:"No network",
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
  const errors=[], scopes=[], documentTools=[];
  let sawDocument = false;
  function observe({messages},i){
    const last=messages.at(-1);
    if (messages.some(m=>m.toolsAdded?.some(t=>t.name==="mm_read_project_document"))) documentTools.push(i);
    if (i===1) sawDocument=last?.role==="toolResult" && last.toolName==="mm_read_project_document" &&
      JSON.stringify(last.content).includes("sum of twelve and eight");
    if (i===2 || i===6) scopes.push(messages.some(m=>m.role==="user" &&
      (typeof m.content==="string" ? [m.content] : m.content.map(part=>part.text??""))
        .some(text=>text.includes(JSON.stringify({owner,reference})))));
    if(last?.role==="toolResult"&&last.isError) errors.push([last.toolName,last.content?.[0]?.text?.slice(0,200)]);
  }
  faux.setResponses([
    call("mm_read_project_document",{path:"PROCEDURE.md",line:1}),
    call("propose_workspace_plan",{message:"Prepare local check",tasks:[{project,goal,steps:[step]}]}),
    call("write",{path:entry,content:"n=$((12 + 8)); echo $n; test $n = 20\n"}),
    call("mm_git_commit",{message:"Verify the sum"}),
    call("mm_project_check",{entry}),
    fauxAssistantMessage("Computed the sum."),
    call("read",{path:entry}),
    call("mm_qc_report", {...verdict,summary:"Premature verdict"}),
    fauxAssistantMessage([
      fauxToolCall("read",{path:entry},{id:"first-read"}),
      fauxToolCall("mm_project_evidence",{},{id:"first-inventory"}),
      fauxToolCall("mm_project_evidence",{index:1},{id:"first-page"}),
      fauxToolCall("mm_qc_report",{...verdict,summary:"Before seeing the results"},{id:"too-early"}),
    ],{stopReason:"toolUse"}),
    call("mm_qc_report",verdict),
    fauxAssistantMessage("Reviewed the sum."),
  ].map((reply,i) => ctx=>{observe(ctx,i);return reply;}));
  ModelRuntime.create = async () => models;
  h = await executionHost({state,projects:{[project]:repo},defaults:{tdd:"off"},semanticMemory:false,
    models:[{provider:"faux",model:"faux-1"}]},true);
  h.attach();
  const dashboard = roamDashboard(h.engine,"workspace",()=>{});
  const { instance } = await dashboard.snapshot();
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
  assert.ok(sawDocument, "The selected Planner must receive the actual specification before planning");
  assert.deepEqual(documentTools,[0,1],"No planner-only document tool in either worker");
  assert.equal(routingUsage(state)?.planner,2,"Account both the document turn and the single proposal");
  assert.deepEqual(scopes,[true,true],"Both workers must see the original owner boundary, not just the plan");
  assert.deepEqual(errors.map(([name])=>name),["mm_qc_report","mm_qc_report"]);
  assert.match(errors[0][1],/mm_project_evidence/);
  assert.match(errors[1][1],/in a separate response/);
  assert.equal(task.spec.verification,"project-exclusive-v1");
  const db = new DatabaseSync(join(state,"host-"+project,"autopilot.sqlite"), { readOnly:true });
  try {
    const rows = db.prepare("SELECT run_id, receipt FROM quality_receipts WHERE stage='verification-v1'").all();
    assert.equal(rows.length,2);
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
  assert.equal(files.filter(name=>name.endsWith(".request")).length,1);
});
