import { incidentPage } from "./roam-incidents.mjs";
// An owner's task inspector. Keep native session IDs, prompts, tool payloads,
// raw diagnostics and private Git patches behind the Studio boundary.
import { currentWorkerRun } from "../dist/automation/engine.js";
import { publicChecks, publicText } from "../dist/automation/public-evidence.js";
import { digest } from "../dist/automation/quality.js";
import { declinedStep } from "../dist/automation/report-projection.js";
import { contestFor } from "../dist/core/future-plan.js";
import { internalRunId } from "../dist/core/identifiers.js";
import { applyAction } from "../dist/core/workflow.js";
import { commandOutcome, workflowActivity } from "../packages/renderer/workspace-state.js";
import { commandTarget } from "./command-target.mjs";

const scopeKeys = ["project", "workflowId", "taskId", "revision", "generation"];
const live = ["steer", "followUp", "abort"];
const decisions = ["rework", "accept_pass", "close_failed", "extend"];
const events = new Set(["agent_started", "agent_settled", "tool_started", "tool_finished",
  "model_changed", "message_completed", "error"]);
const id = (s) => typeof s === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(s);
const number = (n) => Number.isSafeInteger(n) && n >= 0;
const shape = (o, keys) => Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));
const visible = (s, n) => typeof s === "string" && !s.includes("[withheld]") && publicText(s, n) === s;
const text = (s, n) => typeof s === "string" && s.length <= n && !!s.trim();

function valid(op, i) {
  if(op==="node.timeline")return shape(i,["project","workflowId","before","run"])&&id(i.project)&&id(i.workflowId)&&[i.before,i.run].every(x=>typeof x==="string"&&x.length<=20);
  if (!id(i.project) || !id(i.workflowId) || !id(i.taskId) || !number(i.revision) || !number(i.generation))
    return false;
  if(op==="node.errors")return shape(i,[...scopeKeys,"before"])&&number(i.before)&&i.before>0;
  if(op==="node.rebuild")return shape(i,[...scopeKeys,"approve"])&&typeof i.approve==="boolean";
  if (op === "node.attempt") return shape(i,[...scopeKeys,"change"]);
  if (op === "node.info") return shape(i, scopeKeys);
  if (op !== "node.act" || typeof i.requestId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(i.requestId)) return false;
  const keys = [...scopeKeys, "action", "requestId"];
  if (live.includes(i.action)) {
    if (typeof i.target !== "string" || !/^[0-9a-f]{64}$/.test(i.target)) return false;
    return i.action === "abort" ? shape(i, [...keys, "target"])
      : shape(i, [...keys, "target", "text"]) && text(i.text, 16000);
  }
  if (i.action === "investigate") return shape(i, [...keys, "text"]) && text(i.text, 4000);
  if (i.action === "extend") return shape(i, keys);
  return (i.action === "cancel" || decisions.includes(i.action)) &&
    shape(i, [...keys, "amendmentId"]) && id(i.amendmentId);
}

function matchesRun(g, task, amendment, run) {
  if (!run.sessionId || run.abortRequested || run.inputState || run.phase !== "running" ||
      !run.requestId.startsWith("auto:")) return false;
  if (currentWorkerRun(g, run)) return true;
  if (task.spec.kind !== "implementation")
    return task.status === "running" && run.runId === internalRunId("task", task.spec.id, task.attempts);
  // An intervention planner can coexist with the actual implementer or QC.
  // A cancelled planner may finish in the background, but no longer accepts input here.
  return amendment?.status === "planning" && run.seat === "planner" &&
    run.runId === internalRunId("plan", amendment.id);
}

function reserve(i) {
  return { type: "request_intervention", interventionId: "human-" + i.requestId,
    targetTaskId: i.taskId, instruction: i.text, afterQcRunId: "next" };
}

function canInvestigate(g, task, maxAttempts) {
  const contest = contestFor(g, task.spec.id);
  if (contest && task.attempts >= contest.attemptLimit) return false;
  try {
    // Reuse the exact transition guard (including graph capacity and QC
    // exhaustion). The immutable candidate and its events are discarded.
    applyAction(g, reserve({ requestId: "preview", taskId: task.spec.id, text: "Check" }), g.updatedAt, maxAttempts);
    return true;
  } catch {
    return false;
  }
}

