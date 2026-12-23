/** A failed handoff is never a QC verdict. A new reviewer must collect its own evidence. */
import {isDeepStrictEqual} from "node:util";
import {internalRunId} from "../core/identifiers.js";
import type {WorkflowStore} from "../core/store.js";
import type {WorkflowInstance} from "../core/workflow.js";
import type {AgentBinding,AgentRegistry,BindingPhase} from "../runtime/registry.js";
import {MissingCompletion,wasInterrupted} from "../runtime/completion.js";
import type {LaunchJob} from "./engine.js";
import type {AutopilotLedger,AutopilotRecord} from "./ledger.js";
import {digest} from "./quality.js";

// Separate from impl-, qc-, task- and plan-, including for maximal-length Task IDs.
export const recoveryRunId=(original:string)=>"recheck-"+digest(original).slice(0,48);
export const missingQc="missing-qc";

/** A new reviewer consumes a session. An existing reviewer can finish
 * during an automatic stop, but an explicit pause fences both actions. */
export function recheckTransition(
  control: Pick<AutopilotRecord, "enabled" | "settling">,
  interrupted: boolean,
  phase: BindingPhase | undefined,
) {
  if (!control.enabled && !control.settling) return "ignore";
  if (interrupted) return "interrupted";
  if (!phase) return control.enabled ? "defer" : "missing";
  if (phase === "running") return "wait";
  if (phase === "settled") return "verify";
  return "reconcile";
}

/** The original and replacement read leases represent one outstanding
 * verdict. Neither can settle independently when the replacement fails. */
export function hasSettlementSibling(known: readonly AgentBinding[], failedRunId: string): boolean {
  return known.some(b => b.runId !== failedRunId && b.requestId.startsWith("auto:") &&
    (b.phase === "running" || b.phase === "settled") &&
    !(failedRunId.startsWith("recheck-") && b.runId.startsWith("qc-") &&
      recoveryRunId(b.runId) === failedRunId));
}

export function isDurableReview(binding:AgentBinding):boolean{
  const {projectId,orchestraWorkspaceId,workflowId,runId}=binding;
  return binding.sessionId==="durable:"+digest(JSON.stringify([projectId,orchestraWorkspaceId,workflowId,runId]));
}
export function assertDurableReview(binding:AgentBinding):void{
  if(!isDurableReview(binding))
    throw Error("QC handoff requires the exact scoped Durable session");
}

export function assertReviewIdentity(binding:AgentBinding,job:LaunchJob):void{
  if(!binding.requestId.startsWith("auto:")||binding.seat!=="qc"||job.kind!=="qc"||!binding.sessionId)
    throw Error("Automatic QC requires a bound reviewer");
  for(const k of ["projectId","orchestraWorkspaceId","workflowId","taskId","workspaceId","runId","seat"] as const)
    if(binding[k]!==job[k])throw Error("QC identity differs from the frozen Run");
  // Preserve the hard stop for identity errors. An interrupted reviewer
  // has no result, but other already admitted runs can still finish.
  if(wasInterrupted(binding))
    throw new MissingCompletion(binding.runId,"Run "+binding.runId+" was interrupted, not completed");
}

/** Reuse the exact launch contract without any previous model response or read receipts. */
export function recoveryJob(ledger:AutopilotLedger,workflow:WorkflowInstance,
  source:AgentBinding):LaunchJob{
  const task=workflow.tasks[source.taskId],pending=task?.pendingWork;
  assertDurableReview(source);
  if(task?.status!=="awaiting_qc"||task.spec.kind!=="implementation"||!pending||
    workflow.definition.id!==source.workflowId||pending.attempt!==task.attempts||
    source.runId!==internalRunId("qc",source.taskId,pending.attempt)||source.phase!=="settled"||
    ledger.report(source)||ledger.preparedTransition(source))
    throw Error("Missing QC recovery no longer matches a reportless pending attempt");
  const original=ledger.launchFor(source);
  assertReviewIdentity(source,original);
  if(original.headSha!==pending.headSha||original.diagnosticBudget||original.allowedMergeShas||
    (original.contract&&original.contract.attempt!==pending.attempt))
    throw Error("Missing QC recovery lost its original review contract");
  const runId=recoveryRunId(source.runId);
  if(workflow.amendments.some(a=>a.targetTaskId===source.taskId&&
    (a.status==="armed"||a.status==="planning")&&a.afterQcRunId!=="next"&&a.afterQcRunId!==runId))
    throw Error("A human intervention targets a different QC Run. Review the hold before reinspection");
  return {...original,runId};
}

/** Validate on both ordinary admission and explicit zero-input recovery. */
export function assertRecoveryJob(ledger:AutopilotLedger,workflow:WorkflowInstance,
  source:AgentBinding,job:LaunchJob):void{
  const {controlGeneration:_,...frozen}=job;
  const evidence=ledger.evidence(source);
  if(evidence?.kind!==missingQc||evidence.sessionId!==source.sessionId||
    !isDeepStrictEqual(frozen,recoveryJob(ledger,workflow,source)))
    throw Error("Recovery Run differs from the missing QC receipt");
}

const ackStage="qc-ack";
type Ack={at:number;sessionId:string;implementation:string;ref:string;headSha:string;attempt:number;criteriaRevision:number};

