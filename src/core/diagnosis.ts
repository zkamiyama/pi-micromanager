import { contestFor } from "./future-plan.js";
import { diagnosisTaskId, synthesisTaskId } from "./identifiers.js";
import type { Amendment, TaskState, WorkflowInstance } from "./workflow.js";

/** Older holds kept "next". Explicit run IDs must match the current attempt. */
export function heldReviewMatches(g: WorkflowInstance, t: TaskState, a: Amendment): boolean {
  const qc = t.lastQc;
  return !!qc && t.attempts > 0 && qc.attempt === t.attempts &&
    (a.afterQcRunId === "next" || a.afterQcRunId === qc.runId) &&
    // Rework can hit the cascade limit before another attempt even starts.
    !(qc.verdict === "pass" && g.amendments.some(other => other.status === "completed" &&
      other.targetTaskId === t.spec.id && other.afterQcRunId === qc.runId));
}

/** Check both ends of an intervention before spending a run or releasing a hold.
 * A previous episode may have the same parent and even the same QC run. */
function activeReview(g: WorkflowInstance, t: TaskState, a: Amendment) {
  return t.spec.kind === "implementation" && t.status === "held" &&
    a.targetTaskId === t.spec.id && a.status === "activated" &&
    a.synthesisTaskId === synthesisTaskId(a.id) &&
    !!a.agents?.length && heldReviewMatches(g, t, a);
}

function investigates(t: TaskState | undefined, parent: string) {
  return t?.spec.kind === "diagnosis" && t.parentTaskId === parent &&
    t.spec.dependsOn.length === 1 && t.spec.dependsOn[0]?.taskId === parent &&
    t.spec.dependsOn[0].gate === "qc_finalized";
}

function investigationsDone(g: WorkflowInstance, a: Amendment, synthesis: TaskState) {
  const deps = synthesis.spec.dependsOn;
  return synthesis.spec.kind === "synthesis" && synthesis.parentTaskId === a.targetTaskId &&
    deps.length === a.agents.length && a.agents.every(agent => {
      const id = diagnosisTaskId(a.id, agent.id);
      const child = g.tasks[id];
      return child?.spec.id === id && child.status === "done" && investigates(child, a.targetTaskId) &&
        deps.some(d => d.taskId === id && d.gate === "completed");
    });
}

/** Static tasks have ordinary DAG gates. Generated tasks also need their own active hold. */
export function interventionAllowsStart(g: WorkflowInstance, t: TaskState): boolean {
  if (!t.parentTaskId) return true;
  const parent = g.tasks[t.parentTaskId];
  if (!parent || t.attempts !== 0) return false;
  return g.amendments.some(a => activeReview(g, parent, a) && (
    t.spec.kind === "diagnosis"
      ? investigates(t, parent.spec.id) && a.agents.some(agent => diagnosisTaskId(a.id, agent.id) === t.spec.id)
      : t.spec.id === a.synthesisTaskId && investigationsDone(g, a, t)
  ));
}

export function diagnosisDecisionReady(g: WorkflowInstance, t: TaskState, a: Amendment): boolean {
  const summary = a.synthesisTaskId && g.tasks[a.synthesisTaskId];
  return !!summary && summary.spec.id === a.synthesisTaskId && summary.status === "done" &&
    activeReview(g, t, a) && investigationsDone(g, a, summary);
}

/** Closing an exhausted comparison releases no dependent. Selection is separate. */
export function canCloseFailedAlternative(g: WorkflowInstance, t: TaskState, a: Amendment): boolean {
  const contest = contestFor(g, t.spec.id);
  return !!contest && !contest.winner && t.attempts === contest.attemptLimit &&
    (t.lastQc?.verdict === "fail" || t.lastQc?.verdict === "inconclusive") &&
    diagnosisDecisionReady(g, t, a);
}

export function implementationLimit(t: TaskState, maxAttempts?: number) {
  return Math.min(t.cascade?.ceiling ?? Infinity, maxAttempts ?? Infinity);
}

/** A host without cascade supplies its limit at decision time. Reaching
 * the earlier cascade stop or running out of QC rounds is insufficient. */
export function canCloseFailedDiagnosis(g: WorkflowInstance, t: TaskState, a: Amendment, maxAttempts?: number): boolean {
  if (contestFor(g, t.spec.id)) return canCloseFailedAlternative(g, t, a);
  // A paused host can lower its limit below the number of attempts already
  // spent. Pinned cascades cannot change their ceiling after the first start.
  const limit = t.cascade?.ceiling ?? maxAttempts;
  return limit !== undefined && Number.isSafeInteger(limit) && limit > 0 &&
    (t.cascade ? t.attempts === limit : t.attempts >= limit) &&
    (t.lastQc?.verdict === "fail" || t.lastQc?.verdict === "inconclusive") &&
    diagnosisDecisionReady(g, t, a);
}