async function synthesis(host, i, amendment, post) {
  if (!post?.report || !amendment) return "";
  if (!amendment.synthesisTaskId || !post.report.runId) return;
  const detail = await host.inspect(i.workflowId, amendment.synthesisTaskId, { taskReports: true });
  const run = detail.runs.find(r => r.id === post.report.runId);
  if (detail.generation === i.generation && run?.phase === "sealed" && run.seat === "planner" &&
      run.evidence?.kind === "synthesis" && run.report?.kind === "task" &&
      run.report.runId === run.id && publicText(run.report.summary, 750) === post.report.summary)
    return run.report.summary;
}

async function capabilities(host, i, state, home, bindings, task) {
  const { workflow: g, auto, approvals } = state;
  const actions = [], targets = new Map();
  const amendment = g.amendments.find((a) => a.targetTaskId === i.taskId &&
    ["planning", "armed", "activated"].includes(a.status));
  const post = home.posts.find((p) => p.kind === "intervention" && p.taskId === i.taskId &&
    p.revision === i.revision && p.generation === i.generation &&
    (p.amendment === amendment?.id || !p.amendment && !p.report));
  // Home's inbox excerpt stops at 750 characters. Bind the full verified
  // synthesis to the same decision so that a trailing caveat stays visible.
  const summary = await synthesis(host, i, amendment, post);
  const { active, archived } = workflowActivity({ workflow: g, home, runs: bindings });
  if (archived.has(i.taskId)) throw Error("This step was archived");
  const { spec } = task;
  const readable = visible(g.definition.title, 500) && visible(spec.title, 200) &&
    visible(spec.description ?? "", 4000) && (spec.acceptanceCriteria ?? []).every((c) => visible(c, 500));
  if (auto.archive || !readable || spec.systemPurpose || declinedStep(auto, approvals))
    return { actions, targets, amendment, post, summary };

  for (const r of active) {
    if (!matchesRun(g, task, amendment, r)) continue;
    const key = digest(JSON.stringify([i.project, i.workflowId, i.taskId, r.runId,
      r.sessionId, r.seat, r.provider, r.model, r.effort]));
    targets.set(key, r);
  }
  if (targets.size) actions.push(...live);
  if (!amendment && spec.kind === "implementation" && canInvestigate(g, task, auto.config?.maxAttempts))
    actions.push("investigate");
  if (amendment && visible(amendment.instruction, 4000) &&
      ["planning", "armed"].includes(amendment.status)) actions.push("cancel");

  // Home verifies the synthesis, attempt budget and the exact QC evidence.
  // Never infer consent or a valid release from a task's status label.
  if (post && visible(summary, 2000) && visible(amendment?.instruction ?? "", 4000))
    for (const decision of decisions)
      if (post.options.some((o) => o.id === decision) &&
          (decision === "extend" || post.report && amendment && post.amendment === amendment.id))
        actions.push(decision);
  return { actions, targets, amendment, post, summary };
}

function formatModel(m) {
  if (!m?.model) return "";
  return publicText((m.provider ? m.provider + "/" : "") + m.model + (m.effort ? " (" + m.effort + ")" : ""), 330);
}

function projectRun(run, taskId, binding, target) {
  const { id: runId, phase, seat, action, evidence, report } = run;
  const result = { runId, seat, phase,
    model: formatModel(binding?.model ? binding : run.model), ...(target && { target }) };
  if (phase !== "sealed" || !evidence || evidence.runId !== runId || action?.taskId !== taskId)
    return result;
  if (evidence.kind === "qc" && action.type === "qc_finalized" && action.runId === runId) {
    result.verdict = action.verdict;
    if (report?.kind === "qc" && report.runId === runId) {
      result.summary = publicText(report.summary, 750);
      result.checks = publicChecks(report.checks);
    }
  } else if (evidence.kind === "implementation" && action.type === "implementation_finished")
    result.summary = action.testsPassed ? "Host tests passed" : "Host tests failed";
  else if (action.type === "complete" && ["diagnosis", "synthesis"].includes(evidence.kind))
    result.summary = publicText(report?.kind === "task" ? report.summary : "", 2000);
  else return result;
  if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(action.headSha)) result.headSha = action.headSha;
  return result;
}

