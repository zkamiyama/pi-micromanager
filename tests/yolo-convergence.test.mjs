/** Real isolated Git tests of YOLO fast-forward convergence; no network or user repo. */
import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {WorkflowStore} from "../dist/core/store.js";
import {AgentRegistry} from "../dist/runtime/registry.js";
import {AutopilotLedger} from "../dist/automation/ledger.js";
import {PermissionLedger} from "../dist/automation/permissions.js";
import {AutopilotEngine} from "../dist/automation/engine.js";
import {AutomaticIntegrator} from "../dist/automation/convergence.js";

function git(cwd,...args){
  return execFileSync("git",["-C",cwd,...args],{
    encoding:"utf8",timeout:10000,maxBuffer:1024*1024}).trim();
}
function commit(cwd,filename,message){
  git(cwd,"add",filename);
  return git(cwd,"-c","user.name=Convergence Test",
    "-c","user.email=test@example.invalid","commit","-m",message);
}
const models=Object.fromEntries(["planner","implementer","qc","architect"]
  .map(role=>[role,{provider:"mock",model:"mock"}]));
function fixture({policy,fanout=1,joinMode=false,conflict=false,deferQc=false}={}){
  const root=mkdtempSync(join(tmpdir(),"mm-yolo-convergence-"));
  const main=join(root,"project"),data=join(root,"plugin");
  const sourcePath=join(root,"source");
  const children=Array.from({length:fanout},(_,i)=>({
    id:"consumer"+i,workspaceId:"wt-consumer"+i,path:join(root,"consumer"+i),
  }));
  mkdirSync(main,{recursive:true});mkdirSync(data,{recursive:true});
  execFileSync("git",["init","-b","main",main],{encoding:"utf8"});
  writeFileSync(join(main,"README.md"),"Initial clean Git workspace\n");
  commit(main,"README.md","baseline");
  const baseline=git(main,"rev-parse","HEAD");
  git(main,"worktree","add","-b","feature/source",sourcePath,baseline);
  for(const child of children)
    git(main,"worktree","add","-b","feature/"+child.id,child.path,baseline);
  writeFileSync(join(sourcePath,"feature.txt"),"Implementation accepted by QC\n");
  commit(sourcePath,"feature.txt","Implement upstream");
  const sourceSha=git(sourcePath,"rev-parse","HEAD");
  const siblingPath=join(root,"sibling");
  if(joinMode){
    git(main,"worktree","add","-b","feature/sibling",siblingPath,baseline);
    const file=conflict?"feature.txt":"other.txt";
    writeFileSync(join(siblingPath,file),"Independent change\n");
    commit(siblingPath,file,"Second parent");
  }
  const workflow={
    id:"flow",title:"Multi Task fast-forward test",maxQcRounds:3,
    maxParallelByRole:{implementer:2,reviewer:2,architect:1,planner:1},
    ...(policy?{permissions:policy}:{}),
    tasks:[
      {id:"source",title:"Source",kind:"implementation",role:"implementer",
        description:"Commit source code",acceptanceCriteria:["Source passes"],
        dependsOn:[]},
      ...children.map(child=>({id:child.id,title:child.id,kind:"implementation",
        role:"implementer",description:"Use upstream source",
        acceptanceCriteria:["Dependent version includes source"],
        dependsOn:[{taskId:"source",gate:"integrated"}]})),
    ],
  };
  if(joinMode){
    workflow.tasks.push({...workflow.tasks[0],id:"sibling"});
    workflow.tasks[1].dependsOn.push({taskId:"sibling",gate:"integrated"});
  }
  const workflows=new WorkflowStore(join(data,"workflow.sqlite"));
  const agents=new AgentRegistry(join(data,"agents.sqlite"));
  const ledger=new AutopilotLedger(join(data,"ledger.sqlite"));
  let current=workflows.create("p","o",workflow);
  current=workflows.act("p","o","flow",current.revision,"start",
    {type:"start",taskId:"source"});
  current=workflows.act("p","o","flow",current.revision,"finish",
    {type:"implementation_finished",taskId:"source",headSha:sourceSha,
      criteriaRevision:0,testsPassed:true});
  if(!deferQc)current=workflows.act("p","o","flow",current.revision,"qc",
    {type:"qc_finalized",taskId:"source",runId:"qc-source-1",headSha:sourceSha,
      criteriaRevision:0,attempt:1,verdict:"pass"});
  const reservation={projectId:"p",orchestraWorkspaceId:"o",workspaceId:"wt-source",
    workflowId:"flow",taskId:"source",runId:"qc-source-1",
    seat:"qc",requestId:"auto:qc-source-1"};
  agents.reserve(reservation);
  const binding=agents.assign(reservation,"native-qc-source");
  agents.record(binding,{kind:"agent_settled",text:"Agent settled",
    sequence:1,at:Date.now()});
  const qcReceipt=ledger.sealEvidence(binding,"qc","Checked "+sourceSha);
  agents.seal("p","o","native-qc-source",qcReceipt.ref);
  const workspaces={source:"wt-source",...Object.fromEntries(
    children.map(child=>[child.id,child.workspaceId]))};
  if(joinMode){
    workspaces.sibling="wt-sibling";
    const headSha=git(siblingPath,"rev-parse","HEAD");
    const runId="qc-sibling-1",taskId="sibling";
    for(const action of [{type:"start",taskId},{type:"implementation_finished",taskId,headSha,testsPassed:true,criteriaRevision:0},
      {type:"qc_finalized",taskId,headSha,runId,attempt:1,criteriaRevision:0,verdict:"pass"}])
      current=workflows.act("p","o","flow",current.revision,"sib-"+action.type,action);
    const r={...reservation,taskId,runId,workspaceId:"wt-sibling",requestId:"auto:"+runId};
    agents.reserve(r);
    const b=agents.assign(r,"native-qc-sibling");
    agents.record(b,{kind:"agent_settled",text:"Agent settled",sequence:1,at:Date.now()});
    agents.seal("p","o",b.sessionId,ledger.sealEvidence(b,"qc","Checked "+headSha).ref);
  }
  ledger.save("p","o","flow",{
    ...(joinMode?{convergenceMode:"parallel"}:{}),
    workspaces,models,
    test:{execution:"trusted-host",file:"node",args:["--test"],timeoutMs:10000},maxAttempts:3,
  });
  ledger.setStatus("p","o","flow",true,"Running YOLO");
  const paths=new Map([["wt-source",sourcePath],
    ...children.map(child=>[child.workspaceId,child.path])]);
  if(joinMode)paths.set("wt-sibling",siblingPath);
  const calls=[];
  let lostMergeReply=false,mergeCount=0;
  const controller=new AbortController();
  const host={lifetimeSignal:controller.signal,
    async execFile(command){
      assert.equal(command.file,"git");
      calls.push(command.args.slice(2));
      const args=command.args;
      let stdout="",stderr="",exitCode=0;
      try{
        stdout=execFileSync(command.file,[...args],{
          encoding:"utf8",timeout:command.timeoutMs??10000,
          cwd:command.cwd,maxBuffer:1024*1024,
          env:Object.fromEntries(Object.entries(process.env)
            .filter(([key])=>!command.unsetEnv?.includes(key))),
        });
      }catch(error){
        exitCode=typeof error.status==="number"?error.status:null;
        stdout=String(error.stdout??"");stderr=String(error.stderr??"");
      }
      if(args[2]==="merge"&&args[3]==="--ff-only"){
        mergeCount++;
        if(lostMergeReply){
          lostMergeReply=false;
          throw new Error("Mock network lost response after Git completed");
        }
      }
      return {stdout,stderr,exitCode,signal:null,
        stdoutTruncated:false,stderrTruncated:false};
    }};
  const provider={version:1,async resolve({projectId,workspaceId}){
    if(projectId!=="p"||!paths.has(workspaceId))
      throw new Error("Unknown resolved PI WEB Workspace");
    return {project:{id:"p",name:"Disposable Git",path:main},
      workspace:{id:workspaceId,projectId:"p",path:paths.get(workspaceId),
        label:workspaceId,isMain:false,provider:{metadata:{isGitWorktree:true}}}};
  }};
  const permissions=new PermissionLedger(join(data,"permissions.sqlite"),
    workflows,ledger);
  const options={
    path:join(data,"convergence.sqlite"),host,workflows,agents,ledger,
    permissions,workspaces:()=>provider,
  };
  let integrator=new AutomaticIntegrator(options);
  return {root,main,data,sourcePath,sourceSha,baseline,
    children,paths,calls,workflows,agents,ledger,permissions,
    get integrator(){return integrator;},
    get mergeCount(){return mergeCount;},
    loseMergeOnce(){lostMergeReply=true;},
    reopen(){integrator.close();integrator=new AutomaticIntegrator(options);},
    async tick(){
      return integrator.step(ledger.get("p","o","flow"),
        workflows.get("p","o","flow"));
    },
    close(){
      integrator.close();permissions.close();ledger.close();
      agents.close();workflows.close();rmSync(root,{recursive:true,force:true});
    }};
}
test("Real Git ff-only propagates QC commit and unblocks an integrated DAG gate",async()=>{
  const x=fixture({});
  try{
    const consumer=x.children[0];
    assert.equal(x.workflows.get("p","o","flow").tasks[consumer.id].status,"blocked");
    assert.equal(git(consumer.path,"rev-parse","HEAD"),x.baseline);
    assert.equal(await x.tick(),"acted");
    assert.equal(x.mergeCount,1);
    assert.equal(git(consumer.path,"rev-parse","HEAD"),x.sourceSha);
    assert.equal(x.workflows.get("p","o","flow").tasks.source.status,"passed");
    assert.equal(await x.tick(),"acted");
    const current=x.workflows.get("p","o","flow");
    assert.equal(current.tasks.source.status,"integrated");
    assert.equal(current.tasks[consumer.id].status,"ready");
    assert.equal(await x.tick(),"none");
    assert.equal(x.mergeCount,1,"Never re-merge or rewrite a confirmed Git branch");
    assert.equal(x.integrator.list("p","o","flow")[0].state,"completed");
    assert.ok(!x.calls.some(args=>args.includes("--force")||
      args.includes("push")||args.includes("reset")||
      args.includes("cherry-pick")),"No Git remote/protected history actions");
    assert.equal(git(x.main,"rev-parse","HEAD"),x.baseline,
      "Protected main checkout is not modified");
  }finally{x.close();}
});
test("Fan-out convergence propagates one sealed SHA into every dependent checkout",async()=>{
  const x=fixture({fanout:3});
  try{
    for(let i=0;i<3;i++){
      assert.equal(await x.tick(),"acted");
      assert.equal(x.mergeCount,i+1);
      assert.equal(x.workflows.get("p","o","flow").tasks.source.status,"passed");
    }
    for(const child of x.children)
      assert.equal(git(child.path,"rev-parse","HEAD"),x.sourceSha);
    assert.equal(await x.tick(),"acted");
    assert.equal(x.workflows.get("p","o","flow").tasks.source.status,"integrated");
    assert.equal(x.integrator.list("p","o","flow").length,3);
  }finally{x.close();}
});
test("Ask gates exact QC SHA + dependent Worktree baseline and survives restart",async()=>{
  const x=fixture({policy:{actions:{"git.integrate":"ask"}}});
  try{
    const child=x.children[0];
    assert.equal(await x.tick(),"waiting");
    assert.equal(x.mergeCount,0);
    const approvals=x.permissions.list("p","o","flow");
    assert.equal(approvals.length,1);
    assert.equal(approvals[0].action,"git.integrate");
    assert.equal(approvals[0].headSha,x.sourceSha);
    assert.deepEqual(JSON.parse(approvals[0].target),
      [child.id,child.workspaceId,x.baseline,"feature/consumer0"]);
    x.reopen();
    assert.equal(await x.tick(),"waiting");
    assert.equal(x.permissions.list("p","o","flow")[0].id,approvals[0].id);
    assert.equal(x.permissions.decide("p","o",approvals[0].id,"approved").state,
      "approved");
    assert.equal(await x.tick(),"acted");
    assert.equal(x.mergeCount,1);
    assert.equal(await x.tick(),"acted");
    assert.equal(x.workflows.get("p","o","flow").tasks.source.status,"integrated");
  }finally{x.close();}
});
test("A declined integration fences an in-flight parallel tick before an unrelated worker starts",async()=>{
  const x=fixture({policy:{actions:{"git.integrate":"ask"}}});
  const scope=["p","o","flow"],status=()=>x.ledger.get(...scope),launches=[];
  try{
    const plan={reason:"Independent documentation",remove:[],rewire:[],
      add:[{id:"docs",title:"Document",requirements:"Document usage",criteria:["Clear"],after:[]}]};
    const next=x.workflows.act(...scope,x.workflows.get(...scope).revision,"add-docs",
      {type:"revise_future",source:"home",plan});
    x.workflows.act(...scope,next.revision,"reserve-docs",{type:"start",taskId:"docs"});
    const config=status().config;
    x.ledger.save(...scope,{...config,convergenceMode:"parallel",workspaces:{...config.workspaces,docs:"wt-docs"}});
    x.ledger.setStatus(...scope,true,"Running");
    let decision;
    const engine=new AutopilotEngine(x.workflows,x.agents,x.ledger,{
      async converge(r,g){
        const result=await x.integrator.step(r,g);
        if(result==="waiting"){
          const [request]=x.permissions.list(...scope);
          decision=x.permissions.decide("p","o",request.id,"rejected","flow");
        }
        return result;
      },
      blockedTargets:(r,g)=>x.integrator.blockedTargets(r,g),
      async launch(job){launches.push(job.taskId);throw Error("Unexpected dispatch");},
    });
    const initial=status();
    await engine.tick(initial);
    assert.equal(decision?.action,"git.integrate");
    assert.equal(decision.state,"rejected");
    assert.deepEqual(launches,[]);
    assert.equal(status().enabled,false);
    assert.equal(status().settling,true);
    assert.equal(status().generation,initial.generation+1);
    assert.match(status().status,/Automatic dependent Git integration denied/);
    // A later explicit resume still sees the original exact refusal.
    x.ledger.setStatus(...scope,true,"Owner resumed");
    await engine.tick(status());
    assert.equal(status().enabled,false);
    assert.equal(status().settling,true);
    assert.deepEqual(launches,[]);
    assert.equal(x.mergeCount,0);
    assert.equal(git(x.children[0].path,"rev-parse","HEAD"),x.baseline);
    await engine.stop();
  }finally{x.close();}
});
test("Deny does not touch a dependent checkout or create a human approval",async()=>{
  const x=fixture({policy:{actions:{"git.integrate":"deny"}}});
  try{
    assert.equal(await x.tick(),"denied");
    assert.equal(x.mergeCount,0);
    assert.equal(git(x.children[0].path,"rev-parse","HEAD"),x.baseline);
    assert.deepEqual(x.permissions.list("p","o","flow"),[]);
    assert.equal(x.workflows.get("p","o","flow").tasks.source.status,"passed");
  }finally{x.close();}
});
test("Divergent dependent Git branch never receives a forced merge or reset",async()=>{
  const x=fixture({});
  try{
    const child=x.children[0];
    writeFileSync(join(child.path,"separate.txt"),"Independent work\n");
    commit(child.path,"separate.txt","Existing independent commit");
    const divergentHead=git(child.path,"rev-parse","HEAD");
    await assert.rejects(x.tick(),/diverged.*safe fast-forward unavailable/);
    assert.equal(x.mergeCount,0);
    assert.equal(git(child.path,"rev-parse","HEAD"),divergentHead);
    assert.equal(x.integrator.list("p","o","flow").length,0);
    // The operator can review and complete a non-FF integration externally.
    git(child.path,"-c","user.name=Human",
      "-c","user.email=human@example.invalid","merge","--no-ff",
      "--no-edit",x.sourceSha);
    const manualHead=git(child.path,"rev-parse","HEAD");
    assert.notEqual(manualHead,x.sourceSha);
    assert.equal(await x.tick(),"acted",
      "Existing verified ancestry is recorded read-only, without another Git merge");
    assert.equal(x.mergeCount,0);
    assert.equal(await x.tick(),"acted");
    assert.equal(x.workflows.get("p","o","flow").tasks.source.status,"integrated");
    assert.equal(git(child.path,"rev-parse","HEAD"),manualHead);
  }finally{x.close();}
});
test("Lost response after real Git fast-forward is recovered, never blindly repeated",async()=>{
  const x=fixture({});
  try{
    const child=x.children[0];
    x.loseMergeOnce();
    await assert.rejects(x.tick(),/lost response/);
    assert.equal(x.mergeCount,1);
    assert.equal(git(child.path,"rev-parse","HEAD"),x.sourceSha);
    assert.equal(x.integrator.list("p","o","flow")[0].state,"reserved");
    x.reopen();
    assert.equal(await x.tick(),"acted","Exact expected HEAD reconciles the reserved result");
    assert.equal(x.mergeCount,1);
    assert.equal(x.integrator.list("p","o","flow")[0].state,"completed");
    assert.equal(await x.tick(),"acted");
    assert.equal(x.workflows.get("p","o","flow").tasks.source.status,"integrated");
  }finally{x.close();}
});
test("Uncertain Git merge without the expected result is never blindly repeated",async()=>{
  const x=fixture({});
  try{
    const child=x.children[0];
    x.loseMergeOnce();
    await assert.rejects(x.tick(),/lost response/);
    git(child.path,"reset","--hard",x.baseline);
    x.reopen();
    await assert.rejects(x.tick(),/Uncertain Git fast-forward/);
    assert.equal(x.mergeCount,1,"The interrupted native Git operation is never retried");
    assert.equal(x.workflows.get("p","o","flow").tasks.source.status,"passed");
  }finally{x.close();}
});
test("A dependent Worktree leased by a Pi Session is not mutated by convergence",async()=>{
  const x=fixture({});
  try{
    const child=x.children[0];
    x.agents.reserve({projectId:"p",orchestraWorkspaceId:"o",
      workspaceId:child.workspaceId,workflowId:"another",taskId:"a",
      runId:"impl-a-1",seat:"implementer",requestId:"auto:other"});
    await assert.rejects(x.tick(),/active or unsealed Pi Run/);
    assert.equal(x.mergeCount,0);
  }finally{x.close();}
});

