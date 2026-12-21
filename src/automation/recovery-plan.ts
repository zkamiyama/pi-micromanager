import type { WorkflowInstance } from "../core/workflow.js";
import type { AgentBinding } from "../runtime/registry.js";
import type { AutopilotRecord } from "./ledger.js";
import type { CounselRequest } from "./counsel.js";

export type Anomaly = "uncertain-run" | "blocked-graph" | "snapshot-mismatch" | "missing-qc"
  | "silent" | "uncertain_input" | "dirty-worktree" | "interrupted";
export type Incident = (CounselRequest & { reason: "rework" }) |
  { role: "supervisor"; reason: Anomaly; taskId: string; runId?: string; reminders?: number };

/** Summarize the entire graph. Bound details, and always disclose omissions.
 * Keep transcripts, private diagnostics and model thoughts out of the request. */
export function recoveryContext(record: AutopilotRecord, graph: WorkflowInstance,
  bindings: readonly AgentBinding[], incident: Incident) {
  const target = graph.tasks[incident.taskId];
  if (!target || graph.definition.id !== record.workflowId) throw Error("Unknown recovery target");
  const counts: Record<string, number> = {};
  const all = Object.values(graph.tasks);
  const neighbors = new Set(target.spec.dependsOn.map(d => d.taskId));
  const active = new Map<string,string[]>();
  for (const b of bindings) {
    if (b.projectId !== record.projectId || b.orchestraWorkspaceId !== record.orchestraWorkspaceId ||
      b.workflowId !== record.workflowId || ["sealed","failed"].includes(b.phase)) continue;
    const states = active.get(b.taskId) ?? [];
    if (states.length < 4) states.push(b.seat + "/" + b.phase);
    active.set(b.taskId,states);
  }
  for (const t of all) {
    counts[t.status] = (counts[t.status] ?? 0) + 1;
    if (t.spec.dependsOn.some(d => d.taskId === incident.taskId)) neighbors.add(t.spec.id);
  }
  const rank = (id:string) => id === incident.taskId ? 0 : neighbors.has(id) ? 1 : active.has(id) ? 2 : 3;
  const nodes: unknown[] = [];
  let bytes = 0;
  for (const t of all.sort((a,b) => rank(a.spec.id) - rank(b.spec.id))) {
    const node = { id:t.spec.id, state:t.status, attempts:t.attempts, qcRounds:t.qcRounds,
      lastVerdict:t.lastQc?.verdict, sessions:active.get(t.spec.id),
      waitingFor:t.spec.dependsOn.slice(0,8), dependencyCount:t.spec.dependsOn.length };
    bytes += JSON.stringify(node).length;
    if (bytes > 12000) break;
    nodes.push(node);
  }
  return {
    revision:graph.revision, reason:incident.reason, taskId:incident.taskId, title:target.spec.title,
    requirements:target.spec.description?.slice(0,2000),
    criteria:target.spec.acceptanceCriteria?.map(c => c.slice(0,240)),
    pendingHead:target.pendingWork?.headSha, maxAttempts:record.config.maxAttempts,
    maxQcRounds:target.qcBudget ?? graph.definition.maxQcRounds, counts, nodes,
    omittedNodes:all.length-nodes.length,
    ...(incident.reason === "rework" ? {failures:incident.failures.slice(-9)} :
      {runId:incident.runId,reminders:incident.reminders}),
  };
}
