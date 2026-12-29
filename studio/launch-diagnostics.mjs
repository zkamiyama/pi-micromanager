// Diagnostics are observations, never a claim, ticket, permission or receipt.
// Record only fixed checkpoints, rejection codes, ordinals and call timings.
import { confirmedLaunch } from "../packages/renderer/workspace-state.js";
import { checkedReason, planReason } from "../application/plan-rejection.mjs";

const stages = new Set([
  "claimed", "policy", "context", "planner", "provider", "model_limit", "model_error",
  "decode", "recheck", "validation", "destination", "steps", "queue", "preflight",
  "admit", "create", "registered", "configure", "start", "existing", "start_ack", "no_work", "receipt",
]);
const phases = new Set(["planning", "starting", "failed", "unknown", "answer", "review", "complete"]);
// At most six destinations, even when each reaches the scheduler.
const maxSteps = 64;

// The immutable approved profile list retains one slot per DAG even after
// every destination has been configured and pending was cleared.
export function admissionCount(raw) {
  try {
    const versions = JSON.parse(raw);
    if (Array.isArray(versions)) return versions.length;
  } catch { /* No verified cardinality. */ }
}

// Check the receipt independently of every progress marker and in-memory job.
// A batch is not a registered workflow. A registered workflow may not be running.
export function launchOutcome(requestId, count, saved) {
  const name = "b" + requestId;
  if (!Number.isInteger(count) || count < 1 || count > 6 || saved?.batch !== name ||
      !confirmedLaunch(saved.launch, name) || saved.launch.results.length !== count) return undefined;
  const results = saved.launch.results;
  const started = results.filter(r => r.started).length;
  if (!started) return "unconfirmed";
  return started === results.length ? "started" : "partial";
}

// A missing end marker is not proof of an active (or failed) request.
// Project only the closed fields, never raw stored JSON or SDK error data.
const outcomes = new Set(["document", "response", "limit", "provider_failed", "provider_error", "cancelled", "timeout"]);
function plannerCalls(values) {
  if (!Array.isArray(values) || !values.length || values.length > 5) return;
  const calls = [];
  for (const c of values) {
    if (!c || !Number.isSafeInteger(c.startedAt) || c.startedAt <= 0 ||
        !Number.isSafeInteger(c.budgetMs) || c.budgetMs < 1 || c.budgetMs > 3_600_000 ||
        !["read_or_plan", "plan"].includes(c.phase) ||
        (calls.length && calls.at(-1).outcome !== "document") ||
        (c.phase === "plan" && c.outcome === "document") ||
        (calls.length === 4 && c.phase !== "plan")) return;
    const { phase, startedAt, budgetMs, outcome, elapsedMs } = c;
    if (outcome === "pending" ? elapsedMs !== undefined :
        !outcomes.has(outcome) || !Number.isSafeInteger(elapsedMs) || elapsedMs < 0) return;
    calls.push({ phase, startedAt, budgetMs, outcome, ...(outcome !== "pending" && { elapsedMs }) });
  }
  return calls;
}

function project(row, progress, active) {
  let timeline = [], saved;
  try {
    const values = JSON.parse(row.timeline);
    if (Array.isArray(values) && values.length <= maxSteps && values.every(v => stages.has(v))) timeline = values;
  } catch { /* Never pass through unknown data. */ }
  try { saved = JSON.parse(row.receipt); }
  catch { /* A missing or damaged receipt cannot prove a start. */ }
  let calls;
  if (row.calls && row.calls.length <= 2048 && timeline.includes("provider")) {
    try { calls = plannerCalls(JSON.parse(row.calls)); } catch { /* Bad telemetry cannot hide a receipt. */ }
  }
  const batch = !!row.admitted;
  const outcome = launchOutcome(row.id, admissionCount(row.versions), saved);
  const failedAt = timeline.includes(row.failedAt) ? row.failedAt : undefined;
  let phase = phases.has(progress?.phase) ? progress.phase : "unknown";
  let launch = outcome ?? (batch ? "unconfirmed" : "not_recorded");
  if (outcome) {
    phase = "complete";
    if (outcome === "unconfirmed") {
      const rows = saved.launch.results;
      if (progress?.phase === "complete" && progress.results.length === rows.length &&
          progress.results.every((r,i) => r.existing && r.workflowId === rows[i].workflowId && r.project === rows[i].project))
        launch = "existing";
      else if (failedAt) phase = "failed";
    }
  } else if (active) {
    phase = batch ? "starting" : "planning";
  } else if (failedAt) phase = "failed";
  else if (phase === "complete") phase = "unknown";
  if (!batch && (phase === "answer" || (timeline.at(-1) === "no_work" && row.receipt === "{}"))) {
    phase = "answer";
    launch = "no_work";
  }
  const reason = !batch && !row.receipt && timeline[0] === "claimed" && phase === "failed" && failedAt && failedAt === timeline.at(-1)
    ? checkedReason(failedAt, row.code, row.task, row.step) : undefined;
  return {requestId: row.id, claimed: true, batch, phase, launch,
    ...(reason && { reason }),
    ...(calls && { plannerCalls: calls }),
    stage: timeline.at(-1) ?? "unknown", timeline,
    ...(failedAt && {failedAt}),
    ...(Number.isSafeInteger(row.updated) && row.updated > 0 && {updatedAt: row.updated})};
}

