// Owner dashboard for one running Studio. Reuse the Studio read models and
// commands. No raw control-plane request or stored history crosses this boundary.
import { ownerOperations } from "./roam-workspace.mjs";
import { verifiedCompletion } from "./roam-home.mjs";
import { participantReader } from "./roam-participants.mjs";
import { activityReader, matchesAttempt } from "./roam-activity.mjs";
import { createHash, randomUUID } from "node:crypto";
import { schedulingState } from "../dist/automation/report-projection.js";
import { precedingFailure } from "../dist/automation/approval-rework.js";
import { publicText } from "../dist/automation/public-evidence.js";
import { contestFor } from "../dist/core/future-plan.js";
import { managedBranch } from "../dist/core/identifiers.js";
import { overviewRows } from "../packages/renderer/overview.js";
import { workflowActivity } from "../packages/renderer/workspace-state.js";

const maxBytes = 512 * 1024;
const withheld = "[withheld]";
const version = (n) => Number.isSafeInteger(n) && n >= 0;
const text = (s, max = 512) => typeof s === "string" && s.length > 0 && s.length <= max;
const decisions = new Set(["approve", "decline"]);

function validCommand(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) return false;
  const decision = decisions.has(c.action);
  return (
    Object.keys(c).length === (decision ? 7 : 6) &&
    text(c.project) && text(c.workflowId) && text(c.instance) &&
    version(c.revision) && version(c.generation) &&
    (decision ? text(c.token, 1024) : c.action === "pause" || c.action === "resume")
  );
}

// Git integration targets include two hashes. Check each text field separately
// so the long-token filter doesn't mask the exact baseline under review.
function destination(a) {
  if (a.action === "git.commit") return publicText(a.target, 512);
  if (a.action === "git.integrate") {
    try {
      const parts = JSON.parse(a.target);
      if (!Array.isArray(parts) || parts.length !== 4 || !parts.every((s) => text(s, 512)))
        return withheld;
      const [task, workspace, baseline, branch] = parts;
      const scope = /^mm\/([a-f0-9]{16})\//.exec(branch)?.[1];
      if (/^[a-z][a-z0-9-]{0,63}$/.test(task) &&
          publicText(workspace, 512) === workspace &&
          /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(baseline) &&
          (publicText(branch, 512) === branch ||
            (scope && managedBranch(scope, a.workflowId, task) === branch)))
        return a.target;
    } catch {
      // Unrecognized and legacy targets require inspection in Studio.
    }
  }
  return withheld;
}

