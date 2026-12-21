/** Read-only, paired comparison of owner-approved Durable trial snapshots. */
import { pairedUsage, trialUsage } from "./paired-usage.mjs";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, statSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { verifySnapshot } from "../dist/security/offline-backup.js";
import { digest } from "../dist/automation/quality.js";
import { internalRunId } from "../dist/core/identifiers.js";

const arms = ["control", "candidate"];
const sha = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
function check(condition) {
  if (!condition) throw Error("Invalid study, duplicate exposure or inconsistent trial evidence");
}
function readJson(path) {
  check(statSync(path).size <= 1024 * 1024);
  return JSON.parse(readFileSync(path, "utf8"));
}

// Compare the task, its exact base and frozen settings. Worktree IDs are
// local to each trial. Protocol changes can change profile hashes even when
// all task, model, effort, role instructions and verification settings match.
function trial(ref, workflowId, seen) {
  const { snapshot, digest: manifestDigest } = ref;
  const manifest = verifySnapshot(snapshot, manifestDigest);
  check(!seen.has(manifest.sourceRoot));
  seen.add(manifest.sourceRoot);
  const opened = [];
  function open(file) {
    const db = new DatabaseSync(join(snapshot, "payload", file + ".sqlite"), {
      readOnly: true,
      allowExtension: false,
    });
    opened.push(db);
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
    return db;
  }
  try {
    // A failed startup can leave a valid backup without a workflow or a
    // worktree. Keep that observation in the denominator with unknown costs.
    const noStart = {
      result: { status: "incomplete", requests: null, elapsedMs: null, interventions: null, abortIntents: null },
    };
    if (!manifest.files.some((f) => f.path === "autopilot.sqlite")) return noStart;
    const ledger = open("autopilot");
    const configs = ledger
      .prepare("SELECT scope,config_json FROM autopilots WHERE workflow_id=? LIMIT 2")
      .all(workflowId);
    if (!configs.length) return noStart;
    check(configs.length === 1);
    const [{ scope, config_json }] = configs;
    const [project, orchestra] = JSON.parse(scope);
    const { workspaces, reviewWorkspaces, quality, ...config } = JSON.parse(config_json);
    check(
      config.runtime === "durable" &&
        config.managedWorktrees &&
        config.test.execution === "sandbox" &&
        quality &&
        !config.publication,
    );
    const { version, profile, ...policy } = quality;
    const store = open("workflows");
    const key = project + "\0" + orchestra;
    const workflow = JSON.parse(
      store.prepare("SELECT state_json FROM workflows WHERE scope=? AND id=?").get(key, workflowId)
        .state_json,
    );
    const { tasks, ...definition } = workflow.definition;
    const original = tasks.filter((t) => !workflow.tasks[t.id].parentTaskId);
    check(original.length === 1 && original[0].kind === "implementation" && !original[0].model);
    const [spec] = original;
    const task = workflow.tasks[spec.id];
    if (!manifest.files.some((f) => f.path === "worktree-provisions.sqlite")) return noStart;
    const base = open("worktree-provisions")
      .prepare(
        "SELECT base_sha FROM worktree_plans WHERE scope=? AND workflow_id=? AND task_id=? AND stage='created'",
      )
      .get(scope, workflowId, spec.id)?.base_sha;
    if (!base) return noStart;
    check(sha.test(base));
    const agents = open("agents"),
      safety = open("run-safety");
    const runs = agents
      .prepare(
        `SELECT run_id,session_id,task_id,seat,created_at,updated_at,abort_requested,phase,evidence_ref
      FROM execution_runs WHERE project_id=? AND orchestra_workspace_id=? AND workflow_id=? ORDER BY created_at,run_id`,
      )
      .all(project, orchestra, workflowId);
    const receipt = ledger.prepare(`SELECT p.action_json, q.receipt FROM autopilot_prepared p
      JOIN autopilot_evidence e USING(scope, workflow_id, run_id, session_id)
      JOIN quality_receipts q USING(scope, workflow_id, run_id)
      WHERE p.scope=? AND p.workflow_id=? AND p.run_id=? AND p.session_id=? AND e.ref=? AND q.stage='verification'`);
    const applied = store.prepare(
      "SELECT payload_hash FROM command_receipts WHERE scope=? AND workflow_id=? AND command_id=?",
    );
    const proofs = new Map();
    const usage = trialUsage(safety, project, orchestra, workflowId);
    let limits,
      requests = 0,
      hasCounters = true,
      abortIntents = 0,
      interventions = workflow.amendments.filter((a) => !a.automatic).length;
    let failed = false,
      stopped = false,
      hintSeen = false,
      cycleHintSeen = false,
      idleWarningSeen = false,
      handoffSeen = false,
      unsettled = false;
    let last = Date.parse(workflow.updatedAt);
    for (const run of runs) {
      const { run_id: id, session_id: sid } = run;
      last = Math.max(last, Date.parse(run.updated_at));
      const hash = digest(JSON.stringify([project, orchestra, workflowId, id]));
      const record = safety
        .prepare("SELECT requests,limits_json,outcome FROM safety_runs WHERE key=?")
        .get(hash);
      if (!record || !sid) {
        hasCounters = false;
        continue;
      }
      check(sid === "durable:" + hash && Number.isSafeInteger(record.requests) && record.requests >= 0);
      requests += record.requests;
      // Deadlines and host shutdown also set abort_requested.
      abortIntents += run.abort_requested;
      interventions +=
        safety
          .prepare("SELECT COUNT(*) AS n FROM safety_inputs WHERE run_key=? AND request_id<>?")
          .get(hash, "mm:" + hash).n;
      const job = JSON.parse(
        ledger
          .prepare("SELECT job_json FROM autopilot_launches WHERE scope=? AND workflow_id=? AND run_id=?")
          .get(scope, workflowId, id).job_json,
      );
      usage.add(hash, record.requests, run.seat, job);
      if (job.kind === "implementation" || job.kind === "qc") {
        const frozen = {
          maxRepeatedToolErrors: 0,
          maxWorkflowModelRequests: 0,
          idleWarningMs: 0,
          ...JSON.parse(record.limits_json),
        };
        limits ??= frozen;
        check(
          isDeepStrictEqual(frozen, limits) &&
            isDeepStrictEqual(job.model, config.models[run.seat]) &&
            job.contract?.version === version,
        );
        if (
          job.kind === "implementation" &&
          job.contract.attempt > 1 &&
          job.prompt.includes("Advisory synthesis for ")
        )
          handoffSeen = true;
      }
      const signals = agents
        .prepare(
          `SELECT text FROM execution_activity WHERE project_id=? AND orchestra_workspace_id=? AND session_id=? AND kind='error'`,
        )
        .all(project, orchestra, sid);
      hintSeen ||= signals.some(({ text }) =>
        text.startsWith("Change approach. The same tool call failed three times"),
      );
      cycleHintSeen ||= signals.some(({ text }) =>
        text.startsWith("Change approach. This cycle of failing tool calls"),
      );
      idleWarningSeen ||= signals.some(({ text }) => text.startsWith("No model progress observed for "));
      stopped ||=
        record.outcome === "failed" &&
        signals.some(({ text }) => text.startsWith("Repeated tool error limit reached."));
      failed ||= ["failed", "aborted"].includes(record.outcome);
      if (run.phase !== "sealed" || record.outcome !== "completed") {
        unsettled = true;
        continue;
      }
      const proof = receipt.get(scope, workflowId, id, sid, run.evidence_ref);
      if (
        proof &&
        !run.abort_requested &&
        run.task_id === spec.id &&
        applied.get(key, workflowId, "auto:complete:" + id)?.payload_hash === digest(proof.action_json) &&
        JSON.parse(proof.receipt).passed === true
      )
        proofs.set(id, JSON.parse(proof.action_json));
    }
    const qc = task.lastQc;
    const writer = proofs.get(internalRunId("impl", spec.id, task.attempts));
    const review = proofs.get(qc?.runId);
    const complete =
      ["passed", "integrated"].includes(task.status) &&
      !unsettled &&
      hasCounters &&
      qc?.verdict === "pass" &&
      qc.attempt === task.attempts &&
      sha.test(qc.headSha) &&
      writer?.type === "implementation_finished" &&
      writer.taskId === spec.id &&
      writer.testsPassed === true &&
      review?.type === "qc_finalized" &&
      review.taskId === spec.id &&
      review.attempt === qc.attempt &&
      review.runId === qc.runId &&
      writer.headSha === qc.headSha &&
      review.headSha === qc.headSha &&
      review.verdict === "pass" &&
      writer.criteriaRevision === qc.criteriaRevision &&
      review.criteriaRevision === qc.criteriaRevision;
    const elapsedMs = last - Date.parse(workflow.createdAt);
    check(Number.isSafeInteger(elapsedMs) && elapsedMs >= 0);
    return {
      match: limits &&
        hasCounters && { base, definition, spec, config, policy, limits, qcBudget: task.qcBudget },
      result: {
        status: complete ? "verified" : failed || task.status === "needs_human" ? "failed" : "incomplete",
        requests: hasCounters ? requests : null,
        usage: usage.summary(hasCounters ? requests : null),
        elapsedMs,
        interventions: hasCounters ? interventions : null,
        abortIntents: hasCounters ? abortIntents : null,
        hintSeen,
        cycleHintSeen,
        idleWarningSeen,
        handoffSeen,
        stopSeen: stopped,
      },
    };
  } finally {
    for (const db of opened) db.close();
  }
}

