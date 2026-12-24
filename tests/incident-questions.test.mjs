import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {WorkflowReports} from "../dist/automation/workflow-reports.js";
import {AutopilotLedger} from "../dist/automation/ledger.js";
import {incidentPage} from "../studio/roam-incidents.mjs";

function fixture(t,soleQuestion) {
  const dir=mkdtempSync(join(tmpdir(),"mm-question-")),path=join(dir,"db");
  const ledger=new AutopilotLedger(path);
  const db=new DatabaseSync(path);
  const q={id:"q1",runId:"run",taskId:"step",category:"missing",question:"Which threshold?",
    impact:"Boundary",alternative:"Wait",criterion:1,evidence:"ls"};
  const state={workflow:{definition:{id:"wf"},revision:1,amendments:[],
    tasks:{step:{spec:{id:"step",title:"Shipping"},status:"running"}}},
    auto:{enabled:true,generation:1,config:{}},inputs:[q],approvals:[]};
  const open=()=>new WorkflowReports(path,{projectId:"p",workspaceId:"o",origin:()=>({
    requestedBy:"home",requestId:"b",conversationId:"c"}),deliver:()=>true},
    async()=>state,()=>{}, {soleQuestion});
  let r=open();r.bind("wf");
  const scope=db.prepare("SELECT scope FROM report_routes").get().scope;
  t.after(async()=>{await r.close();ledger.close();db.close();rmSync(dir,{recursive:true,force:true});});
  return {state,q,db,scope,read:()=>r.timeline("wf"),get r(){return r},
    restart:async()=>{await r.close();r=open();}};
}

test("ten admissions stay one durable question with one receipt across revisions and restarts",async t=>{
  const x=fixture(t);
  const offers=[];
  let first;
  for(let i=0;i<10;i++){
    x.state.workflow.revision++;
    x.state.auto.generation++;
    if(i===4)x.q.review="Inspect the policy";
    if(i===5)await x.restart();
    const {posts:[p]}=await x.r.refresh("wf");
    offers.push(p);
    const {rows}=x.read();
    first??=rows[0];
    assert.deepEqual(rows,[first]);
    assert.equal(first.current,1);
  }
  assert.equal(new Set(offers.map(p=>p.id)).size,10);
  assert.equal(x.db.prepare("SELECT count(*) n FROM incident_questions").get().n,1);
  assert.equal(x.db.prepare("SELECT count(*) n FROM incident_posts WHERE kind='clarification'").get().n,0);
  const reply=p=>({workflowId:"wf",conversationId:"c",revision:p.revision,generation:p.generation,
    id:p.id,choice:"clarify",answer:"3000"});
  let calls=0;
  const apply=async()=>{calls++;x.state.inputs=[];};
  await assert.rejects(x.r.answer(reply(offers[0]),apply),/changed/);
  await x.r.answer(reply(offers.at(-1)),apply);
  await x.restart();
  await x.r.answer(reply(offers.at(-1)),apply);
  assert.equal(calls,1);
  const owner=x.read();
  assert.equal(owner.rows.length,1);
  const [done]=owner.rows;
  assert.equal(done.id,first.id);
  assert.equal(done.at,first.at);
  assert.equal(done.current,0);
  assert.equal(done.label,"clarify");
  const {items}=incidentPage({errors:[],reviews:[],owner});
  assert.deepEqual(items[0].steps.map(x=>[x.event,x.parent]),[["clarification",undefined],["decision",1]]);
  assert.doesNotMatch(JSON.stringify(owner),/Which threshold|Inspect the policy/);
  assert.deepEqual(x.r.timeline("other").rows,[]);
  x.state.inputs=[{...x.q,id:"q2"}];
  await x.r.refresh("wf");
  assert.equal(x.read().rows.length,2);
  x.state.inputs=[{...x.q,runId:"other"}];
  await x.r.refresh("wf");
  assert.equal(x.read().rows.length,3);
});

for(const single of [true,false])test("legacy projections require unambiguous run evidence: "+single,async t=>{
  const x=fixture(t,()=>single?"q1":undefined);
  for(let i=0;i<10;i++)x.db.prepare("INSERT INTO incident_posts VALUES(?,'wf',?,?,'clarification','step','run',NULL,NULL)")
    .run(x.scope,"v"+i,i+1);
  x.db.prepare("INSERT INTO report_clarifications VALUES(?,'wf','v9','run','q1','digest')").run(x.scope);
  x.db.prepare("INSERT INTO report_answers VALUES(?,'wf','v9',11,'clarify','subject')").run(x.scope);
  await x.restart();
  const {rows}=x.read();
  assert.equal(rows.length,single?1:10);
  assert.equal(rows.filter(r=>r.label==="clarify").length,1);
  if(single)assert.equal(rows[0].at,1);
  assert.equal(x.db.prepare("SELECT count(*) n FROM incident_posts").get().n,10);
});
