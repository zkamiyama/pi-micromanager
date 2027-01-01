import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Clarifications, validatedInput } from "../dist/security/clarification.js";
import { mayDelegateInput } from "../dist/core/clarification.js";
import { RecoverySupervisor } from "../dist/automation/recovery-supervisor.js";
import { localPermissions } from "../dist/core/permissions.js";
import { observeHost, hostReply, selectProbe } from "../dist/security/host-facts.js";

const question = { category:"missing", criterion:1, question:"Tool identity?", impact:"Need a build",
  alternative:"Local inspection", id:"q1", evidence:"read guide", technical:true, localGeneration:7, localRevision:4 };
test("new distinct questions only, with host-owned eligibility and no model-supplied authority", () => {
  assert.equal(validatedInput(question,new Set(["read guide"]),1).localGeneration,undefined);
  for(let i=0;i<32;i++)
    assert.equal(mayDelegateInput(...Array.from({length:5},(_,k)=>!!(i & (1<<k)))),i===31);
  const db=new DatabaseSync(":memory:");
  try {
    const a=new Clarifications(db);
    a.draft("r",question);
    db.exec("UPDATE owner_questions SET spent=1, parked=1, answer='first'");
    assert.equal(a.distinct("r",question),false);
    assert.equal(a.distinct("r",{...question,question:"Another tool?"}),true);
    assert.equal(a.distinct("another",question),true);
  } finally { db.close(); }
});

test("the host alone issues typed observations, never arbitrary path, argv, script or environment reads", async () => {
  for(const action of [
    {action:"observe",source:"../passwd"},{action:"observe",source:["host-tools"]},
    {action:"observe",source:"constructor"},{action:"observe",source:"host-tools",args:[]},
    {action:"observe",source:"windows-temp",path:"C:/other"},{action:"observe",source:"windows-tools",advice:"ok"},
  ]) assert.throws(()=>selectProbe(JSON.stringify(action)));
  const fact=await observeHost("host-tools",new AbortController().signal,"q1");
  assert.throws(()=>hostReply(fact,"q2"));
  const text=hostReply(fact,"q1");
  assert.match(text, /node/);
  assert.doesNotMatch(text,/\/home\/|\/usr\/|PATH=/);
  assert.throws(()=>hostReply(fact,"q1"));
  assert.throws(()=>hostReply({...fact},"q1"));
  await assert.rejects(observeHost("invalid",new AbortController().signal,"q1"));
  await assert.rejects(observeHost("windows-temp",AbortSignal.abort(),"q1"));
});

function review(responses, onReply=()=>{}) {
  const scope={projectId:"p",orchestraWorkspaceId:"o",workflowId:"w"};
  const b={...scope,runId:"impl-step-1",requestId:"auto:impl",sessionId:"s",taskId:"step",
    seat:"implementer",workspaceId:"wt",phase:"running"};
  const r={...scope,generation:7,enabled:true,config:{test:{execution:"sandbox"},runtime:"durable",
    quality:{},managedWorktrees:true,models:{architect:{model:"independent"}},recovery:{supervisor:{model:"primary"}}}};
  const g={revision:4,definition:{id:"w",permissions:localPermissions(true),maxParallelByRole:{architect:1}},
    amendments:[],tasks:{step:{status:"running",attempts:1,spec:{id:"step",kind:"implementation",acceptanceCriteria:["Run a check."]}}}};
  const state={revision:4,pending:false,active:[],live:true,owner:true,intent:false,current:b,calls:[]};
  const deps={
    agents:{getRun:()=>state.current,listWorkflow:()=>state.active},
    durable:{answeredTopics:()=>["Where is the tool?"]},
    ledger:{get:()=>r,assertCurrent(){},report:()=>undefined,findLaunch:()=>({...b,kind:"implementation"})},
    store:{get:()=>({...g,revision:state.revision})},permissions:{hasPending:()=>state.pending},
    localOwner:()=>state.owner,ownerIntent:()=>state.intent,signal:new AbortController().signal,
    request:async req=>{
      req.assertAdmitted();state.calls.push(req);
      onReply(state,state.calls.length);
      return JSON.stringify(responses[state.calls.length-1]);
    },
  };
  const s=new RecoverySupervisor(deps);
  return {state,r,g,b,ask:(change={})=>s.assessInput(r,g,b,{...question,...change},()=>state.live)};
}
const refer={action:"architect"}, observe={action:"observe",source:"host-tools"};
const pause={action:"pause",advice:"Which build specification?"};

