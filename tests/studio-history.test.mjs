import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { workspace } from "../studio/workspace.mjs";

test("Studio quality history covers all sealed runs and identifies missing outcomes", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "studio-history-"));
  const project = join(dir, "app");
  const state = join(dir, "state");
  const data = join(state, "host-app");
  const projectId = createHash("sha256")
    .update(project)
    .digest("hex")
    .slice(0, 16);
  execFileSync("/usr/bin/git", ["init", "-q", "-b", "main", project]);
  const config = {
    projects: { app: project },
    state,
    models: [{ provider: "faux", model: "faux-1" }],
  };
  const open = () => workspace(config, () => {});
  let host = await open();
  t.after(async () => {
    await host.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const metrics = async () => (await host.execute("metrics", {})).rows;
  assert.deepEqual(await metrics(), []);
  const agents = new AgentRegistry(join(data, "agents.sqlite"));
  const ledger = new AutopilotLedger(join(data, "autopilot.sqlite"));
  const version = "a".repeat(64);
  const older = "b".repeat(64);
  const headSha = "c".repeat(40);
  let index = 0;
  function record(kind, outcome, options = {}) {
    const seat = kind === "implementation" ? "implementer" : "qc";
    const n = ++index;
    const session = "session-" + n;
    const run = {
      projectId,
      orchestraWorkspaceId: "main",
      workspaceId: "worker",
      workflowId: "flow-" + n,
      taskId: "step",
      runId: seat + "-1",
      seat,
      requestId: "auto:" + n,
      ...options.scope,
    };
    agents.reserve(run);
    const binding = agents.assign(run, session);
    if (!options.noLaunch)
      ledger.recordLaunch({
        ...run,
        kind,
        headSha,
        model: config.models[0],
        prompt: "private input",
        contract: options.legacy
          ? undefined
          : { version: options.version ?? version },
      });
    agents.update(binding, "settled");
    if (options.unsealed) return;
    const action =
      seat === "implementer"
        ? {
            type: "implementation_finished",
            taskId: run.taskId,
            testsPassed: outcome,
            headSha,
          }
        : {
            type: "qc_finalized",
            taskId: run.taskId,
            runId: run.runId,
            headSha,
            verdict: outcome,
          };
    if (!options.noTransition)
      ledger.prepareTransition(
        options.stale ? { ...binding, sessionId: "other" } : binding,
        kind,
        action,
        "private evidence",
      );
    const evidence = options.noEvidence
      ? { ref: "missing" }
      : ledger.sealEvidence(binding, kind, "private evidence");
    agents.seal(
      run.projectId,
      run.orchestraWorkspaceId,
      session,
      options.mismatch ? "stale" : evidence.ref,
    );
  }
  try {
    record("implementation", false, { version: older });
    record("qc", "inconclusive", { version: older });
    for (let i = 0; i < 205; i++) record("implementation", i !== 1);
    assert.equal(agents.list(projectId, "main", "all").length, 200);
    const rows = await metrics();
    assert.equal(rows.find((r) => r.version === version)?.attempts, 205);
    assert.equal(rows.find((r) => r.version === older)?.reviews, 1);
    record("implementation", true, { mismatch: true });
    record("implementation", true, { noTransition: true });
    record("qc", "inconclusive");
    record("qc", "fail");
    record("qc", "pass");
    record("qc", "pass", { stale: true });
    record("qc", "pass", { noEvidence: true });
    record("implementation", "true");
    record("qc", "pass", { noLaunch: true });
    record("implementation", true, { legacy: true });
    record("diagnosis", "pass", { legacy: true });
    record("qc", "pass", { scope: { projectId: "other" } });
    record("qc", "pass", { scope: { orchestraWorkspaceId: "other" } });
    record("qc", "pass", { unsealed: true });
  } finally {
    ledger.close();
    agents.close();
  }
  const rows = await metrics();
  assert.equal(rows.length, 3);
  assert.deepEqual(
    rows.find((r) => r.version === version),
    {
      project: "app",
      version,
      attempts: 208,
      green: 204,
      missingTests: 3,
      reviews: 5,
      passed: 1,
      inconclusive: 1,
      missingReviews: 2,
    },
  );
  assert.deepEqual(
    rows.find((r) => r.version === older),
    {
      project: "app",
      version: older,
      attempts: 1,
      green: 0,
      missingTests: 0,
      reviews: 1,
      passed: 0,
      inconclusive: 1,
      missingReviews: 0,
    },
  );
  const unknown = rows.find((r) => r.version === null);
  assert.equal(unknown.attempts, 1);
  assert.equal(unknown.reviews, 1);
  assert.doesNotMatch(JSON.stringify(rows), /private|session-/);
  await host.close();
  host = await open();
  assert.deepEqual(await metrics(), rows);
});