function projectFlow(instance, project, data, workspace, questions) {
  const { workflow, generation, enabled, starting, declinedStep, publication } = data;
  const { definition, revision } = workflow;
  // The registry is read before the graph. Do not let an older automatic
  // attempt (even a parked one) take over the new card. Manual runs have
  // independent names and are still counted in standalone mode.
  const runs = (data.runs ?? []).filter((r) =>
    !r.requestId?.startsWith("auto:") || matchesAttempt(workflow, r));
  const { archived, pausedTasks, active } = workflowActivity({ ...data, runs });
  const { qc } = overviewRows([{ id: project, tasks: [data] }], { project });
  const current = new Map(qc.map((q) => [q.taskId, q.verdict]));
  const live = Map.groupBy(active, (r) => r.taskId);
  const configured = version(generation) && typeof enabled === "boolean";
  const controls = configured && !starting && !declinedStep && !data.archive;
  const posts = data.home?.posts ?? [];
  const outcome = posts.length === 1 && posts[0].kind === "exhausted" ? posts[0] : undefined;
  const stopped = outcome && workflow.tasks[outcome.taskId];
  const exhausted = workspace && outcome && configured && !enabled && !starting && !data.settling &&
    !data.home.reconciling && !publication && !declinedStep && !data.approvals.some(a => a.state === "pending") &&
    outcome.revision === revision && outcome.generation === generation && stopped?.status === "needs_human" &&
    stopped.lastQc?.attempt === stopped.attempts && ["fail", "inconclusive"].includes(outcome.verdict) &&
    stopped.lastQc.verdict === outcome.verdict && stopped.lastQc.runId === outcome.runId &&
    stopped.lastQc.headSha === outcome.headSha && !(data.runs ?? []).some(r => r.phase !== "sealed");
  const flow = {
    project, id: definition.id, title: publicText(definition.title, 500), revision,
    generation: configured ? generation : null,
    ...(data.archive && { archive: data.archive }),
    scheduling: configured ? (enabled ? "running" : "paused") : "off",
    canPause: controls && enabled,
    canResume: controls && !outcome && !publication && schedulingState(data).canResume &&
      !posts.some((p) => p.kind === "complete" || p.kind === "review"),
    steps: [],
    approvals: [],
  };
  const subjects = new Map();
  const order = new Set([...definition.tasks.map(t => t.id), ...Object.keys(workflow.tasks)]);
  for (const id of order) {
    if (archived.has(id)) continue;
    const task = workflow.tasks[id];
    if (!task) continue;
    const { spec, lastQc } = task;
    const approach = contestFor(workflow, id)?.candidates.find((c) => c.id === id)?.approach;
    const description = [approach, spec.description, ...(spec.acceptanceCriteria ?? [])]
      .filter(Boolean).map((s) => publicText(s, 4000)).join("\n");
    const title = publicText(spec.title);
    // A Home question can be older than the workflow returned by the same poll.
    // Bind both views to all the terms the owner can actually review.
    const criteria = spec.acceptanceCriteria ?? [];
    if (!description.includes(withheld) && !title.includes(withheld) && title === spec.title &&
        description === [approach, spec.description, ...criteria].filter(Boolean).join("\n"))
      subjects.set(id, { title, approach, requirements: spec.description, criteria });
    const verdict = current.get(id);
    const runs = live.get(id) ?? [];
    const lines = spec.description?.split("\n") ?? [];
    // Studio plans prefix each step with the shared goal and the title.
    // Keep the full decision text above and pick a distinct requirement for the card.
    const brief = lines[1] === spec.title && lines[2] ? lines[2] : spec.acceptanceCriteria?.[0] || lines[0];
    // Updating a planner log must not switch the primary worker label.
    const primary = runs.find((r) => r.seat !== "planner") ?? runs[0];
    flow.steps.push({
      id, title, role: primary?.seat ?? spec.role, active: runs.length,
      ...(brief && subjects.has(id) && brief !== title && { brief: publicText(brief, 240) }),
      ...(current.has(id) ? { qcBudget: task.qcBudget ?? definition.maxQcRounds } : { qcEligible: false }),
      status: exhausted && id === outcome.taskId ? "exhausted" : pausedTasks.get(id) ?? task.status,
      dependsOn: spec.dependsOn.map((d) => d.taskId),
      attempts: task.attempts, qcRounds: task.qcRounds,
      ...(description && { description }),
      ...(verdict && { qc: { verdict, headSha: lastQc.headSha, runId: lastQc.runId } }),
    });
  }
  for (const a of data.approvals) {
    if (a.state !== "pending" || a.workflowId !== flow.id || archived.has(a.taskId)) continue;
    const { id, taskId, action, headSha, runId } = a;
    const target = destination(a);
    const item = { id, taskId, action, headSha, runId, target };
    const prior = precedingFailure(workflow, a);
    if (prior && a.rework?.attempt === prior.attempt + 1) {
      const reason = publicText(a.rework.reason, 750);
      item.rework = { attempt: a.rework.attempt, reason: reason.includes(withheld) ? "" : reason };
    }
    const subject = subjects.get(taskId);
    const post = subject && posts.find((p) => p.kind === "permission" &&
      p.title === subject.title && p.approach === subject.approach &&
      p.requirements === subject.requirements &&
      JSON.stringify(p.criteria ?? []) === JSON.stringify(subject.criteria) &&
      p.revision === revision && p.generation === generation && p.taskId === taskId &&
      p.approval?.id === id && p.approval.action === action && p.approval.target === target &&
      p.approval.runId === runId && p.approval.headSha === headSha &&
      p.approval.rework?.attempt === item.rework?.attempt && p.approval.rework?.reason === item.rework?.reason &&
      ["approved", "rejected"].every((choice) => p.options.some((o) => o.id === choice)));
    // Keep publication and partial reviews in Studio. The opaque reference
    // identifies the original Home question, even across a pause and resume.
    if (controls && !publication && target !== withheld && target === a.target &&
        project !== withheld && flow.title !== withheld && flow.title === definition.title &&
        subject && Object.hasOwn(workflow.tasks, taskId) &&
        (!workspace || (post && !data.home?.reconciling))) {
      item.token = createHash("sha256").update(JSON.stringify(
        [instance, project, flow.id, flow.title, revision, generation, subject, item, post?.id],
      )).digest("hex");
      questions.set(item.token, { id, question: post?.id });
    }
    flow.approvals.push(item);
  }
  if (workspace && verifiedCompletion(flow, data)) flow.complete = true;
  return flow;
}

async function standalone(engine) {
  const list = await engine.request("list", null);
  const runs = await engine.request("agents.list", { view: "all" });
  const tasks = [];
  for (const workflow of list) {
    const scope = { workflowId: workflow.definition.id };
    const auto = await engine.request("auto.status", scope);
    const { approvals, declinedStep } = await engine.request("auto.permissions", scope);
    tasks.push({
      workflow, approvals, declinedStep,
      archive: auto?.archive, enabled: auto?.enabled, generation: auto?.generation, settling: auto?.settling, status: auto?.status,
      publication: !!(auto?.config.publication || auto?.config.finalization?.autoMerge),
      runs: runs.filter((r) => r.workflowId === scope.workflowId),
    });
  }
  return [{ id: publicText(engine.label), tasks }];
}