test("Concurrent convergence steps serialize one Git fast-forward and one DAG CAS",async()=>{
  const x=fixture({});
  try{
    const outcomes=await Promise.all([x.tick(),x.tick()]);
    assert.deepEqual(outcomes,["acted","acted"]);
    assert.equal(x.mergeCount,1);
    assert.equal(x.integrator.list("p","o","flow").length,1);
    assert.equal(x.workflows.get("p","o","flow").tasks.source.status,"integrated");
    assert.equal(x.workflows.get("p","o","flow").tasks.consumer0.status,"ready");
    assert.equal(await x.tick(),"none");
  }finally{x.close();}
});
test("an integrated parent sends its approved SHA only to a newly added edge",async t=>{
  const x=fixture({fanout:2});
  t.after(()=>x.close());
  const scope=["p","o","flow"];
  const graph=()=>x.workflows.get(...scope);
  function wire(after,command){
    x.workflows.act(...scope,graph().revision,command,{type:"revise_future",source:"home",
      plan:{reason:"change",add:[],remove:[],rewire:[{id:"consumer1",after}]}});
  }
  wire([],"detach");
  await x.tick();await x.tick();
  assert.equal(graph().tasks.source.status,"integrated");
  assert.equal(x.integrator.hasTarget(...scope,"consumer0"),true);
  assert.equal(x.integrator.hasTarget(...scope,"consumer1"),false);
  x.workflows.act(...scope,graph().revision,"start-child",{type:"start",taskId:"consumer0"});
  wire(["source"],"attach");
  assert.equal(await x.tick(),"acted");
  assert.equal(await x.tick(),"none");
  assert.equal(git(x.children[1].path,"rev-parse","HEAD"),x.sourceSha);
  assert.equal(x.mergeCount,2);
});

