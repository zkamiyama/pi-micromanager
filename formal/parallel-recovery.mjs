import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { newWorkflow } from "../dist/core/workflow.js";
import { planNext } from "../dist/automation/engine.js";
import { questions } from "../dist/automation/report-projection.js";
import { act, at, compare, original, other } from "../tests/helpers/owner-dag.mjs";

const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "ParallelRecovery.lean"], {
  cwd: new URL(".", import.meta.url), encoding: "utf8",
}).trim().split("\n");
const actions = {rethink: "rethink", reuse: "continue", refreshQC: "reset-qc", refreshBoth: "reset-all"};

function stoppedPair(comparison, budget) {
  const ceiling = budget === "noAttempt" ? 3 : 4;
  const policy = {limit: 3, ceiling, fingerprint: "a".repeat(64)};
  const tasks = comparison ? [original] : [original, other];
  let g = newWorkflow({
    id: "pair", title: "Two stopped branches", maxQcRounds: budget === "noReview" ? 3 : 4,
    maxParallelByRole: {implementer: 2, reviewer: 2, architect: 1, planner: 1},
    tasks: tasks.map(id => ({id, title: id, kind: "implementation", role: "implementer", dependsOn: []})),
  }, at);
  if (comparison) g = compare(g, ceiling);
  for (const taskId of [original, other]) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const evidence = {taskId, headSha: "a".repeat(40), criteriaRevision: attempt};
      g = act(g, "start", {taskId, cascade: policy});
      g = act(g, "implementation_finished", {...evidence, testsPassed: true});
      g = act(g, "qc_finalized", {...evidence, attempt, runId: "qc-" + taskId + "-" + attempt, verdict: "fail"});
    }
  }
  const config = {maxAttempts: ceiling, workspaces: {[original]: "left", [other]: "right"}};
  return {g, config, policy};
}

const seen = new Set();
for (const comparison of [true, false]) {
  const graphs = new Map();
  for (const row of rows) {
    const [choice, budget, control, permit, start] = row.split(" ").map(s => s.split(".").at(-1));
    if (!graphs.has(budget)) graphs.set(budget, stoppedPair(comparison, budget));
    const {g, config, policy} = graphs.get(budget);
    for (const [taskId, peer] of [[original, other], [other, original]]) {
      for (const rethink of [false, true]) {
        const key = [comparison, taskId, rethink, choice, budget, control].join("/");
        assert(!seen.has(key), key);
        seen.add(key);
        let graph = rethink ? act(g, "resolve_cascade", {taskId: peer, decision: "rethink"}) : g;
        const stopped = graph.tasks[peer];
        if (choice !== "defer") {
          const decide = () => act(graph, "resolve_cascade", {taskId, decision: actions[choice]});
          if (choice === "rethink" || permit === "true") graph = decide();
          else assert.throws(decide, {code: "budget_exhausted"}, key);
        }
        const state = {
          workflow: graph, approvals: [], canExtend: control !== "settling" && control !== "active",
          auto: {config, enabled: control === "active", status: control === "denied"
            ? "Implementation permission denied for " + taskId : "Cascade exhausted for " + peer},
        };
        const starts = questions(state).filter(p => p.options.some(o => o.id === "resume"));
        assert.deepEqual(starts.map(p => p.taskId), start === "true" ? [taskId] : [], key);
        assert.deepEqual(graph.tasks[peer], stopped, key);
        const next = planNext(graph, [], config);
        assert.deepEqual(next, permit === "true" ? {action: "start", taskId} : undefined, key);
        if (start === "true") {
          const started = act(graph, "start", {taskId, cascade: policy});
          assert.equal(started.tasks[taskId].attempts, 4, key);
          assert.deepEqual(started.tasks[peer], stopped, key);
        }
      }
    }
  }
}
assert.equal(seen.size, 480);
console.log(seen.size + " parallel retry and Home restart cases matched Lean");