test("sequential independent second opinion is constrained to the same question and model slots",async()=>{
  const {ask,state}=review([refer,observe]);
  const answer=await ask();
  assert.equal(answer.action,"observation");
  assert.equal(answer.architect,true);
  assert.match(hostReply(answer.fact,question.id),/node/);
  assert.deepEqual(state.calls.map(c=>[c.role,c.model.model,c.incidentId]),[
    ["supervisor","primary","clarify-q1"],["architect","independent","clarify-architect-q1"]]);
  assert.match(state.calls[0].prompt,/Where is the tool/);
  assert.match(state.calls[1].prompt,/No further referral/);
  const direct=review([pause,observe]);
  assert.equal((await direct.ask()).action,"pause");
  assert.equal(direct.state.calls.length,1);
  const capacity=review([refer,observe]);
  capacity.state.active=[{seat:"architect",phase:"running"}];
  await assert.rejects(capacity.ask(),/capacity/);
  assert.equal(capacity.state.calls.length,1);
  for(const invalid of [[{...refer,extra:true}],[refer,refer],[{...observe,path:"/tmp"}],
    [refer,{action:"cite",source:"owner"}],[{action:"approve",advice:"Continue"}]]){
    await assert.rejects(review(invalid).ask());
  }
});

test("no host question capability outside local managed YOLO or after an owner or run change",async()=>{
  for(const change of [
    x=>x.r.config.publication={},x=>x.g.definition.permissions=localPermissions(false),
    x=>x.state.owner=false,x=>x.g.tasks.step.status="held",x=>x.r.enabled=false,
    x=>x.state.pending=true,x=>x.state.intent=true,x=>x.state.live=false,x=>x.g.tasks.step.attempts++,
    x=>x.state.current={...x.b,sessionId:"other"},x=>x.r.config.managedWorktrees=false,
  ]){
    const x=review([observe]);change(x);
    await assert.rejects(x.ask());
    assert.equal(x.state.calls.length,0);
  }
  const x=review([observe]);
  assert.equal(await x.ask({category:"access"}),undefined);
  for(const q of [{category:"conflict"},{category:"ambiguous"},{technical:false},{localRevision:3},{localGeneration:8}])
    await assert.rejects(x.ask(q));
  assert.equal(x.state.calls.length,0);
  const legacy=review([observe]);
  await assert.rejects(legacy.ask({localGeneration:undefined,localRevision:undefined}));
  assert.doesNotMatch(legacy.state.calls[0].prompt,/windows-tools/);
  for(const change of [s=>s.pending=true,s=>s.revision++,s=>s.intent=true,s=>s.live=false,
    s=>s.current={...s.current,abortRequested:1}]){
    for(const after of [1,2]){
      const y=review([refer,observe],(s,n)=>{if(n===after)change(s);});
      await assert.rejects(y.ask());
      assert.equal(y.state.calls.length,after);
    }
  }
});

test("a host fact is single-use and scoped to the parked screened row; it cannot displace an owner",async()=>{
  const db=new DatabaseSync(":memory:");
  const fact=()=>observeHost("host-tools",new AbortController().signal,"q1");
  try{
    const a=new Clarifications(db);
    a.draft("r",question);
    const attempt=(f,patch={})=>{
      const {key,id,generation,revision}={key:"r",id:"q1",generation:7,revision:4,...patch};
      return a.observe(key,id,generation,revision,f,false);
    };
    const early=await fact();
    assert.throws(()=>attempt(early));
    db.exec("UPDATE owner_questions SET parked=1");
    const unscreened=await fact();
    assert.throws(()=>attempt(unscreened));
    assert.equal(a.screen("r"),true);
    assert.equal(a.screen("r"),false);
    for(const p of [{generation:8},{revision:5},{key:"other"},{id:"q2"}]){
      const f=await fact();
      assert.throws(()=>attempt(f,p));
    }
    assert.equal(a.current("r").answer,null);
    a.answer("r","q1","private text");
    const last=await fact();
    assert.throws(()=>attempt(last));
    assert.equal(a.current("r").answer,"private text");
    assert.equal(a.current("r").source,"owner");
    db.exec("CREATE TABLE current_runs(key TEXT,outcome TEXT);CREATE TABLE safety_inputs(run_key TEXT,request_id TEXT);"+
      "INSERT INTO current_runs VALUES('r',NULL); INSERT INTO safety_inputs VALUES('r','mm:answer:q1');"+
      "UPDATE owner_questions SET spent=1");
    assert.deepEqual(a.answeredTopics("r",[],1),[question.question]);
    assert.deepEqual(a.answeredTopics("other",["r"],1),[]);
    db.exec("UPDATE current_runs SET outcome='completed'");
    assert.deepEqual(a.answeredTopics("other",["r"],1),[question.question]);
    assert.deepEqual(a.answeredTopics("other",["r"],2),[]);
    assert.deepEqual(a.answeredTopics("other",[],1),[]);
    db.exec("UPDATE owner_questions SET source='Supervisor search suggestion only'");
    assert.deepEqual(a.answeredTopics("other",["r"],1),[]);
  }finally{db.close();}
});
