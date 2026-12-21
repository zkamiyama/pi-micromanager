import assert from 'node:assert/strict';
// Sibling tasks can advance the revision while the browser sends the command.
// Refresh only on an explicit stale revision. Never retarget another QC attempt.
export async function requestIntervention(call,runId,model){
 const action={type:'request_intervention',interventionId:'review',targetTaskId:'alpha',afterQcRunId:runId,
  instruction:'Use exactly two independent read-only reviewers on committed acceptance.txt. Compare safety and compatibility, synthesize findings, then hold for human resume. Use only '+model.provider+'/'+model.model+'.'};
 let frozen;
 for(let attempt=0;;attempt++){
  const live=await call('get','pair'),task=live.tasks.alpha;
  assert.equal(task.status,'awaiting_qc');
  assert.equal('qc-alpha-'+task.pendingWork.attempt,runId);
  frozen??=task.pendingWork;
  assert.deepEqual(task.pendingWork,frozen);
  try{
   return await call('act',{workflowId:'pair',expectedRevision:live.revision,commandId:'acceptance-intervention',action});
  }catch(error){
   const conflict=/Expected revision (\d+), current revision (\d+)/.exec(error.message);
   if(attempt>=3||!conflict||Number(conflict[1])!==live.revision||Number(conflict[2])<=live.revision)throw error;
  }
 }
}
/** Verify observed execution metadata, not a model's claim of independence. */
export function verifyDiagnosis(workflow,runs,jobs,expectedModel){
 const amendment=workflow.amendments.find(a=>a.id==='review');
 const parent=workflow.tasks.alpha;
 const diagnosis=Object.values(workflow.tasks).filter(t=>t.parentTaskId==='alpha'&&t.spec.kind==='diagnosis');
 if(!amendment||amendment.status!=='activated'||amendment.agents.length!==2||
   parent?.status!=='held'||!parent.lastQc||!['pass','fail','inconclusive'].includes(parent.lastQc.verdict)||
   !/^[a-f0-9]{40}$/.test(parent.lastQc.headSha)||diagnosis.length!==2||
   workflow.tasks[amendment.synthesisTaskId]?.status!=='done')throw Error('two-independent-diagnoses-unproved');
 const sessions=new Set();
 for(const task of diagnosis){
  const observed=runs.filter(r=>r.workflowId===workflow.definition.id&&r.taskId===task.spec.id);
  if(task.status!=='done'||observed.length!==1||observed[0].phase!=='sealed'||!observed[0].sessionId)
   throw Error('diagnostic-outcome-unproved');
  const run=observed[0],launches=jobs.filter(j=>j.runId===run.runId);
  if(launches.length!==1)throw Error('diagnostic-launch-unproved');
  const job=launches[0];
  if(job.kind!=='diagnosis'||job.taskId!==task.spec.id||job.workflowId!==workflow.definition.id||
   job.headSha!==parent.lastQc.headSha||job.projectId!==run.projectId||job.orchestraWorkspaceId!==run.orchestraWorkspaceId||
   job.model.provider!==expectedModel.provider||job.model.model!==expectedModel.model||job.model.effort!==expectedModel.effort||
   run.provider!==job.model.provider||run.model!==job.model.model||
   expectedModel.effort!==undefined&&run.effort!==expectedModel.effort)throw Error('frozen-diagnostic-evidence-mismatch');
  sessions.add(run.sessionId);
 }
 if(sessions.size!==2)throw Error('diagnostic-sessions-not-independent');
 return {investigators:2,sourceSha:parent.lastQc.headSha,humanResumeRequired:true};
}
