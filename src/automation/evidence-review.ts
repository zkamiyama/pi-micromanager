import { mayReviewGap } from "../core/clarification.js";
import { contestFor, sidelined } from "../core/future-plan.js";
import type { WorkflowStore } from "../core/store.js";
import type { TaskState, WorkflowInstance } from "../core/workflow.js";
import type { AgentBinding } from "../runtime/registry.js";
import type { CounselRequest } from "./counsel.js";
import type { AutopilotLedger, AutopilotRecord } from "./ledger.js";
import { publicText } from "./public-evidence.js";
import { digest } from "./quality.js";
import { verifiedReviews } from "./recovery-outcomes.js";

export const reviewStage = "inconclusive-review-v1";

/** One supervised investigation per task. Don't reclassify a prior pause,
 * spend a cascade permit or let prose stand in for the matching host checks. */
export function evidenceReview(r: AutopilotRecord, g: WorkflowInstance, t: TaskState,
  known: readonly AgentBinding[], ledger: AutopilotLedger, store: WorkflowStore,
  assertProvedCompleted: (b: AgentBinding) => void): CounselRequest | undefined {
  const qc = t.lastQc, id = t.spec.id, attempt = t.attempts - Number(t.status === "running");
  if (qc?.verdict !== "inconclusive" || qc.attempt !== attempt || t.spec.kind !== "implementation" ||
      t.spec.systemPurpose || g.definition.id !== r.workflowId) return;
  const pair = verifiedReviews(r, known, ledger, store, { assertProvedCompleted })(id, qc, "inconclusive");
  if (!pair?.contract || !pair.report.checks) return;
  const report = pair.report, failed = pair.report.checks.filter(c => c.verdict === "inconclusive");
  const first = !known.some(b => b.taskId === id && b.seat === "qc" && b.runId !== qc.runId &&
    (ledger.qualityReceipt(b, reviewStage) || ledger.qualityReceipt(b, "inconclusive-pause")));
  const available = attempt < Math.min(r.config.maxAttempts, t.cascade?.limit ?? Infinity, t.cascade?.ceiling ?? Infinity) &&
    t.qcRounds < (t.qcBudget ?? g.definition.maxQcRounds);
  const blocked = !!contestFor(g, id) || sidelined(g,id) || !!t.automaticDiagnosisId ||
    g.amendments.some(a => a.targetTaskId === id && a.status !== "cancelled" && a.status !== "completed");
  if (!mayReviewGap(!!(r.enabled && !r.settling && r.config.quality && r.config.recovery && r.config.runtime === "durable"),
    t.status === "ready" || t.status === "running", first, available, blocked,
    !ledger.qualityReceipt(pair.binding, "inconclusive-pause") && failed.length > 0 &&
      pair.report.checks.every(c => c.verdict !== "fail"))) return;
  const proof = digest(JSON.stringify([qc, pair.binding.evidenceRef, pair.contract.version, report]));
  return { role:"supervisor", taskId:id, failures:[], gap:{ runId:qc.runId, attempt, headSha:qc.headSha, proof,
    summary:publicText(report.summary, 750), evidence:failed.map(c => `#${c.id} ${publicText(c.evidence, 300)}`).join(" | ").slice(0, 900) } };
}
