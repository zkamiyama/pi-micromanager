import test from 'node:test';
import assert from 'node:assert/strict';
import { digest } from '../dist/automation/quality.js';
import { sealedExhaustion, spentRebuild } from '../dist/automation/exhaustion.js';
import { Supervision } from '../dist/automation/supervision.js';
import { questions } from '../dist/automation/report-projection.js';
import { roamDashboard } from '../studio/roam.mjs';

function fixture(verdict = 'inconclusive') {
  const scope = ['p','o','graph'];
  const keys = {projectId:'p', orchestraWorkspaceId:'o', workflowId:'graph'};
  const record = {...keys, enabled:false, generation:9,
    status:verdict==='fail' ? 'Cascade exhausted for first. Owner review required.' : 'Inconclusive QC for first; inspect evidence before resuming',
    config:{runtime:'durable', maxAttempts:4, workspaces:{}}};
  const task = (id, status, parent) => ({spec:{id, title:id, role:'implementer', kind:'implementation',
    dependsOn:parent ? [{taskId:parent,gate:'qc_passed'}] : []}, status, attempts:0, qcRounds:0});
  const review = {headSha:'b'.repeat(40), criteriaRevision:0, runId:'qc-first-4', attempt:4, verdict};
  const first = {...task('first','needs_human'),attempts:4,qcRounds:4,
    cascade:{limit:3,ceiling:4,permit:4},lastQc:review};
  const synthesis = task('summary','done');
  synthesis.spec.kind='synthesis';
  const tasks = {first, last:task('last','blocked','next'), next:task('next','blocked','first'), summary:synthesis};
  const g = {revision:30, definition:{id:'graph', title:'Goal', tasks:Object.values(tasks).map(t=>t.spec),maxQcRounds:4},
    tasks, rebuild:{phase:'applied',taskId:'first',runId:'qc-first-3'},
    amendments:[{id:'supervisor-rebuild',status:'completed',targetTaskId:'first',afterQcRunId:'qc-first-3',resolution:'rework',synthesisTaskId:'summary'}]};
  const runs = ['impl-first-4',review.runId].map((runId,i)=>({...keys,runId,taskId:'first',phase:'sealed',seat:i?'qc':'implementer',
    workspaceId:'local',requestId:'auto:'+runId,sessionId:'durable:'+digest(JSON.stringify([...scope,runId])),evidenceRef:'ref:'+runId}));
  const kind = b=>b.seat==='qc'?'qc':'implementation';
  const actions = [{type:'implementation_finished',taskId:'first',headSha:review.headSha,criteriaRevision:0,testsPassed:true},
    {type:'qc_finalized',taskId:'first',...review}];
  const ledger = {get:()=>record,evidence:b=>({kind:kind(b),ref:b.evidenceRef,runId:b.runId,sessionId:b.sessionId,text:'match'}),
    preparedTransition:b=>({kind:kind(b),action:actions[runs.indexOf(b)], details:'match'}),
    findLaunch:b=>({...b,kind:kind(b),headSha:review.headSha,contract:{version:1,attempt:4,count:1}}),
    report:b=>({kind:'qc',runId:b.runId,verdict,checks:[{}],counterexample:'non-pass'}),qualityReceipt:()=> '8'};
  const store = {get:()=>g,wasApplied:()=>true}, durable={assertProvedCompleted:()=>{}};
  const approvals=[];
  const sup = new Supervision({ledger,store,durable,supervisor:{status:r=>r},permissions:{list:()=>approvals},
    agents:{listWorkflow:(p,o,w,mode)=>mode==='active'?[]:runs,hasUnsealedWorkflow:()=>false,hasUnsealedAutomatedRun:()=>false}});
  return {g,record,first,runs,actions,approvals,ledger,store,durable,
    stop:()=>sealedExhaustion(g,record,runs,ledger,store,durable),report:()=>sup.reportSnapshot(...scope)};
}