for(const change of ["reset","branch"])test("A parallel join checks the first dependency before a new approval after "+change,async t=>{
  const x=fixture({joinMode:true,policy:{actions:{"git.integrate":"ask"}}});
  t.after(()=>x.close());
  const path=x.children[0].path,scope=["p","o","flow"];
  assert.equal(await x.tick(),"waiting");
  const [first]=x.permissions.list(...scope);
  x.permissions.decide("p","o",first.id,"approved");
  await x.tick();
  await x.tick();
  assert.equal(x.workflows.get(...scope).tasks.source.status,"integrated");
  if(change==="reset")git(path,"reset","--hard",x.baseline);
  else git(path,"switch","-c","feature/other");
  x.reopen();
  await assert.rejects(x.tick(),/prior integration|does not contain QC-passed source/);
  assert.equal(x.permissions.list(...scope).length,1,"Do not ask the owner to approve a broken baseline");
  assert.equal(x.mergeCount,1);
  assert.equal(x.workflows.get(...scope).tasks.consumer0.status,"blocked");
});

test("A lost parent cannot be silently replaced by a clean fast-forward of its sibling",async t=>{
  const x=fixture({joinMode:true});
  t.after(()=>x.close());
  const path=x.children[0].path;
  await x.tick();
  await x.tick();
  git(path,"reset","--hard",x.baseline);
  x.reopen();
  await assert.rejects(x.tick(),/does not contain QC-passed source/);
  assert.equal(x.mergeCount,1);
  assert.equal(git(path,"rev-parse","HEAD"),x.baseline);
  git(path,"merge","--ff-only",x.sourceSha);
  assert.equal(await x.tick(),"acted");
  assert.equal(x.mergeCount,2);
  assert.equal(await x.tick(),"acted");
  assert.equal(x.workflows.get("p","o","flow").tasks.consumer0.status,"ready");
});

