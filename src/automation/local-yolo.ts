import { isDeepStrictEqual } from "node:util";
import { localPermissions } from "../core/permissions.js";
import { recoveryBudget } from "../core/cascade.js";
import type { WorkflowInstance, TaskState } from "../core/workflow.js";
import type { WorkflowStore } from "../core/store.js";
import type { AgentBinding } from "../runtime/registry.js";
import type { AutopilotRecord, AutopilotLedger } from "./ledger.js";
import { cascadeContract, failureHistory } from "./counsel.js";
import { cascadeStop } from "./stop-record.js";

// Persisted workflow authority, never today's preference or an inferred mode.
// The host separately checks the local owner, report route and live interlocks.
export function managedYolo(r: AutopilotRecord, g: WorkflowInstance) {
  const c = r.config;
  return !!c.recovery && !!c.quality && !!c.managedWorktrees && c.runtime === "durable" &&
    c.test.execution === "sandbox" && !c.automaticDiagnosis && !c.publication && !c.finalization &&
    isDeepStrictEqual(g.definition.permissions, localPermissions(true));
}

export function parallelScope(r: AutopilotRecord, g: WorkflowInstance) {
  return r.workflowId === g.definition.id && !r.archive && !r.settling && managedYolo(r,g) &&
    r.config.convergenceMode === "parallel" && !g.contests?.length &&
    !g.amendments.some(a=>a.status!=="completed" && a.status!=="cancelled") &&
    !Object.values(g.tasks).some(t=>t.status==="held" || t.cascade?.rethink);
}

// Do not rotate the generation out from under a current sibling. No new
// capacity, permit, Start, QC or settlement right is created here.
export function preserveSibling(delegated:boolean, enabled:boolean, eligible:boolean, pending:boolean, current:boolean) {
  return delegated && enabled && eligible && pending && current;
}

function stopped(t:TaskState) {
  return t.status==="needs_human" && t.spec.kind==="implementation" && !t.spec.systemPurpose &&
    !!t.cascade && t.attempts>=t.cascade.limit && !t.cascade.rethink && !t.pendingWork;
}

// Only the exact automatic stop. Even a valid sibling cannot absorb a
// second fault, an ambiguous lease, an owner hold or a pending proposal.
export function siblingStart(r:AutopilotRecord,g:WorkflowInstance,open:AgentBinding[],queued:(b:AgentBinding)=>boolean) {
  const tasks=Object.values(g.tasks);
  if(r.enabled || !parallelScope(r,g) || g.rebuild?.phase==="pending" || g.rebuild?.phase==="planning" ||
    !tasks.some(t=>stopped(t) && r.status===cascadeStop(t.spec.id)) ||
    tasks.some(t=>t.status==="needs_human"&&!stopped(t)) || !open.every(queued))return false;
  return open.length>0 || tasks.some(t=>t.status==="ready" && t.cascade?.permit===t.attempts+1 &&
    recoveryBudget(t.attempts,r.config.maxAttempts,t.cascade.ceiling,t.qcRounds,
      t.qcBudget??g.definition.maxQcRounds).canRetry);
}

export const retryChoices=["continue","reset-qc","reset-all"] as const;
export type RetryChoice=typeof retryChoices[number];
export function retryChoice(value:unknown):value is RetryChoice {
  return retryChoices.some(choice=>choice===value);
}

// A contingent strategy is not a permit. Reconstruct the precise earlier
// consultation from sealed evidence; require the next definite host failure.
// Never infer a choice from advice, a failed consultation or a manual Start.
export function contingentRetry(r:AutopilotRecord,g:WorkflowInstance,t:TaskState,runs:AgentBinding[],
  ledger:AutopilotLedger,store:WorkflowStore) {
  const c=t.cascade, contract=cascadeContract(r.config), id=t.spec.id;
  if(!r.enabled || !parallelScope(r,g) || !stopped(t) || !c || c.permit || !contract ||
    !isDeepStrictEqual(c,contract) || t.attempts!==c.limit || g.rebuild ||
    !recoveryBudget(t.attempts,r.config.maxAttempts,c.ceiling,t.qcRounds,t.qcBudget??g.definition.maxQcRounds).canRetry ||
    runs.some(b=>b.phase!=="sealed"))return;
  const overrides=ledger.attemptPolicy(r.projectId,r.orchestraWorkspaceId,r.workflowId,id);
  if(overrides.implementer||overrides.qc)return;
  const all=failureHistory(r,t,runs,ledger,store), last=all.at(-1);
  if(all.length!==c.limit || last?.kind!=="implementation")return;
  const writer=runs.find(b=>b.runId===last.runId);
  if(!writer || ledger.findLaunch(writer)?.taskId!==id ||
    ["project-unissued-v1","project-retired-v1","project-quiescence-v1"].some(stage=>ledger.qualityReceipt(writer,stage)))return;
  return ledger.recovery.contingency(r,{taskId:id,role:"architect",failures:all.slice(0,-1),
    level:r.config.recovery!.cascade!.length,reason:"rework"});
}
