import { hasCurrentPass } from "../core/future-plan.js";
/** Read-only observations for one workflow. A later pass does not establish
 * that recovery caused it, or that a queued reminder was ever delivered. */
import { internalRunId } from "../core/identifiers.js";
import type { WorkflowStore } from "../core/store.js";
import type { WorkflowInstance, QCRecord } from "../core/workflow.js";
import type { AgentBinding } from "../runtime/registry.js";
import type { AutopilotLedger, AutopilotRecord } from "./ledger.js";
import { digest } from "./quality.js";

interface Observation {
  at: number;
  taskId: string;
  runId?: string;
  role: "host" | "architect" | "supervisor";
  event: string;
  summary: string;
}

interface Pass {
  at: number;
  runId: string;
  headSha: string;
  attempt: number;
  criteriaRevision: number;
}

function intervention(row: Observation): boolean {
  return row.event === "nudge" || row.event === "review" ||
    row.event === "advise" || row.event === "recheck";
}

/** Collect host evidence independently of public activity and UI history
 * limits. Evidence creation precedes the QC action, so a time tie or lost
 * receipt cannot prove an intervention preceded the verdict. */
export function recoveryProofs(
  record: AutopilotRecord, workflow: WorkflowInstance, known: readonly AgentBinding[],
  ledger: AutopilotLedger, store: WorkflowStore, history: readonly Observation[],
  durable: { assertProvedCompleted(binding: AgentBinding): void },
): ReadonlyMap<string, Pass> {
  return verifiedPasses(record,workflow,known,ledger,store,
    new Set(history.filter(intervention).map(row => row.taskId)),durable);
}

export function verifiedPasses(
  record: AutopilotRecord, workflow: WorkflowInstance, known: readonly AgentBinding[],
  ledger: AutopilotLedger, store: WorkflowStore, affected: ReadonlySet<string>,
  durable: { assertProvedCompleted(binding: AgentBinding): void },
): ReadonlyMap<string, Pass> {
  const proofs = new Map<string, Pass>();
  const w = record.workflowId;
  if (w !== workflow.definition.id) return proofs;
  if (affected.size === 0) return proofs;
  const lookup = verifiedReviews(record, known, ledger, store, durable);
  for (const task of Object.values(workflow.tasks)) {
    const { id } = task.spec, qc = task.lastQc;
    if (task.spec.kind !== "implementation" || !affected.has(id) ||
        !["passed","integrated"].includes(task.status) || qc?.verdict !== "pass" ||
        !hasCurrentPass(workflow,task) ||
        !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(qc.headSha)) continue;
    try {
      const proof = lookup(id, qc, "pass");
      if (proof) proofs.set(id,{...qc,at:proof.at});
    } catch {
      // Corrupt or incomplete evidence for one Task must not hide the others.
    }
  }
  return proofs;
}

/** Pair a structured review with its own writer, launch and host checks.
 * The caller still selects the expected verdict and checks current DAG state. */