// One bounded diagnostic row per direct Coding claim. A failed telemetry
// write cannot undo the claim, activate a launch or fail an existing graph.
export function launchDiagnostics(db, active) {
  db.exec(`CREATE TABLE IF NOT EXISTS coding_diagnostics (
    id TEXT PRIMARY KEY, timeline TEXT NOT NULL, updated INTEGER NOT NULL, failedAt TEXT
  )`);
  // A side table keeps the original four-column writer rollback-compatible.
  // A crash between observations can lose detail, never invent a rejection.
  db.exec(`CREATE TABLE IF NOT EXISTS coding_rejections (
    id TEXT PRIMARY KEY, code TEXT NOT NULL, task INTEGER, step INTEGER
  )`);
  const reject = db.prepare("INSERT OR IGNORE INTO coding_rejections(id,code,task,step) VALUES(?,?,?,?)");
  const save = db.prepare(`INSERT INTO coding_diagnostics VALUES(?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET timeline=excluded.timeline,updated=excluded.updated,failedAt=excluded.failedAt`);
  db.exec("CREATE TABLE IF NOT EXISTS coding_planner_calls (id TEXT PRIMARY KEY, calls TEXT NOT NULL)");
  const record = db.prepare(`INSERT INTO coding_planner_calls(id,calls) VALUES(?,?)
    ON CONFLICT(id) DO UPDATE SET calls=excluded.calls`);
  function observe(id) {
    const timeline = [], calls = [];
    let failedAt = null;
    return (stage, detail) => {
      if (stage === "call_start" || stage === "call_end") {
        try {
          if (failedAt || timeline.at(-1) !== "provider") return;
          if (stage === "call_start" && calls.length < 5) calls.push({ ...detail, outcome: "pending" });
          else if (stage === "call_end" && calls.at(-1)?.outcome === "pending") Object.assign(calls.at(-1), detail);
          else return;
          const verified = plannerCalls(calls);
          if (verified) record.run(id, JSON.stringify(verified));
        } catch { /* A timing gap cannot fail a launch or justify a retry. */ }
        return;
      }
      const first = stage === "failed" && !failedAt;
      if (stage === "failed") failedAt ??= timeline.at(-1) ?? null;
      else if (stages.has(stage)) {
        if (timeline.at(-1) !== stage) timeline.push(stage);
        if (timeline.length > maxSteps) timeline.splice(1, 1);
      } else return;
      try {
        save.run(id, JSON.stringify(timeline), Date.now(), failedAt);
        const reason = first && failedAt && planReason(detail, failedAt);
        if (reason) reject.run(id, reason.code, reason.task ?? null, reason.step ?? null);
      } catch { /* Missing telemetry is not permission to repeat any operation. */ }
    };
  }
  const select = `SELECT h.id,h.receipt,b.id IS NOT NULL AS admitted,b.versions,d.timeline,d.updated,d.failedAt,
    r.code,r.task,r.step
    FROM home_requests h LEFT JOIN batches b ON b.id='b'||h.id
    LEFT JOIN coding_diagnostics d ON d.id=h.id
    LEFT JOIN coding_rejections r ON r.id=h.id`;
  // Only exact lookups read timings; the Roam server verifies the original
  // conversation. Leave the overview and archive bounded and unchanged.
  const one = db.prepare(`SELECT q.*, p.calls FROM (${select} WHERE h.id=?) q
    LEFT JOIN coding_planner_calls p ON p.id=q.id`);
  const latest = db.prepare(select + " ORDER BY h.rowid DESC LIMIT 33");
  function read(id, live) {
    const rows = id ? one.all(id) : latest.all();
    const items = rows.slice(0, 32).map(row => project(row, live(row.id), active.has(row.id)));
    return {items, partial: rows.length > items.length};
  }
  return {observe, read};
}
