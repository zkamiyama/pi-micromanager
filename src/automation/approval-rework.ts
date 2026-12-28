import { internalRunId } from "../core/identifiers.js";
import type { WorkflowStore } from "../core/store.js";
import type { QCRecord, WorkflowInstance } from "../core/workflow.js";
import type { AgentRegistry } from "../runtime/registry.js";
import type { AutopilotLedger } from "./ledger.js";
import type { ApprovalRequest } from "./permissions.js";
import { publicText } from "./public-evidence.js";

// An unrelated workflow edit can rotate an approval without starting another
// attempt. A new attempt can also follow a failed build or an accepted review.
export function precedingFailure(g: WorkflowInstance, a: ApprovalRequest) {
  const task = g.tasks[a.taskId];
  if (a.state !== "pending" || a.action !== "git.commit" || a.headSha !== "pre-commit" ||
      a.workflowId !== g.definition.id || task?.spec.id !== a.taskId ||
      task.spec.kind !== "implementation" || task.status !== "ready" || task.attempts < 1 ||
      a.runId !== internalRunId("impl", a.taskId, task.attempts + 1)) return;
  const qc = task.lastQc;
  return qc?.verdict === "fail" && qc.attempt === task.attempts ? qc : undefined;
}

// Only the structured review is eligible. The sealed evidence also contains
// host diagnostics, and a host failure can override a model pass.
export function sealedFailure(p: string, o: string, a: Pick<ApprovalRequest,"workflowId"|"taskId">, qc: QCRecord,
  agents: AgentRegistry, ledger: AutopilotLedger, store: WorkflowStore) {
  const { workflowId: w, taskId } = a;
  try {
    const b = agents.getRun(p, o, w, qc.runId);
    if (!b || b.taskId !== taskId || b.seat !== "qc" || b.phase !== "sealed" ||
        b.abortRequested || !b.requestId.startsWith("auto:") || !b.sessionId ||
        !store.wasApplied(p, o, w, "auto:complete:" + qc.runId)) return;
    const evidence = ledger.evidence(b), prepared = ledger.preparedTransition(b);
    const action = prepared?.action;
    if (evidence?.kind !== "qc" || evidence.runId !== qc.runId ||
        evidence.sessionId !== b.sessionId || !evidence.ref || evidence.ref !== b.evidenceRef ||
        prepared?.kind !== "qc" || prepared.details !== evidence.text ||
        action?.type !== "qc_finalized" || action.taskId !== taskId || action.runId !== qc.runId ||
        action.verdict !== "fail" || action.attempt !== qc.attempt ||
        action.headSha !== qc.headSha || action.criteriaRevision !== qc.criteriaRevision) return;
    const report = ledger.report(b);
    if (report?.kind !== "qc" || report.runId !== qc.runId || report.verdict !== "fail") return;
    return report;
  } catch {
    // A missing or inconsistent receipt cannot substitute a different reason.
    return;
  }
}

export function failureReason(p: string, o: string, a: ApprovalRequest, qc: QCRecord,
  agents: AgentRegistry, ledger: AutopilotLedger, store: WorkflowStore): string {
  const report = sealedFailure(p, o, a, qc, agents, ledger, store);
  if (!report) return "";
  const summary = publicText(report.summary, 2000).trim();
  if (summary.includes("[withheld]")) return "";
  return summary.length > 750 ? summary.slice(0, 749).replace(/[\uD800-\uDBFF]$/, "") + "…" : summary;
}
