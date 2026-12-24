// One owner view, one workflow. Only public activity crosses this boundary.
// A delta is the latest rolling text, never an append-only transcript.
import { publicText } from "../dist/automation/public-evidence.js";
import { recoveryRunId } from "../dist/automation/report-recovery.js";
import { internalRunId } from "../dist/core/identifiers.js";
import { workflowActivity } from "../packages/renderer/workspace-state.js";

const version = (n) => Number.isSafeInteger(n) && n >= 0;
const id = (s) => typeof s === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(s);
const keys = ["instance", "project", "workflowId", "revision", "generation"];
const tools = new Set([
  "read", "write", "edit", "bash", "grep", "find", "ls", "mm_red", "mm_check_proof",
  "mm_git_status", "mm_git_diff", "mm_git_commit", "mm_git_merge_source", "mm_history",
  "mm_list_repo_files", "mm_search_repo_text", "mm_glob_repo_files", "mm_final_qc_contract",
  "mm_request_input", "mm_plan_intervention", "mm_qc_report", "mm_task_report", "mm_workflow_proposal",
]);
const suffix = { tool_started: "", tool_finished: " finished", error: " failed" };
const visible = (s) => typeof s === "string" && !s.includes("[withheld]") && publicText(s, 512) === s;

function entry({ kind, text, at }) {
  if (!version(at) || at > 8_640_000_000_000_000 || typeof text !== "string") return;
  if (kind === "message_completed" || kind === "message_delta") {
    if (text === "Assistant message committed" || !visible(text)) return;
    // On a fresh subscription either runtime may already have clipped a
    // credential marker at the start of its 450/512-character rolling window.
    if (text.length === 450 || text.length === 512) text = text.replace(/^[\w.+/@=-]+/, "");
    // A token may be harmless-looking until its next chunk. Keep partial
    // Japanese prose visible while withholding incomplete ASCII words.
    if (kind === "message_delta") text = text.replace(/[\w.+/@=-]+$/, "");
    text = text.trim();
    if (!text) return;
  } else {
    if (!Object.hasOwn(suffix, kind) || !text.endsWith(suffix[kind])) return;
    text = text.slice(0, text.length - suffix[kind].length);
    if (!tools.has(text)) return;
  }
  return { kind, text, at };
}

// Bind automatic work to the current attempt, including a QC reinspection
// and a planner operating alongside the implementer. Cancellation, retirement
// and a new attempt must not leave the previous worker on the card.
export function matchesAttempt(g, r) {
  const t = g.tasks[r.taskId];
  if (!t || g.definition.id !== r.workflowId) return false;
  if (r.seat === "planner" && t.spec.kind === "implementation")
    return !!g.amendments?.some((a) => a.targetTaskId === r.taskId && a.status === "planning" &&
      r.runId === internalRunId("plan", a.id));
  if (t.status === "awaiting_qc" && t.pendingWork?.attempt === t.attempts && r.seat === "qc") {
    const qc = internalRunId("qc", r.taskId, t.attempts);
    return r.runId === qc || r.runId === recoveryRunId(qc);
  }
  const role = t.spec.role === "reviewer" ? "qc" : t.spec.role;
  const prefix = t.spec.kind === "implementation" ? "impl" : "task";
  return t.status === "running" && r.seat === role && r.runId === internalRunId(prefix, r.taskId, t.attempts);
}

function completed(t, r) {
  if (r.phase !== "sealed" || !r.evidenceRef || r.abortRequested) return false;
  if (t.spec.kind !== "implementation")
    return t.status === "done" && r.runId === internalRunId("task", r.taskId, t.attempts);
  return ["passed", "integrated", "held", "needs_human"].includes(t.status) &&
    t.lastQc?.attempt === t.attempts && r.seat === "qc" && r.runId === t.lastQc.runId;
}

// Cache only filtered items. A flagged prefix can slide out of the agent's
// 512-character window. Suppress that turn through its completion record.
async function sample(h, r, old) {
  const delta = r.latestKind === "message_delta";
  const stamp = delta ? null : r.latestKind + ":" + r.updatedAt;
  const now = Date.now();
  let { entries = [], spoken = [], errors = [], lastId = 0, blocked = false, hideThrough = 0, expires = 0 } = old ?? {};
  if (now >= expires || old?.stamp !== stamp) {
    const history = (await h.request("agents.history", { sessionId: r.sessionId }))
      .filter((e) => e.sessionId === r.sessionId && version(e.id))
      .sort((a, b) => a.id - b.id);
    if (blocked && history.some((e) => e.id > lastId && e.kind === "message_completed")) {
      hideThrough = history.at(-1).id;
      blocked = false;
    }
    lastId = history.at(-1)?.id ?? lastId;
    const clean = history.filter((e) => e.kind !== "message_delta" &&
      (e.kind !== "message_completed" || e.id > hideThrough)).map(entry).filter(Boolean);
    entries = clean.slice(-8);
    // The voice alert never consumes a diagnostic, tool name or tool argument.
    // Keep type-only receipts separate from the rolling public prose window.
    errors = history.filter(e => e.kind === "error" && version(e.at) && e.at <= 8_640_000_000_000_000)
      .slice(-32).map(({ id, at }) => ({ id, at }));
    spoken = clean.filter(e => e.kind === "message_completed").slice(-8);
    expires = now + 5000;
  }
  let current;
  if (delta && r.phase === "running") {
    if (!visible(r.latestText)) blocked = true;
    if (!blocked) current = entry({ kind: r.latestKind, text: r.latestText, at: Date.parse(r.updatedAt) });
  }
  return { cache: { entries, spoken, errors, stamp, lastId, blocked, hideThrough, expires },
    entries: current ? [...entries.slice(-7), current] : entries.slice() };
}