export function verifiedReviews(record: AutopilotRecord, known: readonly AgentBinding[],
  ledger: AutopilotLedger, store: WorkflowStore, durable: { assertProvedCompleted(binding: AgentBinding): void }) {
  const { projectId: p, orchestraWorkspaceId: o, workflowId: w } = record;
  const runs = new Map(known.filter(b =>
    b.projectId === p && b.orchestraWorkspaceId === o && b.workflowId === w
  ).map(b => [b.runId, b]));

  function receipt(id: string, taskId: string, attempt: number, kind: "implementation" | "qc") {
    const b = runs.get(id);
    if (!b || b.taskId !== taskId || !b.requestId.startsWith("auto:") ||
        b.seat !== (kind === "qc" ? "qc" : "implementer") || b.phase !== "sealed" ||
        b.abortRequested || b.sessionId !== "durable:" + digest(JSON.stringify([p,o,w,id]))) return;
    durable.assertProvedCompleted(b);
    const launch = ledger.findLaunch(b);
    const evidence = ledger.evidence(b);
    const prepared = ledger.preparedTransition(b);
    if (launch?.kind !== kind || launch.projectId !== p || launch.orchestraWorkspaceId !== o ||
        launch.workflowId !== w || launch.taskId !== taskId || launch.runId !== id ||
        launch.workspaceId !== b.workspaceId || launch.seat !== b.seat ||
        evidence?.kind !== kind || evidence.sessionId !== b.sessionId ||
        !evidence.ref || evidence.ref !== b.evidenceRef || prepared?.kind !== kind ||
        prepared.details !== evidence.text || !store.wasApplied(p,o,w,"auto:complete:" + id)) return;
    if (launch.contract) {
      const verification = ledger.qualityReceipt(b,"verification");
      if (launch.contract.attempt !== attempt || !verification ||
          JSON.parse(verification)?.passed !== true) return;
    }
    return { launch, action: prepared.action, at: Date.parse(evidence.createdAt) };
  }

  return (id: string, qc: QCRecord, verdict: "pass" | "inconclusive") => {
    if (qc.verdict !== verdict) return;
    const writer = receipt(internalRunId("impl",id,qc.attempt),id,qc.attempt,"implementation");
    const review = receipt(qc.runId,id,qc.attempt,"qc");
    if (!writer || !review || !Number.isFinite(writer.at) || !(review.at >= writer.at) ||
        writer.launch.contract?.version !== review.launch.contract?.version ||
        review.launch.headSha !== qc.headSha) return;
    const work = writer.action, result = review.action;
    if (work.type !== "implementation_finished" || work.testsPassed !== true ||
        result.type !== "qc_finalized" || result.verdict !== verdict ||
        result.runId !== qc.runId || result.attempt !== qc.attempt ||
        [work,result].some(a => a.taskId !== id || a.headSha !== qc.headSha ||
          a.criteriaRevision !== qc.criteriaRevision)) return;
    const report = ledger.report(runs.get(qc.runId)!);
    if (report?.kind !== "qc" || report.runId !== qc.runId || report.verdict !== verdict ||
        (review.launch.contract && (!report.counterexample ||
          report.checks?.length !== review.launch.contract.count))) return;
    return { at:review.at, report, binding:runs.get(qc.runId)!, contract:review.launch.contract };
  };
}

/** Count each affected Task once, even across repeated reminders, retries and
 * model escalations. Progress counters overlap. The five outcome counts
 * partition the observed cohort. No percentages are inferred from missing data. */
export function recoveryOutcomes(
  history: readonly Observation[], workflow: WorkflowInstance,
  proofs: ReadonlyMap<string, Pass> = new Map(),
) {
  const events = { progress:0, nudge:0, review:0, advise:0, wait:0, pause:0, failed:0, stale:0, recovered:0, qc_ack:0, recheck:0 };
  const tasks = { intervened:0, qcAcknowledged:0, reportRecovered:0,
    verifiedPassed:0, held:0, needsHuman:0, pending:0, unknown:0 };
  const windows = new Map<string,{ first:number; last:number; ack:number; recovered:number }>();
  for (const row of history) {
    if (!Object.hasOwn(events,row.event)) continue;
    ++events[row.event as keyof typeof events];
    const times = windows.get(row.taskId) ?? {first:Infinity,last:-1,ack:-1,recovered:-1};
    const at = Number.isSafeInteger(row.at) && row.at >= 0 ? row.at : NaN;
    if (intervention(row)) {
      times.first = Math.min(times.first,at);
      times.last = Math.max(times.last,at);
    }
    if (row.event === "qc_ack") times.ack = Math.max(times.ack,at);
    if (row.event === "recovered") times.recovered = Math.max(times.recovered,at);
    windows.set(row.taskId,times);
  }
  for (const [id,times] of windows) {
    if (times.first === Infinity) continue;
    tasks.intervened++;
    const task = workflow.tasks[id];
    if (!Object.hasOwn(workflow.tasks,id) || task?.spec.kind !== "implementation" ||
        !Number.isFinite(times.last)) {
      tasks.unknown++;
      continue;
    }
    if (times.ack > times.first) tasks.qcAcknowledged++;
    if (times.recovered > times.first) tasks.reportRecovered++;
    if (task.status === "held") tasks.held++;
    else if (task.status === "needs_human") tasks.needsHuman++;
    else if (task.status === "passed" || task.status === "integrated") {
      const proof = proofs.get(id), qc = task.lastQc;
      if (proof && proof.at > times.last && qc?.verdict === "pass" &&
          qc.runId === proof.runId && qc.attempt === task.attempts && qc.attempt === proof.attempt &&
          qc.headSha === proof.headSha && qc.criteriaRevision === proof.criteriaRevision)
        tasks.verifiedPassed++;
      else tasks.unknown++;
    } else tasks.pending++;
  }
  return { events,tasks };
}
