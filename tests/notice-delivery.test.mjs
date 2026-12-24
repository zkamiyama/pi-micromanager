import test from "node:test";
import assert from "node:assert/strict";
import {AgentRegistry} from "../dist/runtime/registry.js";
import {PermissionLedger} from "../dist/automation/permissions.js";
import {automationScope} from "../dist/automation/ledger.js";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

test("error outbox survives pruning, rollback, restart, workflow gaps and over 32 failures",t=>{
 const dir=mkdtempSync(join(tmpdir(),"mm-delivery-"));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const f=join(dir,"a.sqlite");
 new AgentRegistry(f).close();
 const db=new DatabaseSync(f);
 for(const w of ["first","second"])db.prepare("INSERT INTO execution_runs(project_id,orchestra_workspace_id,workspace_id,workflow_id,task_id,run_id,seat,request_id,session_id,phase,created_at,updated_at) VALUES('p','o','ws',?,'task','r','qc','req',?,'running','now','now')").run(w,w);
 const put=db.prepare("INSERT INTO execution_activity(project_id,orchestra_workspace_id,session_id,kind,text,at) VALUES('p','o',?,'error','private',?)");
 db.exec("BEGIN");put.run("first",0);db.exec("ROLLBACK");
 for(let i=1;i<=137;i++){put.run("first",i);put.run("second",i)}
 db.exec("DELETE FROM execution_activity");db.close();
 const reader=new AgentRegistry(f);
 const all=[];
 for(;;){
 const page=reader.notices("p","o","first",all.at(-1)?.seq??0);
 if(!page.length)break;
 all.push(...page);
 }
 assert.deepEqual(all.map(r=>r.at),Array.from({length:137},(_,i)=>i+1));
 assert.ok(!JSON.stringify(all).includes("private"));
 const second=new AgentRegistry(f);
 assert.equal(reader.errorPosition("p","o","first"),all.at(-1).seq);
 assert.equal(reader.errorPosition("p","o","missing"),0);
 const origin=reader.noticeOrigin();
 assert.equal(second.noticeOrigin(),origin);
 assert.deepEqual(second.notices("p","o","first",0),all.slice(0,64));
 assert.deepEqual(second.notices("p","o","other",0),[]);
 second.close();reader.close();
 const restarted=new AgentRegistry(f);
 assert.equal(restarted.noticeOrigin(),origin);
 assert.deepEqual(restarted.notices("p","o","first",all[66].seq),all.slice(67,131));
 assert.deepEqual(restarted.notices("p","o","first",all[130].seq),all.slice(131));
 const other=new AgentRegistry(join(dir,"other.sqlite"));
 assert.notEqual(other.noticeOrigin(),origin);other.close();
 restarted.close();
});
test("request and resolution survive a gap while a stale request fails revalidation",t=>{
 const dir=mkdtempSync(join(tmpdir(),"mm-permission-"));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const f=join(dir,"p.sqlite"),wf={get:()=>({revision:1,tasks:{a:{}}})};
 const ledger=new PermissionLedger(f,wf,{});
 const db=new DatabaseSync(f);
 db.prepare("INSERT INTO workflow_approvals VALUES('r',?,'w','a','git.integrate','run','head','target','fp','pending','now','now')").run(automationScope("p","o"));
 assert.ok(ledger.notices("p","o","w",0,"r").pending);
 db.exec("UPDATE workflow_approvals SET state='approved'");db.close();
 const page=ledger.notices("p","o","w",0,"r");
 assert.deepEqual(page.approvals.map(e=>e.event),["pending","approved"]);
 assert.ok(page.approvals.every(a=>a.state==="approved"));
 assert.equal(page.pending,false);
 ledger.close();
});