export function activityReader(engine, mode, instance, speech = false) {
  const workspace = mode === "workspace";
  let cache = new Map();
  return async (scope) => {
    if (!scope || Object.keys(scope).length !== keys.length || !keys.every((k) => Object.hasOwn(scope, k)) ||
        scope.instance !== instance || !id(scope.workflowId) || !version(scope.revision) ||
        !(scope.generation === null || version(scope.generation))) throw Error("Invalid activity scope");
    const { project, workflowId, revision, generation } = scope;
    const h = workspace && id(project) ? engine.activityHost(project)
      : mode === "standalone" && project === publicText(engine.label) ? engine : undefined;
    if (!h) throw Error("Activity unavailable");
    const bindings = await h.request("agents.list", { view: workspace ? "studio" : "all" });
    const state = workspace ? await h.request("auto.report.state", { workflowId }) : {
      workflow: await h.request("get", workflowId), auto: await h.request("auto.status", { workflowId }),
    };
    const g = state.workflow;
    if (g.definition.id !== workflowId || g.revision !== revision || (state.auto?.generation ?? null) !== generation)
      throw Error("Workflow or scheduling changed");
    const runs = bindings.filter((r) => r.workflowId === workflowId && Object.hasOwn(g.tasks, r.taskId));
    const home = workspace ? engine.activityHome(project, state) : undefined;
    const { active, archived, pausedTasks } = workflowActivity({ workflow: g, runs, home });
    const occupied = new Set(runs.filter((r) => !["sealed", "settled", "failed"].includes(r.phase)).map((r) => r.taskId));
    const candidates = [
      ...active.filter((r) => matchesAttempt(g, r)),
      ...runs.filter((r) => !occupied.has(r.taskId) && !pausedTasks.has(r.taskId) &&
        !archived.has(r.taskId) && completed(g.tasks[r.taskId], r)),
    ];
    const next = new Map(), rows = [];
    let bytes = 16;
    for (const r of candidates) {
      if (next.size === 32) break;
      if (!r.sessionId || !id(r.runId)) continue;
      const key = JSON.stringify([project, workflowId, r.taskId, r.runId, r.sessionId]);
      const data = await sample(h, r, cache.get(key));
      next.set(key, data.cache);
      const model = r.model ? publicText([r.provider, r.model].filter(Boolean).join("/"), 330) : "";
      const row = { taskId: r.taskId, runId: r.runId, seat: r.seat, model,
        live: r.phase === "running", entries: data.entries };
      bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
      if (bytes > 128 * 1024) break;
      rows.push(row);
    }
    // The card hands off to QC immediately. Preserve the last public report
    // from this exact implementation attempt for the audio subscriber.
    const narration = [];
    if (speech) {
      const previous = runs.filter(r => {
        const t = g.tasks[r.taskId];
        return r.phase === "sealed" && r.seat === "implementer" && r.evidenceRef &&
          !r.abortRequested && !pausedTasks.has(r.taskId) && !archived.has(r.taskId) &&
          t.spec.kind === "implementation" && ["awaiting_qc", "passed", "integrated"].includes(t.status) &&
          r.runId === internalRunId("impl", r.taskId, t.attempts) &&
          Date.now() - Date.parse(r.updatedAt) < 120000;
      }).sort((a,b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      const failed = runs.filter(r => r.phase === "failed" && !r.abortRequested &&
        !archived.has(r.taskId) && Date.now() - Date.parse(r.updatedAt) < 120000 &&
        (matchesAttempt(g, r) || (["held", "needs_human", "failed"].includes(g.tasks[r.taskId].status) &&
          ["impl", "task", "qc"].some(prefix => r.runId === internalRunId(prefix, r.taskId, g.tasks[r.taskId].attempts)))));
      const tracks = [];
      for (const r of [...candidates.slice(0, rows.length), ...failed, ...previous]) {
        if (tracks.length >= 32) break;
        if (!r.sessionId || !id(r.runId)) continue;
        const key = JSON.stringify([project, workflowId, r.taskId, r.runId, r.sessionId]);
        const record = next.get(key) ?? (await sample(h, r, cache.get(key))).cache;
        next.set(key, record);
        const errors = record.errors.slice();
        if (r.phase === "failed" && !errors.length && version(Date.parse(r.updatedAt)))
          errors.push({ id: 0, at: Date.parse(r.updatedAt) });
        const row = { taskId: r.taskId, runId: r.runId, seat: r.seat, model: "",
          ...(errors.length && { errors }),
          live: r.phase === "running", entries: r.phase === "failed" ? [] : record.spoken };
        bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
        if (bytes > 128 * 1024 - 32) break;
        tracks.push(row);
      }
      narration.push(...tracks.sort((a,b) => Number(a.live) - Number(b.live)));
    }
    cache = next;
    return { rows, ...(speech && { speech: narration }) };
  };
}