for(const verdict of ['inconclusive','fail']) test('last sealed rebuild is an unsuccessful outcome, never permission or completion: '+verdict, async()=>{
  const x=fixture(verdict), before=structuredClone(x.g);
  const snapshot=await x.report(), posts=questions(snapshot);
  assert.deepEqual(x.stop(),{taskId:'first',review:x.first.lastQc});
  assert.equal(posts.length,1);assert.equal(posts[0].kind,'exhausted');assert.equal(posts[0].verdict,verdict);
  assert.deepEqual(posts[0].options.map(x=>x.id),['rethink']);
  const post={...posts[0],id:'c'.repeat(64),revision:30,generation:9};
  const data={...x.record,workflow:x.g,home:{posts:[post]},approvals:[],runs:[]};
  const dashboard=roamDashboard({execute(op){assert.equal(op,'overview');return {projects:[{id:'p',tasks:[data]}]}}},'workspace',()=>assert.fail());
  const view=await dashboard.snapshot(), flow=view.flows[0];
  assert.equal(flow.steps[0].status,'exhausted');assert.equal(flow.steps[0].qc.verdict,verdict);
  assert.equal(flow.canResume,false);assert.equal(flow.complete,undefined);assert.equal(flow.scheduling,'paused');
  const scope={project:'p',workflowId:'graph'},instance=view.instance;
  const reply=await dashboard.owner.request({instance,op:'home.cards',payload:JSON.stringify(scope)});
  assert.equal(reply.ok,true);const cards=JSON.parse(reply.value);
  assert.equal(cards.complete,false);assert.equal(cards.cards[0].kind,'exhausted');assert.deepEqual(cards.cards[0].options,[]);
  assert.equal(await dashboard.command({...scope,instance,action:'resume',revision:30,generation:9}),'denied');
  for(const [k,value] of [['revision',29],['generation',8],['runId','stale'],['headSha','a'.repeat(40)],['verdict','pass']]){
    const old=post[k];post[k]=value;assert.equal((await dashboard.snapshot()).flows[0].steps[0].status,'needs_human');post[k]=old;
  }
  assert.deepEqual(x.g,before);
});

test('no automatic disposition for pending choices, alternative work, stale reviews or missing receipts',async()=>{
  for (const change of [x=>x.record.enabled=true,x=>x.record.settling=true,x=>x.record.status='Paused by operator',
    x=>x.record.config.publication={},x=>x.record.config.maxAttempts++,x=>x.g.definition.maxQcRounds++,
    x=>x.first.qcRounds--,x=>x.first.attempts--,x=>x.first.cascade.ceiling++,x=>x.first.cascade.permit++,
    x=>x.first.lastQc.attempt--,x=>x.first.lastQc.verdict='pass',x=>x.first.status='held',x=>x.first.pendingWork={},
    x=>x.g.rebuild.phase='pending',x=>x.g.amendments[0].status='activated',x=>x.g.amendments[0].afterQcRunId='other',
    x=>x.g.tasks.summary.status='running',x=>x.g.contests=[{}],x=>x.g.tasks.next.status='ready',
    x=>x.g.tasks.next.spec.dependsOn[0].gate='qc_finalized',x=>x.g.tasks.last.spec.dependsOn=[],
    x=>x.runs.push({...x.runs[1],phase:'uncertain'}),x=>x.runs[0].abortRequested=1,x=>x.runs[1].phase='settled',
    x=>x.runs[1].sessionId='other',x=>x.runs[1].workflowId='other',x=>x.actions[0].headSha='c'.repeat(40),
    x=>x.actions[0].testsPassed=false,x=>x.actions[1].criteriaRevision++,x=>x.actions[1].verdict='pass',
    x=>x.actions[1].runId='stale',x=>x.store.wasApplied=()=>false,x=>x.ledger.report=()=>undefined,
    x=>x.ledger.qualityReceipt=()=> '7',x=>x.ledger.evidence=()=>undefined,x=>x.ledger.findLaunch=()=>undefined,
    x=>x.durable.assertProvedCompleted=()=>{throw Error('No proof')}]){
    const x=fixture();change(x);assert.equal(x.stop(),undefined,String(change));
  }
  const x=fixture();x.approvals.push({state:'pending',taskId:'first',action:'git.commit'});
  assert.equal((await x.report()).exhaustion,undefined);
  assert.equal(questions(await x.report())[0].kind,'permission');
  x.approvals.length=0;x.first.cascade.rethink=true;
  assert.ok(spentRebuild(x.g,x.record));assert.deepEqual(questions(await x.report())[0].options,[]);
});