test("A completed join must retain both parents before releasing the consumer",async t=>{
  const x=fixture({joinMode:true});
  t.after(()=>x.close());
  const scope=["p","o","flow"],path=x.children[0].path;
  for(let i=0;i<3;i++)assert.equal(await x.tick(),"acted");
  assert.equal(x.integrator.list(...scope).filter(r=>r.state==="completed").length,2);
  const joined=git(path,"rev-parse","HEAD");
  // A reset can preserve the newest parent but lose the one marked integrated.
  git(path,"reset","--hard","feature/sibling");
  x.reopen();
  await assert.rejects(x.tick(),/does not contain QC-passed source/);
  const {tasks}=x.workflows.get(...scope);
  assert.equal(tasks.sibling.status,"passed");
  assert.equal(tasks.consumer0.status,"blocked");
  git(path,"merge","--ff-only",joined);
  assert.equal(await x.tick(),"acted");
  assert.equal(x.workflows.get(...scope).tasks.consumer0.status,"ready");
  assert.equal(x.mergeCount,2);
});

test("A pending Git receipt is reconciled before a newly ready parent, independent of DAG order",async t=>{
  const x=fixture({joinMode:true,deferQc:true});
  t.after(()=>x.close());
  const scope=["p","o","flow"];
  x.loseMergeOnce();
  await assert.rejects(x.tick(),/lost response/);
  x.reopen();
  x.workflows.act(...scope,x.workflows.get(...scope).revision,"qc",{
    type:"qc_finalized",taskId:"source",runId:"qc-source-1",headSha:x.sourceSha,
    criteriaRevision:0,attempt:1,verdict:"pass"});
  assert.equal(await x.tick(),"acted");
  assert.equal(x.mergeCount,1);
  assert.equal(x.integrator.list(...scope)[0].state,"completed");
  assert.equal(await x.tick(),"acted");
  assert.equal(x.mergeCount,2);
  for(let i=0;i<2;i++)await x.tick();
  assert.equal(x.workflows.get(...scope).tasks.consumer0.status,"ready");
});