export function roamDashboard(engine, mode, notify) {
  const instance = randomUUID();
  const workspace = mode === "workspace";
  async function read() {
    // Select no activity scope. The normal workspace overview would otherwise
    // load conversation transcripts from every project on every refresh.
    const projects = workspace
      ? (await engine.execute("overview", { activity: {} })).projects
      : await standalone(engine);
    const questions = new Map();
    const snapshot = { version: 1, instance, mode, flows: [], truncated: false };
    if (workspace) {
      if (engine.localModes) snapshot.localModes = engine.localModes();
      if (engine.runUsage) snapshot.runUsage = engine.runUsage();
      snapshot.projects = projects.slice(0, 1024).map((p) => p.id);
      snapshot.truncated = projects.length > snapshot.projects.length;
    }
    let bytes = Buffer.byteLength(JSON.stringify(snapshot));
    const entries = projects.flatMap(({ id, tasks }) =>
      tasks.map((data) => ({ id, data, pending: data.approvals.some((a) => a.state === "pending") })));
    // A pending review takes precedence over history. Omit entire DAGs so a
    // partially transported graph can never be approved.
    entries.sort((a, b) => Number(b.pending) - Number(a.pending) || Number(!!a.data.archive) - Number(!!b.data.archive));
    for (const { id, data } of entries) {
      const flow = projectFlow(instance, id, data, workspace, questions);
      const size = Buffer.byteLength(JSON.stringify(flow)) + 1;
      if (bytes + size > maxBytes) {
        snapshot.truncated = true;
        continue;
      }
      snapshot.flows.push(flow);
      bytes += size;
    }
    return { snapshot, questions };
  }
  async function command(c) {
    if (!validCommand(c) || mode === "demo") return "denied";
    if (c.instance !== instance) return "stale";
    const { project, workflowId, action, token } = c;
    const { snapshot, questions } = await read();
    const f = snapshot.flows.find((x) => x.project === project && x.id === workflowId);
    if (!f || c.revision !== f.revision || c.generation !== f.generation) return "stale";
    const scope = { workflowId, expectedRevision: f.revision, expectedGeneration: f.generation };
    const dispatch = (op, payload) => workspace
      ? engine.execute(op, { project, ...payload })
      : engine.request(op, payload);
    if (decisions.has(action)) {
      if (!f.approvals.some((a) => a.token === token)) return "stale";
      const { id, question } = questions.get(token);
      const decision = action === "approve" ? "approved" : "rejected";
      if (workspace) {
        const receipt = await dispatch("home.decide", { workflowId, id: question, choice: decision });
        if (!receipt?.recorded || receipt.choice !== decision) return "unknown";
      } else {
        const receipt = await dispatch("auto.permission.decide", { ...scope, approvalId: id, decision });
        if (receipt?.id !== id || receipt.state !== decision) return "unknown";
      }
    } else {
      const pause = action === "pause";
      if (!(pause ? f.canPause : f.canResume)) return "denied";
      const result = await dispatch(pause ? "auto.pause" : "auto.start", scope);
      if (result?.enabled !== !pause) return "unknown";
    }
    notify();
    return "ok";
  }
  const owner = workspace ? ownerOperations(engine, instance, notify, projectFlow) : undefined;
  async function notices(query) {
    const {project,workflowId,instance:expected,errors,requests,check}=query;
    if (expected!==instance || !text(project,512) || !text(workflowId,512) ||
        !version(errors)||!version(requests)||typeof check!=="string"||check.length>512) throw Error("Invalid notice scope");
    const h=workspace ? engine.activityHost(project) :
      mode==="standalone" && project===publicText(engine.label) ? engine : undefined;
    if(!h) throw Error("Unknown notice scope");
    if(check.startsWith("s:")){
      const flow=(await read()).snapshot.flows.find(f=>f.project===project && f.id===workflowId);
      const valid=flow?.steps.some(s=>
        (["held","failed","waiting","needs_human"].includes(s.status) &&
          check==="s:"+JSON.stringify([s.id,s.status,s.attempts])) ||
        (s.qc && ["fail","inconclusive"].includes(s.qc.verdict) &&
          check==="s:"+JSON.stringify([s.id,s.qc.runId,s.qc.verdict])));
      const page=await h.request("auto.permissions",{workflowId,notices:{errors,requests,check}});
      return {...page,pending:!!valid};
    }
    return h.request("auto.permissions",{workflowId,notices:{errors,requests,check}});
  }
  return { notices, snapshot: async () => (await read()).snapshot, command, owner,
    participants: participantReader(engine, mode, instance),
    activity: (speech = false) => activityReader(engine, mode, instance, speech) };
}