/** ACK means the host observed a real QC session accept work. It is not a verdict. */
export function acknowledgeQc(ledger:AutopilotLedger,store:WorkflowStore,agents:AgentRegistry,
  current:WorkflowInstance,binding:AgentBinding):void{
  const task=current.tasks[binding.taskId],pending=task?.pendingWork;
  if(task?.status!=="awaiting_qc"||task.spec.kind!=="implementation"||!pending||
    !["running","settled"].includes(binding.phase)||!binding.sessionId||
    wasInterrupted(binding))return;
  const original=internalRunId("qc",binding.taskId,pending.attempt);
  if(binding.runId!==original&&binding.runId!==recoveryRunId(original))return;
  const job=ledger.launchFor(binding);
  assertDurableReview(binding);
  assertReviewIdentity(binding,job);
  const implementation=internalRunId("impl",binding.taskId,pending.attempt);
  const {projectId:p,orchestraWorkspaceId:o,workflowId:w}=binding;
  const writer=agents.getRun(p,o,w,implementation);
  if(!writer||writer.phase!=="sealed"||writer.taskId!==binding.taskId||writer.seat!=="implementer"||
    !writer.requestId.startsWith("auto:")||current.definition.id!==w||
    !store.wasApplied(p,o,w,"auto:complete:"+implementation))
    throw Error("QC handoff has no sealed implementation receipt");
  assertDurableReview(writer);
  const proof=ledger.evidence(writer),transition=ledger.preparedTransition(writer),action=transition?.action;
  if(transition?.kind!=="implementation"||transition.details!==proof?.text||
    proof?.kind!=="implementation"||proof.ref!==writer.evidenceRef||proof.sessionId!==writer.sessionId||
    action?.type!=="implementation_finished"||action.taskId!==binding.taskId||!action.testsPassed||
    action.headSha!==pending.headSha||action.criteriaRevision!==pending.criteriaRevision||
    pending.attempt!==task.attempts||job.headSha!==pending.headSha||
    (job.contract&&job.contract.attempt!==pending.attempt))
    throw Error("QC handoff differs from the verified implementation");
  const facts={sessionId:binding.sessionId,implementation,ref:proof.ref,...pending};
  const matches=()=>{
    const row=ledger.qualityReceipt(binding,ackStage);
    if(!row)return false;
    const {at,...recorded}=JSON.parse(row) as Ack;
    if(!Number.isSafeInteger(at)||!isDeepStrictEqual(recorded,facts))
      throw Error("QC receipt conflicts with this handoff");
    return true;
  };
  if(matches())return;
  try{ledger.recordQuality(binding,ackStage,JSON.stringify({at:Date.now(),...facts}));}
  catch(error){if(!matches())throw error;} // A competing observation may have won the insert.
}

type HandoffEvent={at:number;taskId:string;runId:string;role:"host";event:"qc_ack"|"recheck"|"recovered";summary:string};
/** The projection intentionally excludes prompts, reports and test output. */
export function recoveryHandoffs(ledger:AutopilotLedger,known:readonly AgentBinding[],limit=100):HandoffEvent[]{
  const rows:HandoffEvent[]=[];
  // Recording a missing report precedes host capacity admission. Count a
  // recheck only after the matching replacement has accepted this snapshot.
  const missing=new Map<string,AgentBinding>();
  const accepted=new Map<string,number>();
  for(const b of known){
    if(b.seat!=="qc"||!b.sessionId||!b.requestId.startsWith("auto:"))continue;
    const ack=ledger.qualityReceipt(b,ackStage);
    if(!ack)continue;
    let data:Ack;
    try{data=JSON.parse(ack) as Ack;}catch{continue;}
    if(!data||typeof data!=="object")continue;
    const {at,sessionId,headSha,attempt}=data;
    if(sessionId!==b.sessionId||!Number.isSafeInteger(at)||!Number.isSafeInteger(attempt)||typeof headSha!=="string"||!/^[a-f0-9]{40,64}$/.test(headSha))continue;
    const handoff=(runId:string)=>JSON.stringify([b.projectId,b.orchestraWorkspaceId,b.workflowId,
      b.workspaceId,b.taskId,attempt,headSha,data.criteriaRevision,runId]);
    if(b.runId.startsWith("recheck-")&&isDurableReview(b))accepted.set(handoff(b.runId),at);
    const base={taskId:b.taskId,runId:b.runId,role:"host" as const};
    rows.push({...base,at,event:"qc_ack",summary:"QC accepted attempt "+attempt+" at "+headSha.slice(0,12)});
    const evidence=ledger.evidence(b);
    if(evidence?.sessionId!==sessionId)continue;
    if(evidence.kind===missingQc&&isDurableReview(b))
      missing.set(handoff(recoveryRunId(b.runId)),b);
    if(b.phase==="sealed"&&b.runId.startsWith("recheck-")&&evidence.kind==="qc"&&evidence.ref===b.evidenceRef){
      const action=ledger.preparedTransition(b)?.action;
      if(action?.type==="qc_finalized"&&action.runId===b.runId&&action.headSha===headSha)
        rows.push({...base,at:Date.parse(evidence.createdAt),event:"recovered",summary:"Read-only recheck returned "+action.verdict});
    }
  }
  for(const [key,b] of missing){
    const at=accepted.get(key);
    if(at!==undefined)rows.push({taskId:b.taskId,runId:b.runId,role:"host",at,event:"recheck",
      summary:"No verdict. A new reviewer accepted one read-only recheck."});
  }
  return rows.sort((a,b)=>b.at-a.at).slice(0,limit);
}