test("a reviewed parallel join survives lost acknowledgement without remerging",async t=>{
  const x=fixture({joinMode:true});
  t.after(()=>x.close());
  const path=x.children[0].path;
  await x.tick();await x.tick();
  x.loseMergeOnce();
  await assert.rejects(x.tick(),/lost response/);
  const head=git(path,"rev-parse","HEAD");
  assert.equal(git(path,"show","-s","--format=%P",head),x.sourceSha+" "+git(x.paths.get("wt-sibling"),"rev-parse","HEAD"));
  x.reopen();
  await x.tick();await x.tick();
  assert.equal(await x.tick(),"none");
  assert.equal(x.mergeCount,2);
  assert.equal(x.workflows.get("p","o","flow").tasks.consumer0.status,"ready");
  assert.equal(git(path,"rev-parse","HEAD"),head);
  assert.equal(git(x.main,"rev-parse","HEAD"),x.baseline);
});

test("an independent conflict leaves index, HEAD and working files intact",async t=>{
  const x=fixture({joinMode:true,conflict:true});
  t.after(()=>x.close());
  const path=x.children[0].path;
  await x.tick();await x.tick();
  await assert.rejects(x.tick(),/Cannot join/);
  assert.equal(git(path,"rev-parse","HEAD"),x.sourceSha);
  assert.equal(git(path,"status","--porcelain"),"");
  assert.equal(x.workflows.get("p","o","flow").tasks.consumer0.status,"blocked");
});

