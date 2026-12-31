import { cascadeStop, stopRecord } from "./stop-record.js";
import { recoveryBudget } from "../core/cascade.js";
import {impact} from "../core/clarification.js";
import { contestFor, sidelined } from "../core/future-plan.js";
import { canCloseFailedDiagnosis, diagnosisDecisionReady, implementationLimit } from "../core/diagnosis.js";
import type { QCRecord } from "../core/workflow.js";
import type { AutopilotRecord } from "./ledger.js";
import type { ApprovalRequest } from "./permissions.js";
import { publicChecks, publicText } from "./public-evidence.js";
import type { Supervision } from "./supervision.js";

export type InterruptedCheck = {
  taskId:string; runId:string; sha:string; ticket:string; generation:number; job:string; proof:string;
};
export type ReportSnapshot = Awaited<ReturnType<Supervision["reportSnapshot"]>> & { interruption?:InterruptedCheck; resourceAvailable?:true };
type Comparison = Extract<
  ReportSnapshot,
  { comparisons: unknown }
>["comparisons"][number];

interface Details {
  interruption?:InterruptedCheck;
  reviewId?:string | undefined;
  inputId?:string;
  blockedCount?:number;
  approval?: Pick<
    ApprovalRequest,
    "id" | "action" | "runId" | "target" | "headSha" | "rework"
  >;
  requirements?: string;
  approach?: string;
  criteria?: string[] | undefined;
  results?: {
    taskId: string;
    runId: string;
    headSha: string;
    summary: string;
  }[];
  candidates?: ReturnType<typeof candidate>[];
  amendment?: string | undefined;
  report?:
    | {
        role: string;
        event?: string;
        summary: string;
        runId?: string | undefined;
      }
    | undefined;
  rounds?: number;
  runId?: string | undefined;
  verdict?: QCRecord["verdict"] | undefined;
  headSha?: string | undefined;
  status?: string;
}
interface Question extends Details {
  kind:
    | "clarification"
    | "permission"
    | "complete"
    | "review"
    | "compare"
    | "exhausted"
    | "intervention"
    | "paused"
    | "recovery";
  taskId: string | undefined;
  title: string | undefined;
  question: string;
  advice: string;
  options: ReturnType<typeof option>[];
}

export type ReportPost = ReturnType<typeof questions>[number];

function candidate(x: Comparison["candidates"][number]) {
  return {
    id: x.id,
    approach: publicText(x.approach, 500),
    status: x.status,
    attempts: x.attempts,
    verified: x.verified,
    blocked: x.blocked,
    usage: x.usage,
    runId: x.qc?.runId,
    headSha: x.qc?.headSha,
    summary: publicText(x.summary ?? ""),
    checks: publicChecks(x.checks).slice(0, 3),
  };
}

const option = (id: string, label: string) => ({ id, label });
const resume = option("resume", "Resume scheduling");
const quantity = (n: number, unit: string) => n + " " + unit + (n === 1 ? "" : "s");

export function declinedStep(
  auto: AutopilotRecord | undefined,
  approvals: readonly ApprovalRequest[],
) {
  if (!auto || auto.enabled) return;
  return approvals.find((a) => a.rejectedAtCurrentRevision &&
    a.target === (a.taskId === "mm-final-integration"
      ? auto.config.finalization?.workspaceId
      : auto.config.workspaces[a.taskId]))?.taskId;
}

// Both Home and the graph require a complete status and a settled, resumable stop.
export function schedulingState(auto: Pick<AutopilotRecord, "enabled" | "settling" | "status">) {
  if (typeof auto.status !== "string") return { reviewed: undefined, canResume: false };
  const { reviewed, reason } = stopRecord(auto.status);
  return { reviewed, canResume: !auto.enabled && !auto.settling && !reason };
}