async function inspect(h, i, task, state, bindings, allowed) {
  const b=state.workflow.rebuild;
  const plan=b?.phase==="pending"&&b.taskId===task.spec.id?b.plan:null;
  const { actions, targets, amendment, summary } = allowed;
  const { spec } = task;
  const detail = await h.inspect(i.workflowId, i.taskId, { taskReports: true });
  if (detail.generation !== i.generation || detail.spec.id !== i.taskId)
    throw Error("The task changed");
  const keys = new Map(Array.from(targets, ([key, b]) => [b.runId, key]));
  const byId = new Map(bindings.map((r) => [r.runId, r]));
  // The detail read is newer than the initial target check. A run that
  // settled between reads belongs in history without any live controls.
  const current = (r) => r.phase === "running" && keys.has(r.id) && byId.get(r.id)?.seat === r.seat;
  // Retain the reviewed commit alongside live controls even after many
  // planning sessions. A conflicting record cannot supply current findings.
  const last = task.lastQc;
  const checked = last && task.attempts > 0 && last.attempt === task.attempts;
  const reviewed = checked && detail.runs.find(r =>
    r.id === last.runId && r.seat === "qc" && r.phase === "sealed" &&
    r.action?.attempt === last.attempt && r.action.criteriaRevision === last.criteriaRevision &&
    r.action.headSha === last.headSha && r.action.verdict === last.verdict);
  const retain = (r) => current(r) || r === reviewed;
  const recent = detail.runs.slice(0, 24);
  for (const r of detail.runs.slice(24)) {
    if (!retain(r)) continue;
    const index = recent.findLastIndex((item) => !retain(item));
    if (index < 0) break;
    recent.splice(index, 1);
    recent.push(r);
  }
  const runs = recent.map((r) => {
    const conflict = checked && r.id === last.runId && r !== reviewed;
    return projectRun(conflict ? { ...r, evidence: undefined } : r,
      i.taskId, byId.get(r.id), current(r) && keys.get(r.id));
  });
  const qc = reviewed && runs.find((r) => r.runId === reviewed.id);
  if (qc?.verdict && qc.headSha) {
    try {
      const paths = await h.diff(i.workflowId, qc.runId, true);
      qc.files = paths.slice(0, 40).map((s) => publicText(s, 240));
      if (paths.length > 40) qc.files.push("…");
    } catch {
      // A retired worktree need not survive as long as the sealed QC receipt.
    }
  }
  const history = [];
  for (const r of runs.slice(0, 4)) {
    const sessionId = byId.get(r.runId)?.sessionId;
    if (!sessionId) continue;
    const entries = await h.request("agents.history", { sessionId });
    for (const m of entries)
      if (m.sessionId === sessionId && events.has(m.kind))
        history.push({ id: m.id, kind: m.kind, text: publicText(m.text, 512), runId: r.runId });
  }
  const activity = history.sort((a, b) => a.id - b.id).slice(-40)
    .map(({ kind, text, runId }) => ({ kind, text, runId }));
  return {
    ...(plan?{rebuild:{direction:publicText(plan.direction,1200),
      investigations:plan.agents.map(a=>publicText(a.title,200)),
      profile:publicText([plan.model.provider,plan.model.model,plan.model.effort].filter(Boolean).join(" / "),200)}}:{}),
    description: publicText(spec.description ?? "", 4000),
    criteria: (spec.acceptanceCriteria ?? []).map((s) => publicText(s, 500)),
    ...(!state.auto?.archive&&spec.kind==="implementation"&&!spec.systemPurpose&&!["passed","cancelled","closed"].includes(task.status)&&h.attempt?{canTune:true}:{}),
    qcBudget: task.qcBudget ?? state.workflow.definition.maxQcRounds,
    actions: runs.some((r) => r.target) ? actions : actions.filter((a) => !live.includes(a)),
    runs, activity,
    ...(amendment && { amendment: { id: amendment.id, status: amendment.status,
      instruction: publicText(amendment.instruction ?? "", 4000),
      rationale: publicText(amendment.planRationale ?? "", 4000),
      summary: publicText(summary, 2000) } }),
  };
}