export function compare(plan, receipts) {
  check(
    ["hint", "handoff", "stop"].includes(plan.treatment) &&
      [plan.control, plan.candidate].every((v) => typeof v === "string" && sha.test(v)),
  );
  if (plan.treatment === "stop")
    check(Number.isInteger(plan.threshold) && plan.threshold >= 4 && plan.threshold <= 64);
  else check(plan.control !== plan.candidate && plan.threshold === undefined);
  check(
    Array.isArray(plan.workflows) &&
      plan.workflows.length > 0 &&
      plan.workflows.length <= 500 &&
      Array.isArray(receipts),
  );
  const pairs = plan.workflows.map((workflowId, i) => {
    check(typeof workflowId === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(workflowId));
    return { pair: i + 1, workflowId };
  });
  const seen = new Set();
  for (const ref of receipts) {
    const pair = pairs[ref.pair - 1];
    check(pair && pair.pair === ref.pair && arms.includes(ref.arm) && !pair[ref.arm]);
    pair[ref.arm] = trial(ref, pair.workflowId, seen);
  }
  let matched = 0,
    terminalPairs = 0,
    candidateOnly = 0,
    controlOnly = 0,
    possiblePrematureStops = 0;
  const pairedTotals = {
    control: { requests: 0, elapsedMs: 0, interventions: 0, abortIntents: 0 },
    candidate: { requests: 0, elapsedMs: 0, interventions: 0, abortIntents: 0 },
  };
  const rows = pairs.map(({ pair, control, candidate }) => {
    // The deliberate treatment is the only permitted difference in limits.
    let comparable = false;
    if (control?.match && candidate?.match) {
      const expected = structuredClone(control.match);
      if (plan.treatment === "stop" && expected.limits.maxRepeatedToolErrors === 0) {
        expected.limits.maxRepeatedToolErrors = plan.threshold;
      }
      comparable =
        isDeepStrictEqual(expected, candidate.match) &&
        (plan.treatment !== "stop" || control.match.limits.maxRepeatedToolErrors === 0);
    }
    if (comparable) {
      matched++;
    }
    if (comparable && control.result.status !== "incomplete" && candidate.result.status !== "incomplete") {
      terminalPairs++;
      for (const field of Object.keys(pairedTotals.control)) {
        pairedTotals.control[field] += control.result[field];
        pairedTotals.candidate[field] += candidate.result[field];
      }
      const a = control.result.status === "verified",
        b = candidate.result.status === "verified";
      if (b && !a) candidateOnly++;
      if (a && !b) controlOnly++;
      if (a && !b && candidate.result.stopSeen) possiblePrematureStops++;
    }
    const missing = { status: "missing" };
    return { pair, comparable, control: control?.result ?? missing, candidate: candidate?.result ?? missing };
  });
  const counts = {};
  for (const arm of arms) {
    counts[arm] = { verified: 0, failed: 0, incomplete: 0, missing: 0 };
    for (const row of rows) counts[arm][row[arm].status]++;
  }
  return {
    schemaVersion: 1,
    planDigest: digest(JSON.stringify(plan)),
    treatment: plan.treatment,
    planned: pairs.length,
    counts,
    matched,
    terminalPairs,
    pairedTotals,
    pairedUsage: pairedUsage(rows),
    candidateOnly,
    controlOnly,
    possiblePrematureStops,
    rows,
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    check(process.argv.length === 4);
    console.log(JSON.stringify(compare(readJson(process.argv[2]), readJson(process.argv[3])), null, 2));
  } catch {
    console.error(
      "Expected a valid plan, receipt list and distinct verified trial snapshots. See docs/RECOVERY_EVALUATION.md.",
    );
    process.exitCode = 1;
  }
}
