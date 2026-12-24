import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {mayLearn,mayAppendLesson,questionKey} from "../dist/core/incident-policy.js";
import {WorkflowReports} from "../dist/automation/workflow-reports.js";
import {AutopilotLedger} from "../dist/automation/ledger.js";

const traces=execFileSync("lean",["-DwarningAsError=true","--run","QuestionHistory.lean"],{
  cwd:new URL(".",import.meta.url),encoding:"utf8",
}).trim().split("\n");
const dir=mkdtempSync(join(tmpdir(),"mm-lean-question-"));
const path=join(dir,"db");
const ledger=new AutopilotLedger(path);
const router=new WorkflowReports(path,{projectId:"p",workspaceId:"o"});
const db=new DatabaseSync(path);
try {
  const seen=new Set();
  const insert=db.prepare("INSERT INTO report_routes(scope,workflow_id,requested_by,request_id,conversation_id,report_to) VALUES(?,?,'home','b','c','home') ON CONFLICT DO NOTHING");
  const post=db.prepare("UPDATE report_routes SET payload=? WHERE scope=? AND workflow_id=?");
  function emit([scope,w,taskId,runId,inputId],revision){
    insert.run(scope,w);
    post.run(JSON.stringify({posts:[{taskId,runId,inputId,kind:"clarification",id:"post-"+revision,revision}]}),scope,w);
  }
  for(const line of traces){
    const [kind,raw,value]=line.split(" "),n=Number(raw);
    const bits=Array.from({length:10},(_,i)=>!!(n&(1<<i)));
    seen.add([kind,n].join("/"));
    if(kind==="lesson"){
      const save=mayLearn(...bits.slice(0,5))&&mayAppendLesson(...bits.slice(5));
      assert.equal(Number(save),Number(value),line);
    }else{
      assert.equal(kind,"question");
      const a=Array(5).fill("0"),b=bits.slice(0,5).map(x=>String(Number(x)));
      db.exec("DELETE FROM incident_questions");
      emit(a,1);
      db.exec("UPDATE incident_questions SET at=10");
      emit(b,2);
      const match=db.prepare("SELECT at FROM incident_questions WHERE scope=? AND workflow=? AND task=? AND run=? AND input=?").get(...b);
      assert.equal(match.at===10?10:20,Number(value),line);
      assert.equal(questionKey(...a)===questionKey(...b),Number(value)===10,line);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM incident_questions").get().n,Number(value)===10?1:2);
    }
  }
  assert.equal(seen.size,1056);
  console.log("32 SQLite question identities and 1024 automatic lesson decisions matched Lean");
} finally {
  await router.close();db.close();ledger.close();rmSync(dir,{recursive:true,force:true});
}
