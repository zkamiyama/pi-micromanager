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
 for(const item of all.slice(0,67)){
   assert.equal(second.claimError("p","o","other",item.seq),false);
   assert.equal(reader.claimError("p","o","first",item.seq),true);
   assert.equal(second.claimError("p","o","first",item.seq),false);
 }
 second.close(); reader.close();
 const restarted=new AgentRegistry(f);
 const remaining=[];
 for(;;){
   const rows=restarted.unspokenErrors("p","o","first");
   if(!rows.length)break;
   for(const row of rows){assert.ok(restarted.claimError("p","o","first",row.seq));remaining.push(row.at)}
 }
 assert.deepEqual(remaining,all.slice(67).map(x=>x.at));
 restarted.close();
});
test("request and resolution survive a gap while a stale claim loses authority",t=>{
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

test("owner devices and a restarted Studio compete for the same durable playback grants",t=>{
 const dir=mkdtempSync(join(tmpdir(),"mm-shared-"));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const f=join(dir,"permissions.sqlite"),wf={get:()=>({revision:1,tasks:{a:{}}})};
 const open=()=>new PermissionLedger(f,wf,{});
 const phone=open(),desktop=open(),db=new DatabaseSync(f);
 const add=db.prepare("INSERT INTO workflow_approvals VALUES(?,?,'w','a','git.integrate','run','head','[1,2,3,4]',?,'pending','now','now')");
 for(const id of ["first","second","third"])add.run(id,automationScope("p","o"),id);
 assert.equal(phone.unspokenApprovals("p","o","w").length,3);
 assert.equal(desktop.unspokenApprovals("p","o","w").length,3);
 assert.equal(phone.claimApproval("p","o","other","first"),false);
 assert.equal(phone.claimApproval("p","o","w","first"),true);
 assert.equal(desktop.claimApproval("p","o","w","first"),false);
 assert.ok(desktop.claimState("p","o","w","held"));
 db.exec("UPDATE workflow_approvals SET state='approved' WHERE id='second'");
 assert.equal(phone.claimApproval("p","o","w","second"),false);
 db.close();desktop.close();phone.close();
 const restarted=open();
 assert.deepEqual(restarted.unspokenApprovals("p","o","w").map(a=>a.id),["third"]);
 assert.equal(restarted.claimState("p","o","w","held"),false);
 assert.ok(restarted.claimApproval("p","o","w","third"));
 restarted.close();
});
