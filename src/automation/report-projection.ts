import {impact} from "../core/clarification.js";
import { sidelined } from "../core/future-plan.js";
import { heldReviewMatches, type QCRecord } from "../core/workflow.js";
import type { ApprovalRequest } from "./permissions.js";
import { publicChecks, publicText } from "./public-evidence.js";
import type { Supervision } from "./supervision.js";

export type ReportSnapshot = Awaited<ReturnType<Supervision["reportSnapshot"]>>;
type Comparison = Extract<
  ReportSnapshot,
  { comparisons: unknown }
>["comparisons"][number];

interface Details {
  inputId?:string;
  blockedCount?:number;
  approval?: Pick<
    ApprovalRequest,
    "id" | "action" | "runId" | "target" | "headSha"
  >;
  requirements?: string;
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
    include(
      "permission",
      a.taskId,
      commit
        ? "May this worker edit and commit its next attempt?"
        : auto.config.convergenceMode==="parallel"
          ? "May I integrate this reviewed commit into "+target[0]+" by fast-forward or a clean merge of approved dependencies?"
          : "May I fast-forward " + target[0] + " to this reviewed commit?",
      (commit
        ? "Check the scope and criteria before allowing a paid attempt."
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
        },
        requirements: publicText(t?.spec.description, 1500),
        criteria: t?.spec.acceptanceCriteria?.map((x) => publicText(x, 350)),
      },
    );
  }
  if("inputs" in state)for(const q of state.inputs??[]){
    const blockedCount=impact(g.tasks,q.taskId);
    include("clarification",q.taskId,q.question,
      "Impact: "+q.impact+" · Alternative: "+q.alternative+" · Inspected: "+q.evidence,
      [option("clarify","Answer this step")],
      {inputId:q.id,runId:q.runId,blockedCount,status:q.category+" · Criterion "+q.criterion+" · "+blockedCount+" downstream",
       criteria:[publicText(g.tasks[q.taskId]?.spec.acceptanceCriteria?.[q.criterion-1]??"",350)],
       ...(q.review?{report:{role:"Supervisor",summary:q.review}}:{})});
  }
  if (posts.length) return posts.sort((a,b)=>(b.blockedCount??0)-(a.blockedCount??0));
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
  if ("unverified" in state && state.unverified) {
    include(
      "review",
      undefined,
      "I cannot verify completion.",
      "Check the missing or unsealed evidence before proceeding.",
    );
    return posts;
  }
  for (const c of "comparisons" in state ? state.comparisons : []) {
    const candidates = c.candidates.map(candidate);
    const eligible = candidates.filter((x) => !x.blocked && x.verified);
    include(
      "compare",
      c.target,
      "Which implementation should continue?",
      eligible.length
        ? "Compare the verified results against your original goal. Only the selected commit can reach the next step."
        : "No candidate is eligible. Check each finding before continuing.",
      eligible.map((x) => option("select/" + x.id, "Choose " + x.id)),
      { candidates },
    );
  }
  if (posts.length) return posts;
  const live = Object.values(g.tasks).filter((t) => !sidelined(g, t.spec.id));
  for (const t of live) {
    if (t.status !== "held" && t.status !== "needs_human") continue;
    const id = t.spec.id;
    const a = g.amendments.find(
      (a) =>
        a.targetTaskId === id &&
        a.status === "activated" &&
        a.synthesisTaskId &&
        g.tasks[a.synthesisTaskId]?.status === "done",
    );
    const report = state.diagnoses?.find((d) => d.amendment === a?.id);
    const options = [];
    const rounds = t.qcBudget ?? g.definition.maxQcRounds;
    if(t.cascade && t.status==="needs_human" && t.attempts>=t.cascade.limit){
      const available=state.canExtend&&!auto.enabled;
      if(available&&t.attempts<Math.min(t.cascade.ceiling,auto.config.maxAttempts)&&t.qcRounds<rounds){
        options.push(option("continue","Allow one retry with existing sessions"),
          option("reset-qc","Allow one retry with a fresh QC session"),
          option("reset-all","Allow one retry with fresh writer and QC sessions"));
      }
      if(available&&!t.cascade.rethink)options.push(option("rethink","Keep paused and reconsider the approach"));
      const history="recoveryHistory" in auto?auto.recoveryHistory:[];
      const last=history.find(e=>e.role==="architect"&&e.taskId===id&&["advise","pause"].includes(e.event));
      include("intervention",id,"Cascade exhausted after "+t.attempts+" attempts. Goal unverified.",
        "Review the evidence and decide whether to change the approach. A retry keeps cumulative budgets and requires a separate Start.",
        options,{...(last?{report:{role:"Latest cascade advice",summary:publicText(last.summary,750),runId:last.runId}}:{}),
        requirements:publicText(t.spec.description??""),criteria:t.spec.acceptanceCriteria?.map(x=>publicText(x))??[],
        status:t.cascade.rethink?"Paused for replanning":"Owner decision required",rounds});
      continue;
    }
    if (report && a && t.lastQc?.verdict === "pass" && heldReviewMatches(g, t, a))
      options.push(option("accept_pass", "Accept verified pass"));
    if (report && t.qcRounds < rounds && t.attempts < auto.config.maxAttempts)
      options.push(option("rework", "Request rework"));
    if (
      state.canExtend &&
      !auto.enabled &&
      t.qcRounds >= rounds &&
      rounds < 100 &&
      t.attempts < auto.config.maxAttempts
    )
      options.push(option("extend", "Allow one more QC round"));
    if (!a && !auto.enabled && t.status === "held") options.push(resume);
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
      "Review the findings first. Resuming scheduling alone cannot release a held step.",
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
    const interrupted = auto.status.startsWith(
      "Paused after interrupted recovery review",
    );
    // The Supervisor's free-form advice follows the first sentence. Only the
    // host prefix identifies a task or carries a scheduling restriction.
    const reviewed =
      /^Paused (?:after|for) supervisor review of ([a-z][a-z0-9-]*)(?:\.|$)/.exec(
        auto.status,
      )?.[1];
    const target =
      reviewed ??
      /^(?:Review (?:supervisor|architect) advice before resuming|Paused safely\. Supervisor unavailable or at capacity for) ([a-z][a-z0-9-]*)$/.exec(
        auto.status,
      )?.[1];
    const history = "recoveryHistory" in auto ? auto.recoveryHistory : [];
    const last = history.find(
      (e) =>
        (["pause", "failed"].includes(e.event) ||
          (interrupted && ["review", "wait"].includes(e.event))) &&
        (interrupted || e.taskId === target) &&
        g.tasks[e.taskId] &&
        !sidelined(g, e.taskId) &&
        !["passed", "done", "integrated"].includes(g.tasks[e.taskId]!.status),
    );
    if(/^Paused safely: (?:Error: )?Pi Durable provider (?:authentication failed|is not authenticated)/.test(auto.status)){
      include("recovery",undefined,"Pi authentication is unavailable.",
        "Restore the provider login in model settings, then resume. Never paste credentials into Home.",[resume]);
      return posts;
    }
    const human = auto.status.startsWith("Paused by operator");
    const step =
      last?.taskId ??
      live.find((t) => t.lastQc?.verdict === "inconclusive")?.spec.id;
    const blocked =
      !reviewed &&
      /^(Implementation permission denied|Automatic dependent Git integration denied)|exceeded .* attempts|manual reconciliation/i.test(
        auto.status,
      );
    include(
      human ? "paused" : "recovery",
      step,
      human
        ? "Scheduling is paused. Resume this assignment?"
        : "The workflow needs your attention.",
      blocked
        ? "Address the reported issue before continuing."
        : "Check the cause before resuming. Eligible steps can incur charges.",
      blocked ? [] : [resume],
      {
        status: publicText(auto.status, 500),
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