// Project decisions come from authoritative host state. Neither a model nor a
// client supplies an approval ID, Git SHA, revision, or executable action.
export function questions(state: ReportSnapshot): Question[] {
  if (!("auto" in state) || !state.auto) return [];
  const { workflow: g, auto, approvals } = state;
  const posts: Question[] = [];
  const include = (
    kind: Question["kind"],
    taskId: string | undefined,
    question: string,
    advice: string,
    options: Question["options"] = [],
    extra: Details = {},
  ) => {
    const t = taskId === undefined ? undefined : g.tasks[taskId];
    posts.push({
      kind,
      taskId,
      title: t ? publicText(t.spec.title) : undefined,
      question,
      advice,
      options,
      ...extra,
    });
  };
  for (const a of approvals) {
    if (
      a.state !== "pending" ||
      !["git.commit", "git.integrate"].includes(a.action)
    )
      continue;
    const commit = a.action === "git.commit";
    const t = g.tasks[a.taskId];
    const target: string[] = commit ? [] : JSON.parse(a.target);
    const approach = contestFor(g, a.taskId)?.candidates.find((c) => c.id === a.taskId)?.approach;
    include(
      "permission",
      a.taskId,
      commit
        ? "May this worker edit and commit its next attempt?"
        : auto.config.convergenceMode==="parallel"
          ? "May I integrate this reviewed commit into "+target[0]+" by fast-forward or a clean merge of approved dependencies?"
          : "May I fast-forward " + target[0] + " to this reviewed commit?",
      (commit
        ? "Review the scope and criteria before allowing edits and a commit."
        : "Check the reviewed commit and the destination baseline before integrating.") +
        (auto.enabled
          ? " Approval allows scheduling to continue."
          : " Scheduling remains paused."),
      [
        option("approved", commit ? "Allow attempt" : "Allow integration"),
        option("rejected", "Decline"),
      ],
      {
        approval: {
          id: a.id,
          action: a.action,
          runId: a.runId,
          target: a.target,
          headSha: a.headSha,
          ...(commit && a.rework && { rework: { attempt: a.rework.attempt, reason: a.rework.reason } }),
        },
        // Match the task admission limits. Never shorten the end of the
        // requirements (typically constraints and exclusions) before consent.
        ...(approach ? { approach: publicText(approach, 500) } : {}),
        requirements: publicText(t?.spec.description, 4000),
        criteria: t?.spec.acceptanceCriteria?.map((x) => publicText(x, 500)),
      },
    );
  }
  const pendingApproval = posts.length > 0;
  if("inputs" in state)for(const q of state.inputs??[]){
    const blockedCount=impact(g.tasks,q.taskId,g.contests);
    include("clarification",q.taskId,q.question,
      "Impact: "+q.impact+" · Alternative: "+q.alternative+" · Inspected: "+q.evidence,
      [option("clarify","Answer this step")],
      {inputId:q.id,runId:q.runId,blockedCount,status:q.category+" · Criterion "+q.criterion+" · "+blockedCount+" downstream",
       criteria:[publicText(g.tasks[q.taskId]?.spec.acceptanceCriteria?.[q.criterion-1]??"",350)],
       ...(q.review?{report:{role:"Supervisor",summary:q.review}}:{})});
  }
  // A read-only preview is never a durable decision or a scheduling grant.
  // A separate start has to repeat the inspection under the host interlock.
  const check = state.interruption;
  if (check && !auto.enabled && !auto.settling && !pendingApproval) {
    if(state.resourceAvailable && schedulingState(auto).canResume && !posts.length){
      include("paused",check.taskId,"The resource probe found the interrupted check's resources available. Resume scheduling?",
        "The host will recheck under exclusive ownership. Only if safe, it can retire "+check.runId+
        " as unsuccessful. No exit code, pass, replay or extra attempt is inferred. Other eligible steps can start.",
        [resume],{runId:check.runId,interruption:check});
      return posts;
    }
    include("recovery", check.taskId,
      "Did you independently verify that "+check.runId+" and all its children stopped and the resource is safe?",
      "Interrupted exclusive check "+check.ticket.slice(0,16)+" at commit "+check.sha.slice(0,12)+
        ", generation "+check.generation+". Check every affected system and device. If unsure, leave paused. "+
        "This records shutdown only. A separate start archives the lock and counts the attempt as unsuccessful. "+
        "No pass, replay, retry permit or budget increase.",
      [option("retire-check","I verified shutdown and resource safety. Retire this interrupted check.")],
      {runId:check.runId,headSha:check.sha,interruption:check});
    return posts;
  }
  const queued = state.queuedInputs?.[0];
  if (posts.length) {
    posts.sort((a,b)=>(b.blockedCount??0)-(a.blockedCount??0));
    // An unanswered question in a different session need not delay a reply.
    if (pendingApproval || auto.enabled || !queued) return posts;
  }
  if ("results" in state) {
    include(
      "complete",
      undefined,
      "All selected steps passed verification and independent QC.",
      "These are local results. Review the commits before publishing.",
      [],
      {
        results: state.results.map(({ taskId, runId, headSha, summary }) => ({
          taskId,
          runId,
          headSha,
          summary: publicText(summary),
        })),
      },
    );
    return posts;
  }
  const declined = declinedStep(auto, approvals);
  if (declined) {
    include(
      "recovery",
      declined,
      "Attempt declined. Scheduling is paused for this DAG.",
      "Review the plan before resuming. To keep independent steps, remove the declined step if editable or propose a revised plan.",
      [],
      { status: publicText(auto.status, 500) },
    );
    return posts;
  }
  if ("unverified" in state && state.unverified) {
    include(
      "review",
      undefined,
      "I cannot verify completion.",
      "Check the missing or unsealed evidence before proceeding.",
    );
    return posts;
  }
  // Older versions also paused valid inconclusive histories. Let the owner
  // resume those once so the host can check the original receipts again.
  if (!auto.enabled && /^Paused safely: (?:Error: )?(?:Incomplete cascade failure evidence for |Missing prior tier receipt|Unresolved (?:recovery|cascade) receipt)/.test(auto.status)) {
    include("review", undefined, "Recovery evidence is incomplete.",
      "Inspect the attempt history and restore the missing records before starting again. If the records cannot be recovered, keep this assignment paused and make a new plan.",
      [], { status: publicText(auto.status, 500) });
    return posts;
  }
  // A sealed non-pass after the final rebuild is a result, not an unanswered
  // request. Preserve the optional owner-only replanning marker in Studio.
  if ("exhaustion" in state && state.exhaustion && state.canExtend && !auto.enabled && !auto.settling &&
      !queued && !posts.length && !approvals.some(a => a.state === "pending")) {
    const { taskId, review } = state.exhaustion;
    const t = g.tasks[taskId]!;
    include("exhausted", taskId, "Attempt and QC limits reached after the rebuild. Goal not verified.",
      "No retries remain. Dependent steps stay blocked. Review the last QC and use a new plan for further work.",
      t.cascade?.rethink ? [] : [option("rethink", "Keep paused and reconsider the approach")],
      { runId: review.runId, headSha: review.headSha, verdict: review.verdict,
        status: `Exhausted: ${t.attempts} attempts, ${t.qcRounds} QC rounds, ${review.verdict}` });
    return posts;
  }
  const budget = (id: string) => {
    const t = g.tasks[id]!;
    const ceiling = implementationLimit(t, auto.config.maxAttempts);
    return recoveryBudget(t.attempts, ceiling, contestFor(g, id)?.attemptLimit ?? ceiling,
      t.qcRounds, t.qcBudget ?? g.definition.maxQcRounds);
  };
  // Only the candidates in a selectable comparison defer to that choice.
  // Unrelated steps retain their own recovery controls.
  const selecting = new Set<string>();
  for (const c of "comparisons" in state ? state.comparisons : []) {
    const candidates = c.candidates.map(candidate);
    const eligible = candidates.filter((x) => !x.blocked && x.verified);
    if (eligible.length) for (const x of candidates) selecting.add(x.id);
    include(
      "compare",
      c.target,
      eligible.length ? "Which implementation should continue?" : "No alternative can be selected yet.",
      eligible.length
        ? "Compare the verified results against your original goal. Only the selected commit can reach the next step."
        : "Check each finding before retrying. If no retry is available, keep this comparison paused and plan a different approach.",
      eligible.map((x) => option("select/" + x.id, "Choose " + x.id)),
      {
        candidates,
        ...(!eligible.length ? {
          status: candidates.map(x => g.tasks[x.id]
            ? x.id + " · " + quantity(budget(x.id).remaining, "attempt") + " left"
            : x.id + " · unavailable").join(" · "),
        } : {}),
      },
    );
  }
  const live = Object.values(g.tasks).filter((t) => !sidelined(g, t.spec.id));
  // A retry permit belongs to one step, even outside comparisons. A stopped
  // sibling still needs its own permit and cannot hide the Start decision.
  const stopped = live.some(t => t.status === "needs_human" || t.status === "held");
  // Once the last owner decision is recorded there may be no sibling post
  // left. Match the exact host stop, never a different or appended fault.
  const retry = live.find(t => t.status === "ready" && t.cascade?.permit === t.attempts + 1 &&
    (stopped || posts.length || contestFor(g, t.spec.id) ||
      (t.attempts >= t.cascade.limit && !t.cascade.rethink && auto.status === cascadeStop(t.spec.id))) &&
    budget(t.spec.id).canRetry);
  const { reviewed, canResume } = schedulingState(auto);
  if (queued && !auto.enabled) {
    const count = state.queuedInputs.length;
    const summary = count === 1 ? "A reply is queued." : count + " replies are queued.";
    include("paused", queued.taskId, summary + (canResume ? " Resume scheduling?" : " Scheduling is paused."),
      canResume
        ? "Existing sessions can continue when capacity allows. All eligible steps can start."
        : "Check the scheduling status before continuing. Replies stay queued.",
      canResume ? [resume] : [], {runId:queued.runId, inputId:queued.inputId, status:publicText(auto.status,500)});
    if (state.inputs?.length) return posts;
  } else if (retry && canResume && state.canExtend) {
    include("paused", retry.spec.id, "A retry is authorized. Resume scheduling?",
      "All eligible steps can start. Other stopped steps stay paused.", [resume]);
  }
  for (const t of live) {
    if (selecting.has(t.spec.id)) continue;
    if (t.status !== "held" && t.status !== "needs_human") continue;
    const id = t.spec.id;
    const a = g.amendments.find(
      (a) =>
        a.targetTaskId === id &&
        a.status === "activated" &&
        a.synthesisTaskId &&
        g.tasks[a.synthesisTaskId]?.status === "done",
    );
    const report = a && diagnosisDecisionReady(g, t, a)
      ? state.diagnoses?.find((d) => d.amendment === a.id)
      : undefined;
    const options = [];
    const rounds = t.qcBudget ?? g.definition.maxQcRounds;
    if(t.cascade && t.status==="needs_human" && t.attempts>=t.cascade.limit){
      if(g.rebuild?.taskId===id&&g.rebuild.phase==="pending"){
        include("intervention",id,"Supervisor proposed a change of approach.",
          "In Task Graph, open "+id+" to review the strategy, investigations and writer profile. Approve or decline before resuming.",
          [],{status:"Rebuild decision required",rounds});
        continue;
      }
      const available=state.canExtend&&!auto.enabled;
      const {remaining,canRetry}=budget(id);
      if(available&&canRetry){
        options.push(option("continue","Allow one retry with existing sessions"),
          option("reset-qc","Allow one retry with a fresh QC session"),
          option("reset-all","Allow one retry with fresh writer and QC sessions"));
      }
      if(available&&!t.cascade.rethink)options.push(option("rethink","Keep paused and reconsider the approach"));
      const history="recoveryHistory" in auto?auto.recoveryHistory:[];
      const last=history.find(e=>e.role==="architect"&&e.taskId===id&&["advise","pause"].includes(e.event));
      include("intervention",id,"Cascade exhausted after "+t.attempts+" attempts. Goal unverified.",
        quantity(remaining,"attempt")+" and "+quantity(Math.max(0,rounds-t.qcRounds),"QC round")+" left. "+
        (!available ? (queued ? "Wait for queued replies and active runs to finish before choosing." :
          "Pause scheduling and wait for all runs to settle before choosing.") : canRetry ?
          "A retry requires a separate Start. Leave paused to defer a decision." :
          "No retry is available. Keep paused and plan a different approach."),
        options,{...(last&&"reviewId" in last?{reviewId:last.reviewId}:{}),...(last?{report:{role:"Latest cascade advice",summary:publicText(last.summary,750),runId:last.runId}}:{}),
        requirements:publicText(t.spec.description??""),criteria:t.spec.acceptanceCriteria?.map(x=>publicText(x))??[],
        status:t.cascade.rethink?"Paused for replanning":"Owner decision required",rounds});
      continue;
    }
    if (t.status === "needs_human" && budget(id).remaining === 0 && !contestFor(g, id)) {
      include("intervention", id, "This step has no implementation attempts left.",
        "No retry is available. Keep paused and plan a different approach.", [],
        { rounds, runId: t.lastQc?.runId, verdict: t.lastQc?.verdict, headSha: t.lastQc?.headSha });
      continue;
    }
    if (report && t.lastQc?.verdict === "pass")
      options.push(option("accept_pass", "Accept verified pass"));
    const closeFailed = report && a && canCloseFailedDiagnosis(g, t, a, auto.config.maxAttempts);
    if (closeFailed) options.push(option("close_failed", "Close this diagnosis without retrying"));
    if (report && budget(id).canRetry)
      options.push(option("rework", "Request rework"));
    if (
      state.canExtend &&
      !auto.enabled &&
      (!a || report) &&
      t.qcRounds >= rounds &&
      rounds < 100 &&
      budget(id).remaining > 0
    )
      options.push(option("extend", "Allow one more QC round"));
    if (!a && canResume && t.status === "held" && !posts.some(p => p.options.includes(resume)))
      options.push(resume);
    include(
      "intervention",
      id,
      a && !report
        ? "I cannot verify the diagnosis. Review the evidence before releasing this step."
        : a
          ? "How should the completed diagnosis be resolved?"
          : t.status === "held"
            ? "This step is on hold."
            : "The QC budget is exhausted.",
      closeFailed
        ? contestFor(g, id)
          ? "This alternative has no attempts left. Closing its diagnosis preserves the result. You must still choose a verified alternative separately."
          : "This step has no attempts left. Closing the investigation keeps this step and its dependents paused. You can revise future work."
        : "Review the findings first. Resuming scheduling alone cannot release a held step.",
      options,
      {
        amendment: a?.id,
        report: report
          ? {
              role: "Synthesis",
              summary: publicText(report.summary, 750),
              runId: report.runId,
            }
          : undefined,
        rounds,
        runId: t.lastQc?.runId,
        verdict: t.lastQc?.verdict,
        headSha: t.lastQc?.headSha,
      },
    );
  }
  if (posts.length) return posts;
  if (!auto.enabled) {
    if (auto.settling) {
      include("paused", undefined, "Scheduling is paused while active runs finish.",
        "No new steps will start. Check the results before resuming.", [],
        { status: publicText(auto.status, 500) });
      return posts;
    }
    const interrupted = auto.status.startsWith(
      "Paused after interrupted recovery review",
    );
    // A settlement-only generation can append another run's diagnostic.
    // Only the host prefix identifies the original consultation.
    const review = /^Review (supervisor|architect) advice before resuming ([a-z][a-z0-9-]*)( |$)/.exec(auto.status);
    const target = reviewed ?? review?.[2] ??
      /^Paused safely\. Supervisor unavailable or at capacity for ([a-z][a-z0-9-]*)$/.exec(auto.status)?.[1];
    const history = "recoveryHistory" in auto ? auto.recoveryHistory : [];
    const last = history.find(
      (e) =>
        (["pause", "failed"].includes(e.event) ||
          (interrupted && ["review", "wait"].includes(e.event))) &&
        (interrupted || e.taskId === target) && (!review || e.role === review[1]) &&
        g.tasks[e.taskId] &&
        !sidelined(g, e.taskId) &&
        !["passed", "done", "integrated"].includes(g.tasks[e.taskId]!.status),
    );
    if(/^Paused safely: (?:Error: )?Pi Durable provider (?:authentication failed|is not authenticated)/.test(auto.status)){
      include("recovery",undefined,"Pi authentication is unavailable.",
        "Restore the provider login in model settings, then resume. Never paste sign-in details into Home.",[resume]);
      return posts;
    }
    if(!canResume && /^Paused on restart: Error: Run [a-z0-9-]+ requires manual reconciliation \(uncertain\)$/.test(auto.status)){
      include("recovery",undefined,"A worker stopped before its result could be verified.",
        "Do not resend an answer. Check the saved run and tool outcomes before continuing.",[],{status:publicText(auto.status,500)});
      return posts;
    }
    const human = auto.status.startsWith("Paused by operator");
    const gap = /^Inconclusive QC for ([a-z][a-z0-9-]*); review missing evidence/.exec(auto.status)?.[1];
    const advisor = last?.role === "supervisor" || last?.role === "architect" ? last.role : undefined;
    const reason = !human && advisor ? publicText(last?.summary, 360) : undefined;
    const settlement = review?.[3]
      ? "Check the additional settlement issue before resuming. Never replay an uncertain job. " : "";
    const step =
      last?.taskId ?? gap ??
      live.find((t) => t.lastQc?.verdict === "inconclusive")?.spec.id;
    include(
      human ? "paused" : "recovery",
      step,
      human
        ? "Scheduling is paused. Resume this assignment?"
        : gap ? "Independent QC could not verify " + gap + "." : reason && reason!=="[withheld]" ? "Review the " + advisor + "'s finding for " + step + "." : "The workflow needs your attention.",
      !canResume
        ? "Address the reported issue before continuing."
        : gap ? "Inspect the missing evidence for this attempt. Resuming does not change the verdict or authorize replay." :
          settlement + (reason && reason!=="[withheld]" ? reason : "Check the cause before resuming. Eligible steps can start."),
      canResume ? [resume] : [],
      {
        status: publicText(auto.status, 500),
        ...(last&&!human&&"reviewId" in last?{reviewId:last.reviewId}:{}),
        report:
          last && !human
            ? {
                role: last.role,
                event: last.event,
                summary: publicText(last.summary, 500),
                runId: last.runId,
              }
            : undefined,
      },
    );
    return posts;
  }
  return [];
}
