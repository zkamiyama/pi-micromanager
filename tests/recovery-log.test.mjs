import test from "node:test";
import {DatabaseSync} from "node:sqlite";
import {digest} from "../dist/automation/quality.js";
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
  assert.deepEqual(log.history(record).map(x=>x.event),["progress","wait","review","nudge"]);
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


test("Pre-upgrade recovery claims survive new unrelated worktrees and reject a different model",t=>{
  const dir=mkdtempSync(join(tmpdir(),"rec-upgrade-")),file=join(dir,"ledger.sqlite");
  const ids=["project","workspace","workflow"];
  const profile={provider:"fixture",model:"writer"};
  const config={workspaces:{a:"a-root",b:"b-root"},test:{file:"node",args:["--test"]},maxAttempts:5,
    models:{architect:profile,implementer:profile,planner:profile,qc:profile}};
  const incident={role:"architect",taskId:"a",failures:[{runId:"impl-a-1",attempt:1}],level:0,reason:"rework"};
  let ledger=new AutopilotLedger(file);
  t.after(()=>{ledger.close();rmSync(dir,{recursive:true,force:true});});
  const before=ledger.save(...ids,config);
  ledger.close();
  const db=new DatabaseSync(file);
  // Simulate the old receipt format, including the entire workspace map.
  const scope=JSON.stringify(ids),oldId=digest(JSON.stringify([scope,before.config,incident]));
  db.exec("DROP TABLE recovery_legacy_profiles");
  db.prepare("INSERT INTO recovery_calls VALUES(?,?,?,?,?,?,?,?)")
    .run(oldId,scope,"fault","progress","architect",before.generation,"pending","");
  db.close();
  ledger=new AutopilotLedger(file);
  const add={...config,workspaces:{...config.workspaces,docs:"docs-root"}};
  ledger.save(...ids,add);
  ledger.close(); ledger=new AutopilotLedger(file);
  const edited=ledger.get(...ids);
  assert.equal(ledger.recovery.lookup(edited,incident).status,"pending");
  assert.throws(()=>ledger.recovery.claim(edited,graph,incident),/already claimed/);
  const changed=ledger.save(...ids,{...add,models:{...add.models,architect:{...profile,model:"alternate"}}});
  assert.equal(ledger.recovery.lookup(changed,incident),undefined);
});