test("reads by either device leave pending requests visible across Studio restarts",t=>{
 const dir=mkdtempSync(join(tmpdir(),"mm-shared-"));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const f=join(dir,"permissions.sqlite"),wf={get:()=>({revision:1,tasks:{a:{}}})};
 const open=()=>new PermissionLedger(f,wf,{});
 const phone=open(),desktop=open(),db=new DatabaseSync(f);
 const add=db.prepare("INSERT INTO workflow_approvals VALUES(?,?,'w','a','git.integrate','run','head','[1,2,3,4]',?,'pending','now','now')");
 for(const id of ["first","second","third"])add.run(id,automationScope("p","o"),id);
 const pending=(client,id)=>client.notices("p","o","w",0,id).pending;
 const joined=phone.requestPosition("p","o","w");
 assert.equal(joined,3);
 assert.deepEqual(phone.notices("p","o","w",joined,"").approvals,[]);
 assert.ok(pending(phone,"first"));
 assert.ok(pending(desktop,"first"));
 assert.equal(phone.notices("p","o","other",0,"first").pending,false);
 db.exec("UPDATE workflow_approvals SET state='approved' WHERE id='second'");
 assert.equal(pending(phone,"second"),false);
 assert.deepEqual(phone.notices("p","o","w",joined,"").approvals.map(a=>a.event),["approved"]);
 db.close();desktop.close();phone.close();
 const restarted=open();
 assert.ok(pending(restarted,"first"));
 assert.equal(pending(restarted,"second"),false);
 assert.ok(pending(restarted,"third"));
 restarted.close();
});

test("incident pages survive activity retention and isolate step, workspace and workflow",t=>{
 const dir=mkdtempSync(join(tmpdir(),"mm-incidents-"));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const f=join(dir,"a.sqlite");
 const registry=new AgentRegistry(f),db=new DatabaseSync(f);
 db.prepare("INSERT INTO execution_runs(project_id,orchestra_workspace_id,workspace_id,workflow_id,task_id,run_id,seat,request_id,session_id,phase,created_at,updated_at) VALUES('p','o','ws','w','task','r','qc','req','s','running','now','now')").run();
 const binding=registry.get("p","o","s");
 for(let i=0;i<73;i++)registry.record(binding,{kind:"error",incident:i===0?"stall":"tool",tool:i===0?undefined:"read",text:"private details",at:100,sequence:i});
 db.exec("DELETE FROM execution_activity");db.close();registry.close();
 const fresh=new AgentRegistry(f),all=[];
 for(;;){
   const page=fresh.incidents("p","o","w","task",all.at(-1)?.seq??Number.MAX_SAFE_INTEGER);
   if(!page.length)break;
   assert.ok(page.length<=32);all.push(...page);
 }
 assert.equal(all.length,73);
 assert.equal(new Set(all.map(x=>x.seq)).size,73);
 assert.equal(all[0].tool,"read");
 assert.equal(all.at(-1).incident,"stall");
 assert.ok(!JSON.stringify(all).includes("private"));
 for(const args of [["p","o","w","other"],["p","o","other","task"],["p","other","w","task"]])
   assert.deepEqual(fresh.incidents(...args,100),[]);
 fresh.close();
});

test("only successful repeats of the failed operation in that run can recover a notice",t=>{
 const dir=mkdtempSync(join(tmpdir(),"mm-retries-"));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,"r.sqlite");
 const registry=new AgentRegistry(path);
 const db=new DatabaseSync(path);
 for(const run of ["r","other"])db.prepare("INSERT INTO execution_runs(project_id,orchestra_workspace_id,workspace_id,workflow_id,task_id,run_id,seat,request_id,session_id,phase,created_at,updated_at) VALUES('p','o','ws','w','task',?,'qc',?,?,'running','now','now')").run(run,run,run);
 db.close();
 function record(runId,kind,operation,at){
  registry.record({projectId:"p",orchestraWorkspaceId:"o",workflowId:"w",taskId:"task",seat:"qc",runId,sessionId:runId},
    {kind,at,sequence:at,text:"private",...(kind==="error"?{incident:"tool",tool:"read"}:{})},operation);
 }
 record("r","error","one",1);
 record("r","error","two",2);
 record("other","tool_finished","one",3);
 record("r","tool_finished","other",4);
 const read=r=>r.timeline("p","o","w").map(x=>x.recovered);
 assert.deepEqual(read(registry),[null,null]);
 record("r","tool_finished","one",5);
 record("r","tool_finished","one",6);
 registry.close();
 const restarted=new AgentRegistry(path);
 assert.deepEqual(read(restarted),[5,null]);
 assert.deepEqual(restarted.timeline("p","elsewhere","w"),[]);
 restarted.close();
});
