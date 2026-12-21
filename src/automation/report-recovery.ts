/** A failed handoff is never a QC verdict. A new reviewer must collect its own evidence. */
import {isDeepStrictEqual} from "node:util";
import {internalRunId} from "../core/identifiers.js";
import type {WorkflowInstance} from "../core/workflow.js";
import type {AgentBinding} from "../runtime/registry.js";
import type {LaunchJob} from "./engine.js";
import type {AutopilotLedger} from "./ledger.js";
import {digest} from "./quality.js";

// Separate from impl-, qc-, task- and plan-, including for maximal-length Task IDs.
export const recoveryRunId=(original:string)=>"recheck-"+digest(original).slice(0,48);
export const missingQc="missing-qc";

export function assertReviewIdentity(binding:AgentBinding,job:LaunchJob):void{
  if(!binding.requestId.startsWith("auto:")||binding.seat!=="qc"||job.kind!=="qc"||
    !binding.sessionId?.startsWith("durable:")||binding.abortRequested||
    (binding.latestKind==="agent_settled"&&binding.latestText==="Agent interrupted"))
    throw Error("Automatic QC requires an uninterrupted Durable review");
  for(const k of ["projectId","orchestraWorkspaceId","workflowId","taskId","workspaceId","runId","seat"] as const)
    if(binding[k]!==job[k])throw Error("QC identity differs from the frozen Run");
}

/** Reuse the exact launch contract without any previous model response or read receipts. */
export function recoveryJob(ledger:AutopilotLedger,workflow:WorkflowInstance,
  source:AgentBinding):LaunchJob{
  const task=workflow.tasks[source.taskId],pending=task?.pendingWork;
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
