import test from "node:test";
import assert from "node:assert/strict";
import {AutopilotLedger} from "../dist/automation/ledger.js";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
const record={projectId:"p",workflowId:"w",orchestraWorkspaceId:"o",generation:1,config:{}};
const issue={role:"supervisor",taskId:"code",reason:"silent",runId:"r"};
const graph={tasks:{}};
test("A restart preserves the consultation claim, pending wait and single decision",t=>{
  const dir=mkdtempSync(join(tmpdir(),"rec-")),db=join(dir,"state.sqlite");
  let l=new AutopilotLedger(db);
  t.after(()=>{l.close();rmSync(dir,{recursive:true,force:true});});
  l.recovery.reminder({...record,...issue},1);
  l.recovery.reminder({...record,...issue},1);
  l.recovery.claim(record,graph,issue);
  l.close();l=new AutopilotLedger(db);
  const log=l.recovery;
  assert.equal(log.interrupted(record),true);
  assert.throws(()=>log.claim({...record,generation:2},graph,issue),/already/);
  log.finish(record,issue,{action:"wait",advice:"Await a tool boundary."});
  assert.throws(()=>log.finish(record,issue,"failed"),/changed/);
  assert.ok(log.interrupted(record));
  log.observation(record,issue,true);
  assert.ok(!log.interrupted(record));
  assert.deepEqual(log.history(record).map(x=>x.event),["recovered","wait","review","nudge"]);
  assert.equal(log.history({...record,projectId:"another"}).length,0);
});
test("Three consecutive supervisor incidents without a pass stop, including across tasks",t=>{
  const l=new AutopilotLedger(":memory:"),log=l.recovery;
  t.after(()=>l.close());
  for(let n=1;n<=3;n++){
    const i={...issue,taskId:"code-"+n};
    log.claim(record,graph,i);log.finish(record,i,"failed");
  }
  assert.throws(()=>log.claim(record,graph,issue),/limit/);
  log.claim(record,{tasks:{x:{status:"passed",spec:{id:"x"},lastQc:{verdict:"pass",runId:"q"}}}},issue);
});
test("Reconfiguration cannot refund the three-call limit on a single fault",t=>{
  const l=new AutopilotLedger(":memory:"),log=l.recovery;
  t.after(()=>l.close());
  const i={role:"architect",taskId:"code",reason:"rework",failures:[]};
  for(let version=0;version<3;version++)log.claim({...record,config:{version}},graph,i);
  assert.throws(()=>log.claim(record,graph,i),/limit/);
});