test("An approved integration never moves another branch at the same baseline",async()=>{
  const x=fixture({policy:{actions:{"git.integrate":"ask"}}});
  try{
    const child=x.children[0],scope=["p","o","flow"];
    assert.equal(await x.tick(),"waiting");
    const [first]=x.permissions.list(...scope);
    x.permissions.decide("p","o",first.id,"approved");
    git(child.path,"switch","-c","feature/other");
    x.reopen();
    assert.equal(await x.tick(),"waiting");
    assert.equal(x.mergeCount,0);
    assert.equal(git(child.path,"rev-parse","HEAD"),x.baseline);
    const [next]=x.permissions.list(...scope).filter(a=>a.state==="pending");
    assert.notEqual(next.id,first.id);
    assert.deepEqual(JSON.parse(next.target),[child.id,child.workspaceId,x.baseline,"feature/other"]);
    x.permissions.decide("p","o",next.id,"approved");
    assert.equal(await x.tick(),"acted");
    assert.equal(x.mergeCount,1);
    assert.equal(git(child.path,"rev-parse","feature/consumer0"),x.baseline);
    assert.equal(git(child.path,"rev-parse","HEAD"),x.sourceSha);
  }finally{x.close();}
});

test("Moving a pending target retires the old question even after moving back",async()=>{
  const x=fixture({policy:{actions:{"git.integrate":"ask"}}});
  try{
    const child=x.children[0],scope=["p","o","flow"],pending=()=>x.permissions.list(...scope,true).filter(a=>a.state==="pending");
    assert.equal(await x.tick(),"waiting");
    const [first]=pending();
    git(child.path,"merge","--ff-only",x.sourceSha);
    assert.equal(await x.tick(),"waiting");
    assert.equal(pending().length,1);
    const [second]=pending();
    assert.notEqual(second.id,first.id);
    // Return the disposable checkout to its original commit and branch.
    git(child.path,"reset","--keep",x.baseline);
    assert.equal(await x.tick(),"waiting");
    const [third]=pending();
    assert.equal(pending().length,1);
    assert.deepEqual(JSON.parse(third.target),JSON.parse(first.target));
    for(const old of [first,second]){
      assert.notEqual(third.id,old.id);
      assert.equal(x.permissions.list(...scope).find(a=>a.id===old.id).state,"stale");
      for(const choice of ["approved","rejected"])
        assert.throws(()=>x.permissions.decide("p","o",old.id,choice),/no longer matches|stale/);
    }
    assert.equal(x.ledger.get(...scope).enabled,true);
    assert.equal(x.permissions.pendingCounts("p","o",new Map([["flow",3]])).get("flow"),1);
    x.permissions.decide("p","o",third.id,"approved");
    assert.equal(x.permissions.hasPending(...scope),false);
    assert.equal(x.permissions.hasPendingTarget(...scope,child.id),false);
    assert.equal(await x.tick(),"acted");
  }finally{x.close();}
});

