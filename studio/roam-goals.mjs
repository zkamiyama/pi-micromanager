// Home owns the durable claim, selected providers, memory, planner and launch.
// This small cache only keeps in-flight state and recent review sheets. It is
// never the authority for deciding whether an interrupted submission can run.
import { UnconfirmedLaunchReceipt } from "./batches.mjs";
import { randomUUID } from "node:crypto";
import { planReason } from "../application/plan-rejection.mjs";
import { ownerGoal } from "../application/verification-plan.mjs";
import { digest } from "../dist/automation/quality.js";
import { confirmedLaunch } from "../packages/renderer/workspace-state.js";

const uuid = x => typeof x === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const hash = x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const project = x => typeof x === "string" && (x === "" || /^[a-z][a-z0-9-]{0,38}$/.test(x));
const text = (x, length) => typeof x === "string" && x.trim() && x.length <= length && !x.includes("\0");
const only = (value, ...keys) => value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).every(k => keys.includes(k));
const check = (ok) => { if (!ok) throw Error("Invalid or stale goal"); };
const label = m => m.label || [m.provider, m.model].join("/");
const unknown = { phase: "unknown" };

export function launchProgress(id, response, tasks) {
  if (response?.batch !== "b" + id || !confirmedLaunch(response.launch, response.batch, tasks)) return unknown;
  const results = response.launch.results.map(({ project, workflowId, started, existing }) =>
    ({ project, workflowId, started, existing: !!existing }));
  return { phase: "complete", results };
}

