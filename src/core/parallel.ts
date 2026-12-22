import { canPropagate } from "./future-plan.js";
import type { WorkflowInstance } from "./workflow.js";

// A queued review needs an unreserved slot. A running task already owns
// a reservation and needs only physical session capacity.
export function mayDispatch(
  review: boolean,
  reserved: boolean,
  live: boolean,
  full: boolean,
  sessionsFull: boolean,
  roleFull: boolean,
) {
  return !live && !sessionsFull && (review ? !full && !roleFull : reserved);
}
export function mayJoin(
  parallel: boolean,
  approved: boolean,
  sealed: boolean,
  clean: boolean,
  tracked: boolean,
) {
  return parallel && approved && sealed && clean && tracked;
}

/** A new input must preserve every earlier integration into this checkout.
 * Git ancestry and the sealed reviewer session are checked separately by the host. */
export function priorIntegration(
  g: WorkflowInstance,
  target: string,
  workspace: string,
  branch: string,
  head: string,
  receipt: {
    state: "completed" | "reserved";
    sourceTaskId: string;
    targetTaskId: string;
    targetWorkspaceId: string;
    branch: string;
    qcRunId: string;
    sourceSha: string;
    resultSha?: string | null;
  },
) {
  const source = g.tasks[receipt.sourceTaskId];
  const child = g.tasks[target];
  if (receipt.state !== "completed" || receipt.targetTaskId !== target ||
      receipt.targetWorkspaceId !== workspace || receipt.branch !== branch ||
      !child?.spec.dependsOn.some(d => d.taskId === receipt.sourceTaskId) ||
      source?.spec.kind !== "implementation" || !["passed","integrated"].includes(source.status) ||
      !canPropagate(g,receipt.sourceTaskId) || source.lastQc?.runId !== receipt.qcRunId ||
      source.lastQc.headSha !== receipt.sourceSha) return "changed";
  return (receipt.resultSha ?? receipt.sourceSha) === head ? "baseline" : "ancestor";
}

export function criticalOrder(g: WorkflowInstance) {
  const tasks = Object.values(g.tasks);
  const children = new Map<string, string[]>();
  for (const t of tasks)
    for (const d of t.spec.dependsOn) {
      const list = children.get(d.taskId) ?? [];
      list.push(t.spec.id);
      children.set(d.taskId, list);
    }
  const memo = new Map<string, number>();
  function height(id: string): number {
    const h = memo.get(id);
    if (h !== undefined) return h;
    const depth = 1 + Math.max(0, ...(children.get(id) ?? []).map(height));
    memo.set(id, depth);
    return depth;
  }
  return tasks.sort((a, b) => height(b.spec.id) - height(a.spec.id));
}

export function slots(ceiling: number, pressure: number, occupied: number) {
  return Math.max(0, Math.min(ceiling, Math.max(1, pressure)) - occupied);
}
