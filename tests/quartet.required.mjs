// Required on a host supporting Bubblewrap. The browser uses Studio's normal
// authenticated HTTP and WebSocket connection. Only model replies are scripted.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {ModelRuntime} from '@earendil-works/pi-coding-agent';
import {InMemoryCredentialStore} from '@earendil-works/pi-ai';
import {ownerBrowser,model,profile,definition} from './helpers/owner-browser.mjs';
import {quartetModels} from './helpers/quartet-model.mjs';
import {requestIntervention,verifyDiagnosis} from './helpers/quartet.mjs';

function read(state,file,sql){
  const db=new DatabaseSync(join(state,file),{readOnly:true,allowExtension:false});
  try{return db.prepare(sql).all();}
  finally{db.close();}
}
const target=({workflowId,taskId,runId,sessionId})=>({workflowId,taskId,runId,sessionId});

test('Four concurrent Studio runs, QC intervention, independent diagnosis and restart without replay',
  {timeout:240000},async t=>{
  const original=ModelRuntime.create;
  const models=quartetModels(await original.call(ModelRuntime,{credentials:new InMemoryCredentialStore(),
    modelsPath:null,allowModelNetwork:false,refreshOnCreate:false}));
  ModelRuntime.create=async()=>models;
  t.after(()=>{ModelRuntime.create=original;});
  const x=await ownerBrowser(t);
  const state=workflowId=>x.post('snapshot',{workflowId});
  const call=async(op,input)=>op==='get'?(await state(input)).workflow:x.post(op,input);
  const metrics=()=>read(x.state,'run-safety.sqlite',
    'SELECT SUM(requests) AS requests,SUM(tools) AS tools FROM safety_runs');
  async function start(id,names){
    await x.post('create',definition(id,names));
    await x.post('auto.configure',{workflowId:id,config:profile});
    await x.post('auto.start',{workflowId:id});
  }
  async function wait(id,stage,check,timeout=60000){
    const end=Date.now()+timeout;
    for(;;){
      const snapshot=await state(id);
      const result=await check(snapshot);
      if(result)return result;
      if(Date.now()>end||snapshot.auto.status?.includes('Production sandbox refused')){
        const phases=snapshot.runs.map(r=>r.runId+'='+r.phase);
        throw Error(stage+' failed: '+snapshot.auto.status+' '+phases.join(', '));
      }
      await delay(200);
    }
  }

  const ids=['alpha','beta','gamma','delta'];
  await start('pair',ids);
  const parallel=await wait('pair','concurrent implementation',({runs})=>{
    const active=runs.filter(r=>r.phase==='running'&&r.seat==='implementer');
    return active.length===4&&active;
  },25000);
  assert.equal(new Set(parallel.map(run=>run.workspaceId)).size,4);
  const page=x.page;
  await page.locator('.taskcard .badge.running').nth(3).waitFor();
  const panel=page.locator('.docks .conversation').filter({hasText:parallel[0].runId});
  await panel.locator('textarea').fill('Keep the exact synthetic task contract. Do not publish.');
  const receipt=page.waitForResponse(r=>r.url().endsWith('/api/agents.command'));
  await panel.getByRole('button',{name:'送信',exact:true}).click();
  const ack=await receipt;
  assert.equal(ack.request().postDataJSON().sessionId,parallel[0].sessionId);
  assert.equal((await ack.json()).status,'ok');

  const qc=await wait('pair','independent QC',({runs})=>
    runs.find(r=>r.taskId==='alpha'&&r.seat==='qc'&&r.phase==='running'));
  await requestIntervention(call,qc.runId,model);
  const steer=await x.post('agents.command',{...target(qc),action:'steer',requestId:'acceptance-qc',
    text:'Continue independent QC of this exact source. Do not waive the human hold.'});
  assert.equal(steer.status,'ok');
  const held=await wait('pair','independent diagnoses',snapshot=>{
    const workflow=snapshot.workflow;
    const amendment=workflow.amendments.find(a=>a.id==='review');
    return amendment?.synthesisTaskId&&workflow.tasks[amendment.synthesisTaskId].status==='done'&&snapshot;
  },90000);
  const jobs=read(x.state,'autopilot.sqlite',"SELECT job_json FROM autopilot_launches WHERE workflow_id='pair' LIMIT 65");
  assert.ok(jobs.length<=64);
  verifyDiagnosis(held.workflow,held.runs,jobs.map(r=>JSON.parse(r.job_json)),model);
  assert.equal(held.workflow.tasks.alpha.lastQc.verdict,'pass');
  const resume={workflowId:'pair',expectedRevision:held.workflow.revision,commandId:'acceptance-resume',
    action:{type:'resume_after_diagnosis',amendmentId:'review',decision:'accept_pass'}};
  const resumed=await x.post('act',resume);
  assert.equal((await x.post('act',resume)).revision,resumed.revision);
  await x.post('auto.start',{workflowId:'pair'});
  await wait('pair','all reviews passed',({runs,workflow})=>runs.every(r=>r.phase==='sealed')&&
    ids.every(id=>workflow.tasks[id].lastQc?.verdict==='pass'&&workflow.tasks[id].status==='passed'));
  await x.post('auto.pause',{workflowId:'pair'});
  const stable=(await state('pair')).runs;
  assert.ok(ids.every(id=>stable.some(r=>r.taskId===id&&r.seat==='qc')));
  const before=metrics();
  await x.restart();
  assert.deepEqual((await state('pair')).runs.map(r=>r.runId).sort(),stable.map(r=>r.runId).sort());
  assert.deepEqual(metrics(),before);

  await start('abort-case',['abort-probe']);
  const active=await wait('abort-case','worker tool started',async({runs})=>{
    const run=runs.find(r=>r.phase==='running');
    if(!run)return false;
    const events=await x.post('agents.history',target(run));
    return events.some(e=>e.kind==='tool_started'&&e.text==='bash')&&run;
  },30000);
  const abort=await x.post('agents.command',{...target(active),action:'abort',requestId:'acceptance-abort'});
  assert.equal(abort.status,'ok');
  await wait('abort-case','abort acknowledged',({runs})=>runs[0]?.abortRequested===1&&runs[0].phase!=='running');
  await x.post('auto.pause',{workflowId:'abort-case'});
  const interrupted=metrics();
  await x.restart();
  const {runs}=await state('abort-case');
  assert.equal(runs.length,1);
  assert.equal(runs[0].sessionId,active.sessionId);
  assert.equal(runs[0].abortRequested,1);
  assert.notEqual(runs[0].phase,'sealed');
  assert.deepEqual(metrics(),interrupted);
});
