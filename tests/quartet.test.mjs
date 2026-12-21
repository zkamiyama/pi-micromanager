import test from 'node:test';
import assert from 'node:assert/strict';
import {requestIntervention,verifyDiagnosis} from './helpers/quartet.mjs';
test('ADR19 execution evidence requires two sealed distinct diagnoses with identical frozen QC source and configured model',()=>{
 const model={provider:'faux',model:'faux-1'},sha='a'.repeat(40);
 const workflow={definition:{id:'pair'},amendments:[{id:'review',status:'activated',agents:[{},{}],synthesisTaskId:'s'}],
  tasks:{alpha:{status:'held',lastQc:{verdict:'pass',headSha:sha}},s:{status:'done'},
   a:{spec:{id:'a',kind:'diagnosis'},parentTaskId:'alpha',status:'done'},
   b:{spec:{id:'b',kind:'diagnosis'},parentTaskId:'alpha',status:'done'}}};
 const runs=['a','b'].map(id=>({workflowId:'pair',taskId:id,runId:'run-'+id,sessionId:'session-'+id,
  projectId:'p',orchestraWorkspaceId:'o',phase:'sealed',...model}));
 const jobs=runs.map(r=>({...r,kind:'diagnosis',headSha:sha,model}));
 assert.equal(verifyDiagnosis(workflow,runs,jobs,model).investigators,2);
 const max={...model,effort:'max'},maxJobs=jobs.map(j=>({...j,model:max})),maxRuns=runs.map(r=>({...r,effort:'max'}));
 assert.equal(verifyDiagnosis(workflow,maxRuns,maxJobs,max).investigators,2);
 assert.throws(()=>verifyDiagnosis(workflow,[maxRuns[0],{...maxRuns[1],effort:'low'}],maxJobs,max),/mismatch/);
 for(const wrong of [runs.slice(0,1),[runs[0],{...runs[1],phase:'uncertain'}],
  [runs[0],{...runs[1],sessionId:runs[0].sessionId}]])assert.throws(()=>verifyDiagnosis(workflow,wrong,jobs,model));
 assert.throws(()=>verifyDiagnosis(workflow,runs,[jobs[0],{...jobs[1],headSha:'b'.repeat(40)}],model),/mismatch/);
 assert.throws(()=>verifyDiagnosis({...workflow,amendments:[{...workflow.amendments[0],agents:[{}]}]},runs,jobs,model),/unproved/);
 assert.throws(()=>verifyDiagnosis({...workflow,tasks:{...workflow.tasks,alpha:{...workflow.tasks.alpha,status:'ready'}}},runs,jobs,model),/unproved/);
});

test('Studio QC intervention refreshes only a stale revision on the same pending work',async()=>{
 const commands=[],model={provider:'faux',model:'faux-1'};
 const get=()=>({revision:5+commands.length,tasks:{alpha:{status:'awaiting_qc',
  pendingWork:{attempt:1,headSha:'a'.repeat(40),criteriaRevision:1}}}});
 const call=async(op,body)=>{
  if(op==='get')return get();
  commands.push(body);
  if(commands.length===1)throw Error('Expected revision 5, current revision 6');
  return {revision:7};
 };
 assert.deepEqual(await requestIntervention(call,'qc-alpha-1',model),{revision:7});
 assert.equal(commands.length,2);
 assert.equal(commands[0].expectedRevision,5);
 assert.deepEqual(commands[1],{...commands[0],expectedRevision:6});
});

test('Studio intervention fails on target change, transport errors and repeated conflicts',async()=>{
 for(const scenario of ['head','attempt','settled','transport','contended']){
  let sends=0;
  const call=async op=>{
   if(op==='get')return {revision:5+sends,tasks:{alpha:{
    status:sends&&scenario==='settled'?'held':'awaiting_qc',
    pendingWork:{attempt:sends&&scenario==='attempt'?2:1,headSha:sends&&scenario==='head'?'b':'a',criteriaRevision:1}}}};
   sends++;
   if(scenario==='transport')throw Error('lost response');
   throw Error('Expected revision '+(4+sends)+', current revision '+(5+sends));
  };
  await assert.rejects(requestIntervention(call,'qc-alpha-1',{provider:'faux',model:'faux-1'}));
  assert.equal(sends,scenario==='contended'?4:1,scenario);
 }
});
