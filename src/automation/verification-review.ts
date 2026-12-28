import type { WorkflowStore } from "../core/store.js";
import { internalRunId } from "../core/identifiers.js";
import { contestFor, sidelined } from "../core/future-plan.js";
import type { TaskState, WorkflowInstance } from "../core/workflow.js";
import type { AgentBinding } from "../runtime/registry.js";
import { digest, regressionPath } from "./quality.js";
import { failureHistory, type CounselRequest } from "./counsel.js";
import type { AutopilotLedger, AutopilotRecord } from "./ledger.js";

/** A terminal assertion with an unchanged reproduction is a code failure,
 * not an uncertain execution. One early advisory; thresholds take priority. */
export function verificationReview(
  r: AutopilotRecord,
  g: WorkflowInstance,
  t: TaskState,
  known: readonly AgentBinding[],
  ledger: AutopilotLedger,
  store: WorkflowStore,
  completed: (b: AgentBinding) => void,
): CounselRequest | undefined {
  const id = t.spec.id,
    n = t.attempts - Number(t.status === "running");
  if (
    !r.enabled ||
    r.settling ||
    r.config.runtime !== "durable" ||
    !r.config.quality ||
    !r.config.recovery ||
    r.config.publication ||
    t.spec.kind !== "implementation" ||
    t.spec.systemPurpose ||
    n < 2 ||
    !["ready", "running"].includes(t.status) ||
    n >= Math.min(r.config.maxAttempts, t.cascade?.limit ?? Infinity) ||
    t.qcRounds >= (t.qcBudget ?? g.definition.maxQcRounds) ||
    g.definition.id !== r.workflowId ||
    contestFor(g, id) ||
    sidelined(g, id) ||
    t.automaticDiagnosisId ||
    g.amendments.some((a) => a.targetTaskId === id && a.status !== "cancelled" && a.status !== "completed")
  )
    return;
  const runId = internalRunId("impl", id, n);
  const b = known.find(
    (x) =>
      x.runId === runId &&
      x.taskId === id &&
      x.projectId === r.projectId &&
      x.orchestraWorkspaceId === r.orchestraWorkspaceId &&
      x.workflowId === r.workflowId,
  );
  if (
    !b ||
    b.phase !== "sealed" ||
    !b.requestId.startsWith("auto:") ||
    b.abortRequested ||
    b.seat !== "implementer" ||
    b.sessionId !==
      "durable:" + digest(JSON.stringify([r.projectId, r.orchestraWorkspaceId, r.workflowId, runId]))
  )
    return;
  const receipt = ledger.qualityReceipt(b, "verification");
  if (!receipt?.startsWith("{")) return;
  const result = JSON.parse(receipt);
  const issue = result?.priorFailure;
  if (result?.passed !== false || result.reference || issue?.kind !== "assertion") return;
  const launch = ledger.findLaunch(b),
    c = launch?.contract;
  if (
    !c ||
    c.version !== r.config.quality.version ||
    c.attempt !== n ||
    !c.testFile ||
    launch?.kind !== "implementation" ||
    launch.taskId !== id ||
    launch.runId !== runId ||
    launch.workspaceId !== b.workspaceId ||
    launch.projectId !== b.projectId ||
    launch.orchestraWorkspaceId !== b.orchestraWorkspaceId ||
    launch.workflowId !== b.workflowId
  )
    return;
  const prior = issue.attempt;
  if (!Number.isSafeInteger(prior) || prior < 1 || prior >= n || !/^[0-9a-f]{40,64}$/.test(issue.headSha))
    return;
  const file = regressionPath(c.tdd, r.workflowId, id, prior);
  const previous = { ...b, runId: internalRunId("impl", id, prior) };
  const original = ledger.qualityReceipt(previous, "red") ?? ledger.qualityReceipt(previous, "coverage");
  if (!original || original !== issue.executed || !/^[0-9a-f]{64}$/.test(original)) return;
  if (
    !file ||
    known.some(
      (x) => x.taskId === id && x.runId !== runId && ledger.qualityReceipt(x, "assertion-review-v1"),
    )
  )
    return;
  const last = failureHistory(r, t, known, ledger, store).at(-1);
  if (
    last?.kind !== "implementation" ||
    last.runId !== runId ||
    last.attempt !== n ||
    last.headSha !== issue.headSha ||
    !ledger.preparedTransition(b)?.details.startsWith(`implementation ${last.headSha} quality=${receipt} `)
  )
    return;
  completed(b);
  return {
    role: "supervisor",
    taskId: id,
    failures: [
      {
        ...last,
        summary:
          "Host observed a failing assertion in the frozen regression from attempt " +
          prior +
          " (" +
          file +
          "). " +
          "Diagnose a production fix; never edit the frozen test or replay an external job.",
      },
    ],
  };
}