export function goalOperations(engine, notify) {
  const jobs = new Map();
  const pending = new Set();
  const expired = (job, now) => job.finished !== undefined && now - job.finished > 30 * 60 * 1000;
  const overview = () => engine.execute("overview", { activity: {} });
  const prefs = () => engine.execute("launch.preferences", {});
  function profile(data, id) {
    check(project(id) && (!id || data.projects.some(p => p.id === id)));
    return id ? data.profiles[id] : data.defaultProfile;
  }
  function begin(job, phase, operation) {
    job.progress = { phase };
    const work = Promise.resolve().then(operation).then(
      result => { job.progress = result; },
      error => {
        // Coding details stay on the conversation-checked status path. The
        // editor can show only its own live, host-rejected plan fields.
        const reason = !job.coding && planReason(error);
        job.progress = error instanceof UnconfirmedLaunchReceipt
          ? unknown : { phase: "failed", ...(reason && { reason }) };
      },
    ).finally(() => {
      pending.delete(work);
      job.finished = Date.now();
      notify();
    });
    pending.add(work);
    return job.progress;
  }
  async function plan(job, input) {
    const { project: current, requestId, text, routing, autoStart, version, query, evidenceDigest, memoryDigest } = input;
    const data = await overview();
    const policy = await prefs();
    const route = profile(data, current);
    // An older client may never have shown the owner the cost or recipient.
    // Missing consent always means no additional Home calls.
    const homeUpdates = input.homeUpdates === true;
    check(route.routing === routing && version === policy.version && (!autoStart || policy.autoStart) &&
      (!homeUpdates || policy.autoFollow));
    const args = {
      requestId, text, current, routing, autoStart, preferenceVersion: version,
      ...(input.intentUnits !== undefined && {intentUnits:input.intentUnits}),
      intent: "new-goal", chat: input.chat===true, follow: autoStart && homeUpdates, restrictProject: !!current,
      ...(query && { query, evidenceDigest }), ...(current && !input.codingMode && { memoryDigest }),
    };
    const result = input.codingMode
      ? await engine.planCoding(args, input.codingMode, () => { job.original = true; })
      : await engine.execute("plan", args, ownerGoal);
    if (result.replayed) return result.launch ? launchProgress(requestId, result) : unknown;
    if (result.launch) return launchProgress(requestId, result, result.tasks);
    if (!result.tasks.length) return { phase: "answer", message: result.message };
    check(!autoStart);
    const ticket = randomUUID();
    job.review = {
      origin: result.origin, current, routing, version, homeUpdates, text,
      tasks: result.tasks.map(t => ({ ...t, reviewedProfile: (data.profiles[t.project] ?? data.defaultProfile).version })),
    };
    return { phase: "review", ticket, tasks: result.tasks, message: result.message,
      ...(homeUpdates && { updatesHome: label(route.home) }) };
  }
  async function start(job, { requestId, steps, homeUpdates }) {
    const { tasks, origin } = job.review;
    const follow = homeUpdates === true;
    const batch = "b" + requestId;
    const launch = await engine.launchReviewed({
      batch, origin, tasks: tasks.map((task, i) => ({ ...task, steps: steps[i] })), follow,
    }, job.review);
    job.review = undefined;
    const result = launchProgress(requestId, { batch, launch }, tasks);
    if (result.phase === "complete") {
      try { engine.recordReviewed(requestId, launch); }
      catch {
        // The graph may already be running. Poll the original receipt with
        // the reviewed destinations, without offering another start.
        job.awaitingReceipt = tasks.map(({ project }) => ({ project }));
        return unknown;
      }
    }
    return result;
  }
  async function invoke(op, i) {
    // No model call, admission, pending promise, cache cleanup or retry.
    if (op === "goal.diagnostics") {
      check(only(i, "requestId") && (i.requestId === undefined || uuid(i.requestId)));
      // Only the job that committed a new claim may contribute live
      // progress. A rejected replay can share its ID, not its history.
      const now = Date.now();
      const recent = new Map([...jobs].filter(([,job]) => job.coding && !expired(job, now)));
      const live = id => recent.get(id)?.original ? recent.get(id).progress : undefined;
      const page = engine.launchDiagnostics(i.requestId, live);
      const recency = new Map();
      for (const [id, job] of recent) {
        if (i.requestId && i.requestId !== id) continue;
        if (!job.original) {
          // A committed claim (even outside the recent page) beats any
          // volatile policy, write or replay failure under the same ID.
          if (engine.launchDiagnostics(id, live).items.length) continue;
          page.items.push({requestId: id, claimed: false, batch: false, launch: "not_recorded",
            stage: "admission", timeline: [], phase: job.progress.phase === "failed" ? "failed" : "planning"});
        }
        recency.set(id, recency.size + 1);
      }
      // Map insertion order is submission order, not completion order.
      // Keep the ledger ordering for older claims not present in the cache.
      const rank = row => recency.get(row.requestId) ?? 0;
      page.items.sort((a, b) => rank(b) - rank(a));
      if (page.items.length > 32) { page.items.length = 32; page.partial = true; }
      return page;
    }
    for (const [id, job] of jobs)
      if (expired(job, Date.now())) jobs.delete(id);
    if (op === "goal.context") {
      check(only(i, "project"));
      const data = await overview();
      const p = profile(data, i.project);
      const { autoStart, autoFollow, version } = await prefs();
      return { autoStart, autoFollow, version, routing: p.routing, home: label(p.home),
        planner: data.homePlanner || label(p.models.planner), canCreate: data.canCreate };
    }
    const { requestId } = i;
    check(uuid(requestId));
    const job = jobs.get(requestId);
    if (op === "goal.status") {
      check(only(i, "requestId"));
      if (job && !job.awaitingReceipt) return job.progress;
      const receipt = await engine.execute("plan.receipt", { requestId }).catch(() => undefined);
      return receipt?.replayed && receipt.requestId === requestId
        ? launchProgress(requestId, receipt, job?.awaitingReceipt) : unknown;
    }
    if (op === "goal.start") {
      check(only(i, "requestId", "ticket", "steps", "homeUpdates") && job?.progress.phase === "review" &&
        (i.homeUpdates === undefined || typeof i.homeUpdates === "boolean") &&
        (!i.homeUpdates || job.review.homeUpdates) &&
        i.ticket === job.progress.ticket && Array.isArray(i.steps) && i.steps.length === job.review.tasks.length &&
        i.steps.every(list => Array.isArray(list) && list.length > 0 && list.length <= 8 &&
          list.every(step => only(step, "title", "requirements", "constraints", "nonGoals", "criteria", "after"))));
      job.finished = undefined;
      return begin(job, "starting", () => start(job, i));
    }
    check(op === "goal.submit" && only(i, "requestId", "project", "text", "routing", "version", "autoStart", "homeUpdates",
      "query", "evidenceDigest", "memoryDigest", "allProjects", "codingMode","chat","intentUnits") && (i.chat===undefined || i.chat===true) && project(i.project) &&
      (i.codingMode===undefined || (i.project && i.autoStart===true && ["default","review","yolo"].includes(i.codingMode))) &&
      (i.project ? i.allProjects === undefined : i.allProjects === true) && text(i.text, 3000) &&
      (i.intentUnits===undefined || (i.codingMode && i.chat===true && Number.isSafeInteger(i.intentUnits) &&
        i.intentUnits>0 && (i.intentUnits===i.text.length || i.text.startsWith("\n\nReferenced work: ",i.intentUnits)))) &&
      hash(i.routing) && uuid(i.version) && typeof i.autoStart === "boolean" &&
      (i.homeUpdates === undefined || typeof i.homeUpdates === "boolean") &&
      (i.project && !i.codingMode ? hash(i.memoryDigest) : i.memoryDigest === undefined) &&
      (i.query === undefined ? i.evidenceDigest === undefined : text(i.query, 120) && hash(i.evidenceDigest)));
    // A retransmitted flat command may have been serialized in another key order.
    const signature = digest(JSON.stringify(i, Object.keys(i).sort()));
    if (job) {
      check(job.signature === signature);
      return job.progress;
    }
    check(pending.size < 6 && jobs.size < 128);
    const next = { signature, coding: !!i.codingMode };
    jobs.set(requestId, next);
    return begin(next, "planning", () => plan(next, i));
  }
  return { invoke, drain: () => Promise.allSettled(pending) };
}
