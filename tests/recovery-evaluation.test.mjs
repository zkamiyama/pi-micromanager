import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { chmodSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { WorkflowStore } from "../dist/core/store.js";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { RunSafetyLedger, DEFAULT_LIMITS } from "../dist/security/run-safety.js";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { ManagedWorktreeProvisioner } from "../dist/automation/worktree-provisioner.js";
import { digest } from "../dist/automation/quality.js";
import { snapshotState, verifySnapshot } from "../dist/security/offline-backup.js";
import { projectProfile } from "../studio/profiles.mjs";
import { compare } from "../scripts/evaluate-recovery.mjs";

const plan = { treatment: "hint", control: "a".repeat(40), candidate: "b".repeat(40), workflows: ["trial"] };
const headSha = "d".repeat(40);
function temp(t) {
  const path = mkdtempSync(join(tmpdir(), "mm-evaluation-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
// Use the product's real stores, receipts, verification and snapshot path.
// Only the inputs, Git worktree receipt and the model outcomes are synthetic.
async function fixture(t, arm, options = {}) {
  const state = temp(t),
    snapshot = join(temp(t), "snapshot");
  const store = new WorkflowStore(join(state, "workflows.sqlite"));
  const ledger = new AutopilotLedger(join(state, "autopilot.sqlite"));
  const agents = new AgentRegistry(join(state, "agents.sqlite"));
  const safety = new RunSafetyLedger(join(state, "run-safety.sqlite"));
  const path = join(state, "worktree-provisions.sqlite");
  new ManagedWorktreeProvisioner({ path }).close();
  const planDb = new DatabaseSync(path);
  planDb
    .prepare(
      `INSERT INTO worktree_plans(id,scope,workflow_id,task_id,repo_root,path,branch,base_sha,revision,expires_at,stage)
    VALUES ('1','["project","main"]','trial','api','repo','path','ref',?,0,1,'created')`,
    )
    .run(options.base ?? "a".repeat(40));
  planDb.close();
  const scope = ["project", "main", "trial"];
  let workflow = store.create("project", "main", {
    id: "trial",
    title: "Private goal",
    maxQcRounds: 2,
    maxParallelByRole: { implementer: 1, reviewer: 1, architect: 1, planner: 1 },
    tasks: [
      {
        id: "api",
        title: options.task ?? "Fix increment",
        kind: "implementation",
        role: "implementer",
        dependsOn: [],
      },
    ],
  });
  const profile = projectProfile(
    { models: [{ provider: "faux", model: options.model ?? "faux-1" }] },
    "sample",
  );
  ledger.save(...scope, {
    ...profile,
    runtime: "durable",
    managedWorktrees: true,
    workspaces: { api: "wt" },
  });
  const act = (command, action) => (workflow = store.act(...scope, workflow.revision, command, action));
  act("start", { type: "start", taskId: "api" });
  let attempt = 1;
  for (const seat of options.retry ? ["implementer", "implementer", "qc"] : ["implementer", "qc"]) {
    const writer = seat === "implementer",
      runId = (writer ? "impl-api-" : "qc-api-") + attempt,
      kind = writer ? "implementation" : "qc";
    const reservation = {
      projectId: "project",
      orchestraWorkspaceId: "main",
      workflowId: "trial",
      workspaceId: "wt",
      taskId: "api",
      seat,
      runId,
      requestId: "auto:" + runId,
    };
    const hash = digest(JSON.stringify([...scope, runId]));
    const session = "durable:" + hash;
    const launch = {
      ...reservation,
      kind,
      model: profile.models[seat],
      contract: { version: profile.quality.version, attempt },
      prompt:
        options.handoff && writer && attempt === 2
          ? "Advisory synthesis for qc-api-1. Private synthesis"
          : "Private launch text",
    };
    ledger.recordLaunch(launch);
    agents.reserve(reservation);
    const b = agents.assign(reservation, session);
    agents.update(b, "running", launch.model);
    safety.reserve(hash, "frozen", { ...DEFAULT_LIMITS, ...options.limits }, Date.now());
    safety.consume(hash, "model");
    if (options.usage) {
      // Supply the optional price table even on builds predating usage collection.
      const db = new DatabaseSync(join(state, "run-safety.sqlite"));
      db.exec(`CREATE TABLE IF NOT EXISTS model_usage(
        run_key TEXT, ordinal INTEGER, project TEXT, workspace TEXT, workflow TEXT,
        seat TEXT, kind TEXT, provider TEXT, model TEXT, input INTEGER, output INTEGER,
        cache_read INTEGER, cache_write INTEGER, usd REAL, PRIMARY KEY(run_key,ordinal))`);
      const insert = db.prepare("INSERT INTO model_usage VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
      const put = (project, ordinal, amount) => insert.run(hash, ordinal, project, scope[1], scope[2],
        seat, kind, launch.model.provider, launch.model.model, 100, 10, 20, 5, amount);
      put(scope[0], 1, options.usage === "partial" && !writer ? null : 0.25);
      put("unrelated", 2, 10000);
      db.close();
    }
    safety.trackInput(hash, "mm:" + hash);
    if (writer && options.steer) safety.trackInput(hash, "steer-user");
    if (writer && options.expire) {
      agents.requestAbort(b);
      safety.finish(hash, "aborted");
      break;
    }
    if (writer && options.stop) {
      agents.record(b, {
        kind: "error",
        text: "Repeated tool error limit reached. Inspect this Run before continuing.",
        at: Date.now(),
      });
      safety.finish(hash, "failed");
      break;
    }
    if (writer && options.wait) break;
    if (writer && options.alternating) {
      agents.record(b, { kind: "error", text: "Change approach. This cycle of failing tool calls has repeated three times.", at: Date.now() });
      agents.record(b, { kind: "error", text: "No model progress observed for 15000 ms.", at: Date.now() });
    }
    if (writer && options.hint)
      agents.record(b, {
        kind: "error",
        text: "Change approach. The same tool call failed three times",
        at: Date.now(),
      });
    agents.record(b, { kind: "agent_settled", text: "done", at: Date.now() });
    safety.finish(hash, "completed");
    const base = { taskId: "api", headSha, criteriaRevision: 0 };
    const action = writer
      ? { ...base, type: "implementation_finished", testsPassed: !options.retry || attempt === 2 }
      : { ...base, type: "qc_finalized", runId, verdict: "pass", attempt };
    if (writer || !options.unproved)
      ledger.recordQuality(b, "verification", JSON.stringify({ passed: true }));
    ledger.prepareTransition(b, kind, action, "Private evidence");
    const evidence = ledger.sealEvidence(b, kind, "Private evidence");
    act("auto:complete:" + runId, action);
    agents.seal("project", "main", session, evidence.ref);
    if (writer && !action.testsPassed) {
      attempt++;
      act("start-retry", { type: "start", taskId: "api" });
    }
  }
  for (const db of [agents, safety, ledger, store]) db.close();
  for (const f of readdirSync(state)) chmodSync(join(state, f), 0o600);
  const receipt = await snapshotState(state, snapshot, "Synthetic evaluation");
  return { arm, pair: 1, snapshot, digest: receipt.digest };
}
test("Compare actual sealed snapshots and retain all planned trials without revealing workflow text", async (t) => {
  const control = await fixture(t, "control");
  const candidate = await fixture(t, "candidate", { hint: true, steer: true });
  const report = compare({ ...plan, workflows: ["trial", "trial"] }, [control, candidate]);
  assert.deepEqual(report.counts.candidate, { verified: 1, failed: 0, incomplete: 0, missing: 1 });
  assert.equal(report.matched, 1);
  assert.equal(report.rows[0].candidate.requests, 2);
  assert.equal(report.rows[0].candidate.interventions, 1);
  assert.equal(report.rows[0].candidate.hintSeen, true);
  assert.ok(report.rows[0].candidate.elapsedMs >= 0);
  assert.doesNotMatch(JSON.stringify(report), /Private|snapshot|faux/);
  verifySnapshot(candidate.snapshot, candidate.digest);
  const dir = temp(t);
  const files = [plan, [control, candidate]].map((value, i) => {
    const path = join(dir, i + ".json");
    writeFileSync(path, JSON.stringify(value));
    return path;
  });
  const output = execFileSync(process.execPath, ["scripts/evaluate-recovery.mjs", ...files], {
    encoding: "utf8",
  });
  assert.deepEqual(JSON.parse(output), compare(plan, [control, candidate]));
});
test("Do not count incomplete or unverified runs as terminal comparisons", async (t) => {
  const control = await fixture(t, "control");
  for (const options of [{ wait: true }, { unproved: true }]) {
    const report = compare(plan, [control, await fixture(t, "candidate", options)]);
    assert.equal(report.counts.candidate.incomplete, 1);
    assert.equal(report.possiblePrematureStops, 0);
    assert.equal(report.terminalPairs, 0);
    assert.equal(report.controlOnly, 0);
  }
});
test("Paired prices require full coverage for the same terminal pairs, including cache usage", async (t) => {
  const control = await fixture(t, "control", { usage: "priced" });
  const candidate = await fixture(t, "candidate", { usage: "priced", retry: true });
  const first = compare(plan, [control, candidate]);
  assert.equal(first.pairedUsage.pricedPairs, 1);
  assert.equal(first.pairedUsage.control.estimatedUsd, 0.5);
  assert.equal(first.pairedUsage.candidate.estimatedUsd, 0.75);
  assert.deepEqual(first.pairedUsage.candidate.tokens, { input: 300, output: 30, cacheRead: 60, cacheWrite: 15 });
  const partial = await fixture(t, "candidate", { usage: "partial" });
  const second = compare(plan, [control, partial]);
  assert.equal(second.pairedUsage.measuredPairs, 1);
  assert.equal(second.pairedUsage.pricedPairs, 0);
  assert.equal(second.rows[0].candidate.usage.priced, 1);
  assert.equal(second.pairedUsage.control.estimatedUsd, null);
  assert.equal(second.pairedUsage.candidate.estimatedUsd, null);
  const older = compare(plan, [control, await fixture(t, "candidate")]);
  assert.equal(older.pairedUsage.measuredPairs, 0);
  assert.equal(older.pairedUsage.candidate.tokens, null);
  assert.equal(older.terminalPairs, 1);
});

test("A stopped candidate has an observable cost and a paired counterexample", async (t) => {
  const control = await fixture(t, "control");
  const stopped = await fixture(t, "candidate", { stop: true, limits: { maxRepeatedToolErrors: 4 } });
  const report = compare({ ...plan, treatment: "stop", threshold: 4 }, [control, stopped]);
  assert.equal(compare(plan, [control, stopped]).matched, 0);
  assert.equal(report.pairedTotals.control.requests, 2);
  assert.equal(report.counts.candidate.failed, 1);
  assert.equal(report.controlOnly, 1);
  assert.equal(report.possiblePrematureStops, 1);
  assert.equal(report.rows[0].candidate.requests, 1);
});
test("Reject reused evidence and exclude unmatched base, goal, model or budget from paired comparisons", async (t) => {
  const control = await fixture(t, "control");
  assert.throws(() => compare(plan, [control, { ...control, arm: "candidate" }]));
  assert.throws(() => compare(plan, [control, control]));
  assert.throws(() => compare(plan, [{ ...control, digest: "0".repeat(64) }]));
  assert.throws(() => compare(plan, [{ ...control, pair: 2 }]));
  for (const change of [
    { base: "c".repeat(40) },
    { task: "Other task" },
    { model: "other" },
    { limits: { maxModelRequests: 17 } },
  ]) {
    const report = compare(plan, [control, await fixture(t, "candidate", change)]);
    assert.equal(report.matched, 0);
    assert.equal(report.rows[0].comparable, false);
  }
});

test("Count requests across attempts and expose only a flag for a diagnostic excerpt", async (t) => {
  const report = compare({ ...plan, treatment: "handoff" }, [
    await fixture(t, "control", { retry: true }),
    await fixture(t, "candidate", { retry: true, handoff: true }),
  ]);
  assert.equal(report.terminalPairs, 1);
  assert.equal(report.pairedTotals.candidate.requests, 3);
  assert.equal(report.rows[0].candidate.handoffSeen, true);
  assert.equal(report.rows[0].control.handoffSeen, false);
  assert.doesNotMatch(JSON.stringify(report), /Private/);
});

test("The optional snapshot flag cannot authorize a billed fixture", (t) => {
  const HOME = temp(t);
  assert.throws(
    () =>
      execFileSync(process.execPath, ["tests/quality-luna.mjs", "--snapshot", "/tmp/no-approval"], {
        stdio: "pipe",
        env: { HOME },
        timeout: 10000,
      }),
    /Explicit --use-luna required/,
  );
  assert.throws(
    () =>
      execFileSync(process.execPath, ["tests/quality-luna.mjs", "--use-luna", "--snapshot", "relative"], {
        stdio: "pipe",
        env: { HOME },
        timeout: 10000,
      }),
    /fresh absolute target/,
  );
});

test("A snapshot before the first worktree is incomplete, not a zero-cost outcome", async (t) => {
  const snapshot = join(temp(t), "snapshot");
  const { digest } = await snapshotState(temp(t), snapshot, "No workflow admitted");
  const report = compare(plan, [{ pair: 1, arm: "candidate", snapshot, digest }]);
  assert.equal(report.counts.candidate.incomplete, 1);
  assert.equal(report.rows[0].candidate.requests, null);
  assert.equal(report.matched, 0);
});

test("Distinguish cycle hints and operator idle warnings from identical-error guidance", async (t) => {
  const limits = { idleWarningMs: 15000 };
  const control = await fixture(t, "control", { limits });
  const candidate = await fixture(t, "candidate", { limits, alternating: true });
  const report = compare(plan, [control, candidate]);
  assert.equal(report.matched, 1);
  assert.equal(report.rows[0].candidate.cycleHintSeen, true);
  assert.equal(report.rows[0].candidate.idleWarningSeen, true);
  assert.equal(report.rows[0].candidate.hintSeen, false);
  assert.equal(report.rows[0].control.cycleHintSeen, false);
  assert.equal(report.rows[0].control.idleWarningSeen, false);
  assert.equal(report.rows[0].candidate.interventions, 0);
});

test("Automatic abort intents stay separate from manual interventions", async (t) => {
  const control = await fixture(t, "control");
  const candidate = await fixture(t, "candidate", { expire: true });
  const report = compare(plan, [control, candidate]);
  assert.equal(report.counts.candidate.failed, 1);
  assert.equal(report.pairedTotals.candidate.abortIntents, 1);
  assert.equal(report.pairedTotals.candidate.interventions, 0);
});
