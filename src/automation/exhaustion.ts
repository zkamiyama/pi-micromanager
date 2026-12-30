import { hasCurrentPass, planBarrier } from "../core/future-plan.js";
import { internalRunId } from "../core/identifiers.js";
import type { WorkflowInstance } from "../core/workflow.js";
import type { WorkflowStore } from "../core/store.js";
import type { AgentBinding } from "../runtime/registry.js";
import type { AutopilotLedger, AutopilotRecord } from "./ledger.js";
import { digest } from "./quality.js";
import { cascadeStop } from "./stop-record.js";

/** A result for this plan, not a workflow transition. Only the last permitted
 * attempt AFTER a resolved rebuild can qualify. No inference from a blank
 * card, hidden requirements, a pause, missing evidence or QC counts alone. */
export function spentRebuild(g: WorkflowInstance, r: AutopilotRecord) {
  const b = g.rebuild;
  if (r.enabled || r.settling || r.config.runtime !== "durable" || r.config.publication ||
      r.config.finalization?.autoMerge || !b || b.phase !== "applied" || g.contests?.length ||
      g.definition.id !== r.workflowId || planBarrier(g)) return;
  const id = b.taskId, t = g.tasks[id], c = t?.cascade, q = t?.lastQc;
  if (t?.spec.kind !== "implementation" || t.spec.id !== id || t.spec.systemPurpose ||
      t.status !== "needs_human" || t.pendingWork || !c || !q || q.attempt !== t.attempts ||
      !Number.isSafeInteger(c.ceiling) || c.limit < 3 || c.limit >= c.ceiling ||
      t.attempts !== c.ceiling || c.permit !== t.attempts || r.config.maxAttempts !== c.ceiling ||
      !Number.isSafeInteger(t.qcRounds) || t.qcRounds <= 0 || t.qcRounds > t.attempts ||
      t.qcRounds !== (t.qcBudget ?? g.definition.maxQcRounds) || b.runId === q.runId ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(q.headSha)) return;
  if (!(q.verdict === "fail" && r.status === cascadeStop(id)) &&
      !(q.verdict === "inconclusive" && r.status === `Inconclusive QC for ${id}; inspect evidence before resuming`)) return;
  const a = g.amendments.find(x => x.id === "supervisor-rebuild");
  if (!a || a.status !== "completed" || a.resolution !== "rework" || a.targetTaskId !== id ||
      a.afterQcRunId !== b.runId || !a.synthesisTaskId || g.tasks[a.synthesisTaskId]?.status !== "done") return;

  // Every remaining implementation must be unstarted and transitively
  // dependent on this non-pass. A qc_finalized edge alone is NOT blocked.
  const blocked = new Set([id]);
  const rest = Object.values(g.tasks).filter(x => x !== t);
  const waiting = rest.filter(x => x.status === "blocked");
  for (const x of rest) {
    if (x.spec.kind !== "implementation") { if (x.status !== "done") return; }
    else if (x.status === "blocked") { if (x.attempts || x.qcRounds || x.pendingWork || x.lastQc) return; }
    else if (!["passed", "integrated"].includes(x.status) || !hasCurrentPass(g, x)) return;
  }
  for (let size = 0; size !== blocked.size;) {
    size = blocked.size;
    for (const x of waiting) if (x.spec.dependsOn.some(d => blocked.has(d.taskId) &&
        (d.taskId !== id || d.gate !== "qc_finalized"))) blocked.add(x.spec.id);
  }
  if (waiting.some(x => !blocked.has(x.spec.id))) return;
  return { taskId: id, review: q };
}

/** Reconcile the final writer and its independent review with committed
 * transitions and immutable Run evidence. This cannot verify a PASS. */
export function sealedExhaustion(g: WorkflowInstance, r: AutopilotRecord,
  runs: readonly AgentBinding[], ledger: AutopilotLedger, store: WorkflowStore,
  durable: { assertProvedCompleted(b: AgentBinding): void }) {
  const stop = spentRebuild(g, r);
  if (!stop || runs.some(x => x.phase !== "sealed")) return;
  const { taskId, review: q } = stop;
  const { projectId: p, orchestraWorkspaceId: o, workflowId: w } = r;
  function receipt(run: string, kind: "implementation" | "qc") {
    const found = runs.filter(x => x.runId === run), b = found[0];
    if (!b || found.length !== 1 || b.projectId !== p || b.orchestraWorkspaceId !== o || b.workflowId !== w ||
        b.taskId !== taskId || b.abortRequested || b.seat !== (kind === "qc" ? "qc" : "implementer") ||
        !b.requestId.startsWith("auto:") || b.sessionId !== "durable:" + digest(JSON.stringify([p, o, w, run]))) return;
    durable.assertProvedCompleted(b);
    const e = ledger.evidence(b), prepared = ledger.preparedTransition(b), launch = ledger.findLaunch(b);
    if (!e?.ref || e.kind !== kind || e.sessionId !== b.sessionId || e.runId !== run || e.ref !== b.evidenceRef ||
        prepared?.kind !== kind || prepared.details !== e.text || !store.wasApplied(p, o, w, "auto:complete:" + run) ||
        launch?.kind !== kind || launch.runId !== run || launch.taskId !== taskId || launch.workspaceId !== b.workspaceId ||
        launch.projectId !== p || launch.orchestraWorkspaceId !== o || launch.workflowId !== w || launch.seat !== b.seat ||
        (launch.contract && launch.contract.attempt !== q.attempt)) return;
    return { b, launch, action: prepared.action };
  }
  try {
    const writer = receipt(internalRunId("impl", taskId, q.attempt), "implementation");
    const review = receipt(q.runId, "qc");
    if (!writer || !review || review.launch.headSha !== q.headSha ||
        writer.launch.contract?.version !== review.launch.contract?.version) return;
    const a = writer.action, v = review.action;
    if (a.type !== "implementation_finished" || !a.testsPassed || v.type !== "qc_finalized" ||
        v.runId !== q.runId || v.attempt !== q.attempt || v.verdict !== q.verdict ||
        [a, v].some(x => x.taskId !== taskId || x.headSha !== q.headSha || x.criteriaRevision !== q.criteriaRevision)) return;
    const report = ledger.report(review.b);
    if (report?.kind !== "qc" || report.runId !== q.runId || report.verdict !== q.verdict ||
        (review.launch.contract && (!report.counterexample || report.checks?.length !== review.launch.contract.count))) return;
    if (q.verdict === "inconclusive" && ledger.qualityReceipt(review.b, "inconclusive-pause") !== String(r.generation - 1)) return;
    return stop;
  } catch {
    // A missing or unreadable completion stays in the existing review path.
    return;
  }
}