for(const decision of ["pending","approved","rejected"]){
  test("An older "+decision+" integration decision without a branch cannot transfer permission",async()=>{
    const x=fixture({policy:{actions:{"git.integrate":"ask"}}});
    try{
      assert.equal(await x.tick(),"waiting");
      const scope=["p","o","flow"],[original]=x.permissions.list(...scope);
      const target=[x.children[0].id,x.children[0].workspaceId,x.baseline];
      // Recreate a database from before the branch was included in the subject.
      const fingerprint=createHash("sha256").update(JSON.stringify([
        "git.integrate",original.taskId,original.runId,original.headSha,...target,
      ])).digest("hex");
      const path=join(x.data,"permissions.sqlite"),db=new DatabaseSync(path);
      try{
        db.prepare("UPDATE workflow_approvals SET target=?,fingerprint=?,state=? WHERE id=?")
          .run(JSON.stringify(target),fingerprint,decision,original.id);
      }finally{db.close();}
      const reopened=new PermissionLedger(path,x.workflows,x.ledger);
      try{
        assert.equal(reopened.list(...scope)[0].state,decision==="pending"?"stale":decision);
        assert.equal(reopened.hasPending(...scope),false);
      }finally{reopened.close();}
      assert.equal(await x.tick(),decision==="rejected"?"denied":"waiting");
      assert.equal(x.mergeCount,0);
      const prompts=x.permissions.list(...scope).filter(a=>a.state==="pending");
      if(decision==="rejected")assert.deepEqual(prompts,[]);
      else{
        assert.equal(prompts.length,1);
        assert.notEqual(prompts[0].id,original.id);
        assert.deepEqual(JSON.parse(prompts[0].target),[...target,"feature/consumer0"]);
      }
    }finally{x.close();}
  });
}
