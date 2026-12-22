import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { currentInputRun, currentWorkerRun } from "../dist/automation/engine.js";
import { digest } from "../dist/automation/quality.js";
import { recoveryRunId } from "../dist/automation/report-recovery.js";
import { act, graph, original as taskId } from "../tests/helpers/owner-dag.mjs";

const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "RoamIntervention.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
}).trim().split("\n");

function live(step, role, index) {
  const bit = n => Boolean(index & (1 << n));
  const g = graph("qc_passed");
  const task = g.tasks[taskId];
  task.status = { writing: "running", reviewing: "awaiting_qc", held: "held" }[step];
  task.attempts = 2;
  if (step === "reviewing") task.pendingWork = { attempt: 2, criteriaRevision: 0, headSha: "a".repeat(40) };
  if (!bit(5)) g.contests = [{ candidates: [{ id: taskId }], winner: { id: "other" } }];
  if (bit(6)) g.amendments = [{ targetTaskId: taskId, status: "activated" }];
  const attempt = bit(4) ? 2 : 1;
  const review = "qc-" + taskId + "-" + attempt;
  const runId = { writer: "impl-" + taskId + "-" + attempt, reviewer: review, replacement: recoveryRunId(review) }[role];
  const workflowId = bit(0) ? g.definition.id : "another";
  const scope = ["project", "workspace", workflowId, runId];
  const run = {
    projectId: scope[0], orchestraWorkspaceId: scope[1], workflowId, taskId, runId,
    seat: role === "writer" ? "implementer" : "qc",
    sessionId: bit(7) ? "durable:" + digest(JSON.stringify(scope)) : "another-session",
    phase: bit(1) ? "running" : "settled",
    requestId: bit(2) ? "auto:worker" : "manual",
    abortRequested: Number(bit(3)),
  };
  return [Boolean(currentWorkerRun(g, run)), currentInputRun(g, run)];
}

function plan(passed, limit, first) {
  let g = graph("qc_passed");
  const cascade = { limit: 3, ceiling: 4, fingerprint: "a".repeat(64) };
  g.definition.maxQcRounds = 4;
  const check = testsPassed => {
    g = act(g, "implementation_finished", { taskId, testsPassed, headSha: "a".repeat(40), criteriaRevision: 0 });
  };
  if (limit) for (let n = 0; n < 2; n++) {
    g = act(g, "start", { taskId, cascade });
    check(false);
  }
  g = act(g, "start", { taskId, cascade });
  g = act(g, "request_intervention", {
    interventionId: "check", targetTaskId: taskId, afterQcRunId: "next", instruction: "Investigate",
  });
  const arm = () => {
    g = act(g, "plan_intervention", {
      interventionId: "check", rationale: "Review",
      agents: [{ id: "read", title: "Check", role: "reviewer", model: "review" }],
    });
  };
  if (first) arm();
  check(passed);
  if (!first) arm();
  assert.equal(g.tasks.child.status, "blocked");
  assert.equal(g.tasks[taskId].attempts, limit ? 3 : 1);
  assert.equal(g.tasks[taskId].qcRounds, 0);
  assert.equal(g.amendments[0].afterQcRunId, "next");
  return [g.tasks[taskId].status, g.amendments[0].status === "armed"];
}

const seen = new Set();
for (const row of rows) {
  const [kind, a, b, c, d, e] = row.split(" ").map(x => x.split(".").at(-1));
  const key = [kind, a, b, c].join("/");
  assert(!seen.has(key), row);
  seen.add(key);
  if (kind === "live") {
    assert.deepEqual(live(a, b, Number(c)), [d === "true", e === "true"], row);
  } else {
    assert.equal(kind, "plan");
    const expected = { ready: "ready", waitingForQC: "awaiting_qc", stopped: "needs_human" }[d];
    assert.deepEqual(plan(a === "true", b === "true", c === "true"), [expected, e === "true"], row);
  }
}
assert.equal(seen.size, 2312);
console.log("2304 live control and clarification cases and 8 planner arrival orders matched Lean");
