import assert from "node:assert/strict";
import test from "node:test";
import { questions } from "../dist/automation/report-projection.js";
import { act, compare, graph, held, original, review, snapshot } from "./helpers/owner-dag.mjs";

const decide = (g, decision) =>
  act(g, "resume_after_diagnosis", { amendmentId: "check", decision });

function options(g, maxAttempts = 2) {
  const s = snapshot(g);
  s.auto.config.maxAttempts = maxAttempts;
  return questions(s)[0].options.map((option) => option.id);
}

function diagnosis(verdict, spent) {
  const g = graph("qc_passed");
  g.definition.maxQcRounds = 2;
  return held(spent ? compare(g) : g, original, verdict);
}

test("all diagnosis decisions require the same current review, investigators and synthesis on reopen", () => {
  const faults = [
    (g) => g.tasks[original].attempts++,
    (g) => g.amendments[0].afterQcRunId = "earlier",
    (g) => g.tasks["synthesis-check"].parentTaskId = "child",
    (g) => g.tasks["synthesis-check"].spec.dependsOn = [],
    (g) => g.tasks["diag-check-audit"].status = "running",
    (g) => g.tasks["diag-check-audit"].parentTaskId = "child",
    (g) => g.tasks["diag-check-audit"].spec.dependsOn[0].taskId = "child",
  ];
  for (const verdict of ["pass", "fail", "inconclusive"]) {
    for (const spent of [false, true]) {
      const valid = diagnosis(verdict, spent);
      const allowed = [
        ...(verdict === "pass" ? ["accept_pass"] : spent ? ["close_failed"] : []),
        ...(spent ? [] : ["rework"]),
      ];
      assert.deepEqual(options(valid), allowed);
      for (const decision of allowed) {
        const next = decide(valid, decision);
        assert.equal(next.amendments[0].status, "completed");
        assert.equal(next.tasks[original].attempts, 1);
      }
      for (const fault of faults) {
        const g = structuredClone(valid);
        fault(g);
        const before = structuredClone(g);
        assert.deepEqual(options(g), [], String(fault));
        for (const decision of ["rework", "accept_pass", "close_failed"])
          assert.throws(() => decide(g, decision), { code: "invalid_transition" }, String(fault));
        assert.deepEqual(g, before);
      }
    }
  }
});

test("an unrelated or stale diagnosis cannot run on another intervention's held evidence", () => {
  const g = diagnosis("fail", false);
  const taskId = "diag-check-audit";
  g.tasks[taskId].status = "ready";
  g.tasks[taskId].attempts = 0;
  g.tasks["synthesis-check"].status = "blocked";
  g.tasks["synthesis-check"].attempts = 0;
  assert.equal(act(g, "start", { taskId }).tasks[taskId].status, "running");
  for (const patch of [{ agents: [] }, { afterQcRunId: "old" }, { status: "completed" }]) {
    const old = structuredClone(g);
    Object.assign(old.amendments[0], patch);
    assert.throws(() => act(old, "start", { taskId }), { code: "blocked" });
  }
});

test("an old ready flag cannot spend a QC round the owner has not granted", () => {
  const exhausted = review(graph("qc_passed"), original, "fail");
  const stale = structuredClone(exhausted);
  stale.tasks[original].status = "ready";
  assert.throws(() => act(stale, "start", { taskId: original }), { code: "budget_exhausted" });
  const allowed = act(exhausted, "extend_qc_budget", { taskId: original, maxRounds: 2, reason: "One retry" });
  assert.equal(act(allowed, "start", { taskId: original }).tasks[original].attempts, 2);
});

test("a result cannot advance an unrelated attempt, even when the pending snapshot matches", () => {
  const running = act(graph("qc_passed"), "start", { taskId: original });
  const proof = { taskId: original, headSha: "sha", criteriaRevision: 1 };
  const pending = act(running, "implementation_finished", { ...proof, testsPassed: true });
  pending.tasks[original].attempts++;
  assert.throws(() => act(pending, "qc_finalized", {
    ...proof, runId: "q", attempt: 1, verdict: "pass",
  }), { code: "stale_qc" });
});

test("an implementation requires a boolean test outcome before QC", () => {
  const running = act(graph("qc_passed"), "start", { taskId: original });
  for (const testsPassed of ["false", 1, null, undefined])
    assert.throws(() => act(running, "implementation_finished", {
      taskId: original, headSha: "sha", criteriaRevision: 0, testsPassed,
    }), { code: "invalid_evidence" });
});
