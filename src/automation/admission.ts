import {isExternalLane} from "../core/verification-lane.js";
import {cascadeContract} from "./counsel.js";
/** Validate executable contracts as a whole, before provisioning or launching. */
import {internalRunId} from "../core/identifiers.js";
import {hasCurrentPass} from "../core/future-plan.js";
import {WorkflowError,applyAction,assertVerificationPlan,type WorkflowInstance} from "../core/workflow.js";
import {buildJobPrompt} from "./engine.js";
import type {AutopilotConfig} from "./ledger.js";
/** Keep a slot for the configured final Task while intervention nodes are pending. */
export function assertFinalizationCapacity(workflow: WorkflowInstance, incomingSlots = 0): void {
  if (workflow.tasks["mm-final-integration"]) return;
  let used = workflow.definition.tasks.length + incomingSlots;
  for (const amendment of workflow.amendments) {
    if (amendment.status === "planning") used += 5;
    if (amendment.status === "armed") used += amendment.agents.length + 1;
  }
  if (used >= 512)
    throw new WorkflowError("finalization_capacity", "Reserve a free Task slot for final integration");
}

export function validateExecutionPlan(workflow:WorkflowInstance,config:AutopilotConfig):void {
  const tasks=Object.values(workflow.tasks);
  const sources=tasks.filter(t=>t.spec.kind==="implementation"&&t.spec.systemPurpose!=="final-integration");
  const fail=(code:string,message:string):never=>{throw new WorkflowError(code,message);};
  assertVerificationPlan(workflow);
  // Capability and repository trust are separate host checks, never implied
  // by a plan, a quality policy or a model selection.
  const external=sources.filter(t=>isExternalLane(t.spec.verification));
  if(external.length && (config.runtime!=="durable"||config.managedWorktrees!==true||!config.quality||
    config.models.implementer.provider==="agy"||config.models.qc.provider==="agy"||
    external.some(({spec})=>spec.model?.startsWith("agy/")||
      (config.reviewWorkspaces?.[spec.id]!==undefined&&config.reviewWorkspaces[spec.id]!==config.workspaces[spec.id]))))
    fail("verification_unavailable","External verification requires compatible Durable writers and independent QC in the same managed checkout");
  const contract=cascadeContract(config);
  for(const task of tasks){
    if(task.spec.kind!=="implementation")continue;
    if((task.status==="passed"||task.status==="integrated")&&!hasCurrentPass(workflow,task))
      fail("stale_qc","Missing current QC PASS for "+task.spec.id);
    if(task.attempts&&task.cascade?.fingerprint!==contract?.fingerprint)
      fail("cascade_changed","Cannot change the cascade, models, checks or attempt limits after execution");
    if(contract && (task.qcBudget??workflow.definition.maxQcRounds)<contract.limit)
      fail("cascade_budget","QC budget cannot cover the configured cascade");
  }
  if(workflow.contests?.some(c=>!c.winner&&c.attemptLimit!==config.maxAttempts))
    fail("attempt_limit","Resolve the comparison before changing attempt limits");
  if(workflow.contests?.length&&(config.publication||config.finalization))
    fail("local_only","Parallel comparisons require a local workflow without publication");
  if(sources.length>100)fail("workspace_capacity","At most 100 original implementation Workspaces are supported");
  if(config.finalization){
    if(sources.length<1||sources.length>64)fail("finalization_capacity","Final integration needs 1..64 source Tasks");
    assertFinalizationCapacity(workflow);
  }
  if(config.managedWorktrees&&new Set([...Object.keys(config.workspaces),...sources.map(t=>t.spec.id)]).size+(config.finalization?1:0)>(config.maxManagedWorktrees??32))
    fail("worktree_capacity","Managed Worktree budget exceeded before Git mutation");
  // ff-only can consume multiple predecessors only when their approved
  // histories already form one chain. Independent fan-in requires an explicit
  // reviewed integration or opt-in linearization BEFORE this Workflow is saved.
  const ancestors=new Map<string,Set<string>>();
  const visit=(id:string):Set<string>=>{
    const cached=ancestors.get(id);if(cached)return cached;
    const found=new Set<string>();ancestors.set(id,found);
    for(const dep of workflow.tasks[id]!.spec.dependsOn){
      found.add(dep.taskId);for(const ancestor of visit(dep.taskId))found.add(ancestor);
    }
    return found;
  };
  if(config.convergenceMode!=="parallel")for(const task of sources){
    const parents=[...new Set(task.spec.dependsOn.filter(d=>
      workflow.tasks[d.taskId]?.spec.kind==="implementation").map(d=>d.taskId))];
    for(let i=0;i<parents.length;i++)for(let j=i+1;j<parents.length;j++){
      const a=parents[i]!,b=parents[j]!;
      if(!visit(a).has(b)&&!visit(b).has(a))
        fail("unsupported_fan_in","Independent fan-in at "+task.spec.id+
          " cannot use ff-only convergence; explicitly linearize the proposal or add a reviewed integration plan before Start");
    }
  }
  const runOwners=new Map<string,string>();
  for(const task of tasks){
    const prefixes=task.spec.kind==="implementation"?["impl","qc"] as const:["task"] as const;
    for(const prefix of prefixes)for(let attempt=1;attempt<=(task.spec.kind==="implementation"?config.maxAttempts:1);attempt++){
      const run=internalRunId(prefix,task.spec.id,attempt),owner=task.spec.id+":"+prefix+":"+attempt;
      if(runOwners.has(run)&&runOwners.get(run)!==owner)
        fail("run_id_collision","Task identifiers compose the same Run identity: "+run);
      runOwners.set(run,owner);
    }
  }
  for(const task of tasks){
    if(task.spec.systemPurpose==="final-integration")continue;
    buildJobPrompt(workflow,task,task.spec.kind);
    if(task.spec.kind==="implementation"){
      buildJobPrompt(workflow,task,"qc");
      buildJobPrompt(workflow,{...task,attempts:10},"implementation",["x".repeat(4000)]);
    }
  }
  if(config.finalization){
    // Build the largest final contract now, not after source work has incurred cost.
    let sample=structuredClone(workflow);
    for(const task of Object.values(sample.tasks)){
      if(task.spec.kind==="implementation"){
        task.status="passed";task.attempts=10;task.lastQc={runId:"qc-preflight",verdict:"pass",
          headSha:"a".repeat(64),criteriaRevision:0,attempt:10};
      }else task.status="done";
    }
    sample.amendments=[];
    if(!sample.tasks["mm-final-integration"])
      sample=applyAction(sample,{type:"prepare_final_integration"},sample.updatedAt);
    const final=sample.tasks["mm-final-integration"]!;
    buildJobPrompt(sample,final,"implementation");
    buildJobPrompt(sample,final,"qc",[],config.runtime==="durable");
  }
}