async function perform(h, home, i, bindings, { actions, targets, amendment, post }) {
  const { requestId, action, project, workflowId, taskId, revision, generation } = i;
  if (!actions.includes(action) || (i.amendmentId && i.amendmentId !== amendment?.id)) return "stale";
  if (live.includes(action)) {
    const run = targets.get(i.target);
    if (!run || !commandTarget(bindings, run)) return "stale";
    const receipt = await h.request("agents.command", {
      workflowId, taskId, runId: run.runId, sessionId: run.sessionId,
      requestId, action, ...(action !== "abort" && { text: i.text }),
    });
    return commandOutcome(requestId, receipt);
  }
  if (decisions.includes(action)) {
    const receipt = await home.execute("home.decide", { project, workflowId, id: post.id, choice: action });
    return receipt?.recorded && receipt.choice === action ? "accepted" : "unconfirmed";
  }
  const result = await h.request("act", {
    workflowId, expectedRevision: revision, expectedGeneration: generation, commandId: "roam-" + requestId,
    action: action === "investigate" ? reserve(i) : { type: "cancel_amendment", amendmentId: amendment.id },
  });
  return result?.revision === revision + 1 ? "accepted" : "unconfirmed";
}

export function nodeOperations(hosts, home, isStarting, notify, catalogFor) {
  return async (op, i) => {
    if (!valid(op, i)) throw Error("Invalid node request");
    const { project, workflowId, taskId, requestId } = i;
    // A local input refusal is certain. No request has reached the worker.
    if (op === "node.act" && i.text && !visible(i.text, 16000))
      return { requestId, status: "withheld" };
    const h = hosts.get(project);
    if (!h) throw Error("Unknown project");
    if(op==="node.timeline"){
      const data=await h.request("auto.permissions",{workflowId,timeline:true});
      return incidentPage(data,i.before,i.run);
    }
    const catalog = op === "node.attempt" ? await catalogFor(project) : null;
    const bindings = (await h.request("agents.list", { view: "studio" }))
      .filter((b) => b.workflowId === workflowId && b.taskId === taskId);
    const state = await h.request("auto.report.state", { workflowId });
    const { workflow: g, auto } = state;
    if (g.definition.id !== workflowId || g.revision !== i.revision || auto?.generation !== i.generation ||
        isStarting(project, workflowId) || !Object.hasOwn(g.tasks, taskId)) {
      if (op === "node.act") return { requestId, status: "stale" };
      throw Error("Task or schedule changed");
    }
    if(auto.archive && op !== "node.info" && op !== "node.errors") throw Error("Archived workflow is read-only");
    if(op==="node.errors"){
      const rows=await h.request("auto.permissions",{workflowId,incidents:{taskId,before:i.before}});
      return rows.map(({seq,runId,seat,at,incident,tool})=>({
        seq,runId:publicText(runId,128),seat:publicText(seat,64),at,
        kind:incident==="stall"||incident==="reminder"?incident:"error",
        ...(incident==="tool"&&tool?{tool:publicText(tool,100)}:{})
      }));
    }
    const task = g.tasks[taskId];
    if(op==="node.rebuild"){
      if(auto.enabled||auto.settling||g.rebuild?.phase!=="pending"||g.rebuild.taskId!==taskId)
        throw Error("Reopen this task after the workflow pauses");
      const updated=await h.request("act",{workflowId,expectedRevision:i.revision,expectedGeneration:i.generation,
        commandId:"roam-rebuild-"+i.revision+"-"+i.approve,action:{type:"decide_rebuild",taskId,approve:i.approve}});
      if(updated.revision!==i.revision+1)throw Error("Review the latest workflow");
      notify();
      return {approved:i.approve};
    }
    if(op==="node.attempt"){
      if(!task || task.spec.kind!=="implementation" || task.spec.systemPurpose ||
          ["passed","cancelled","closed"].includes(task.status))throw Error("Task unavailable");
      const result=h.attempt(i,task,catalog,catalog.policies[0].distinctQc);
      if(i.change!==null)notify();
      return result;
    }
    const allowed = await capabilities(h, i, state, home.present(project, state), bindings, task);
    if (op === "node.info") return inspect(h, i, task, state, bindings, allowed);
    const status = await perform(h, home, i, bindings, allowed);
    if (status !== "stale") notify();
    return { requestId, status };
  };
}
