// Diagnostics are observations, never a claim, ticket, permission or receipt.
// Record only fixed checkpoints, rejection codes and bounded ordinals.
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

function project(row, progress, active) {
  let timeline = [], saved;
  try {
    const values = JSON.parse(row.timeline);
    if (Array.isArray(values) && values.length <= maxSteps && values.every(v => stages.has(v))) timeline = values;
  } catch { /* Never pass through unknown data. */ }
  try { saved = JSON.parse(row.receipt); }
  catch { /* A missing or damaged receipt cannot prove a start. */ }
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
  function observe(id) {
    const timeline = [];
    let failedAt = null;
    return (stage, error) => {
      const first = stage === "failed" && !failedAt;
      if (stage === "failed") failedAt ??= timeline.at(-1) ?? null;
      else if (stages.has(stage)) {
        if (timeline.at(-1) !== stage) timeline.push(stage);
        if (timeline.length > maxSteps) timeline.splice(1, 1);
      } else return;
      try {
        save.run(id, JSON.stringify(timeline), Date.now(), failedAt);
        const reason = first && failedAt && planReason(error, failedAt);
        if (reason) reject.run(id, reason.code, reason.task ?? null, reason.step ?? null);
      } catch { /* Missing telemetry is not permission to repeat any operation. */ }
    };
  }
  const select = `SELECT h.id,h.receipt,b.id IS NOT NULL AS admitted,b.versions,d.timeline,d.updated,d.failedAt,
    r.code,r.task,r.step
    FROM home_requests h LEFT JOIN batches b ON b.id='b'||h.id
    LEFT JOIN coding_diagnostics d ON d.id=h.id
    LEFT JOIN coding_rejections r ON r.id=h.id`;
  const one = db.prepare(select + " WHERE h.id=?");
  const latest = db.prepare(select + " ORDER BY h.rowid DESC LIMIT 33");
  function read(id, live) {
    const rows = id ? one.all(id) : latest.all();
    const items = rows.slice(0, 32).map(row => project(row, live(row.id), active.has(row.id)));
    return {items, partial: rows.length > items.length};
  }
  return {observe, read};
}
