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
