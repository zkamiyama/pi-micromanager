import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { newWorkflow } from "../dist/core/workflow.js";
import { Supervision } from "../dist/automation/supervision.js";
import { questions } from "../dist/automation/report-projection.js";
import { act, at, compare, original, other, review } from "../tests/helpers/owner-dag.mjs";

const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "RecoveryChoices.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");
const cascade = { limit: 3, ceiling: 4, fingerprint: "a".repeat(64) };
const subject = "independent";

function graph(branch, ready, qc) {
  let g = compare(
    newWorkflow(
      {
        id: "publish",
        title: "Mixed branches",
        maxQcRounds: 4,
        maxParallelByRole: { implementer: 3, reviewer: 2, architect: 1, planner: 1 },
        tasks: [original, subject].map((id) => ({
          id,
          title: id,
          kind: "implementation",
          role: "implementer",
          dependsOn: [],
        })),
      },
      at,
    ),
    4,
  );
  function stop(taskId) {
    for (let n = 1; n <= 3; n++) {
      g = act(g, "start", { taskId, cascade });
      const proof = { taskId, testsPassed: qc, headSha: "a".repeat(40), criteriaRevision: n };
      g = act(g, "implementation_finished", proof);
      if (qc)
        g = act(g, "qc_finalized", {
          ...proof,
          attempt: n,
          runId: "qc-" + taskId + "-" + n,
          verdict: "fail",
        });
    }
  }
  if (ready) g = review(g, original, "pass");
  else stop(original);
  stop(other);
  if (["stopped", "authorized"].includes(branch)) {
    stop(subject);
    if (branch === "authorized")
      g = act(g, "resolve_cascade", { taskId: subject, decision: "continue" });
  } else {
    g = act(g, "start", { taskId: subject, cascade });
    if (qc)
      g = act(g, "implementation_finished", {
        taskId: subject,
        testsPassed: true,
        headSha: "c".repeat(40),
        criteriaRevision: 1,
      });
  }
  return g;
}

const seen = new Set();
for (const line of rows) {
  const [branch, control, choice, ...expected] = line.split(" ").map((x) => x.split(".").at(-1));
  for (const qc of [false, true]) {
    const key = [branch, control, choice, qc].join("/");
    assert(!seen.has(key), key);
    seen.add(key);
    const ready = choice === "true";
    const workflow = graph(branch, ready, qc);
    const record = {
      projectId: "p",
      orchestraWorkspaceId: "o",
      workflowId: workflow.definition.id,
      enabled: control === "active",
      settling: control === "settling",
      status: "Review alternatives",
      config: { maxAttempts: 4, workspaces: { [original]: "linked" } },
    };
    const parked = ["waiting", "queued", "stale"].includes(branch);
    const run = {
      workflowId: workflow.definition.id,
      taskId: subject,
      seat: qc ? "qc" : "implementer",
      runId: (qc ? "qc-" : "impl-") + subject + (branch === "stale" ? "-2" : "-1"),
      phase: "running",
      requestId: "auto:worker",
    };
    const host = new Supervision({
      store: { get: () => workflow },
      ledger: { get: () => record },
      supervisor: { status: (r) => r },
      permissions: {
        list: () =>
          control === "declined"
            ? [{ taskId: original, target: "linked", rejectedAtCurrentRevision: true }]
            : [],
      },
      agents: {
        listWorkflow: () => (parked ? [run] : []),
        hasUnsealedAutomatedRun: () => parked || record.settling,
      },
      durable: {
        usage: () => ({}),
        waiting: () => ({ id: "q", question: "Units?", criterion: 1 }),
        queued: () => branch !== "waiting",
      },
    });
    const state = await host.reportSnapshot("p", "o", workflow.definition.id);
    // Sealed checkout eligibility is an external input to this model.
    if (ready && state.comparisons) {
      const candidate = state.comparisons[0].candidates.find((x) => x.id === original);
      candidate.verified = true;
      candidate.blocked = undefined;
    }
    const posts = questions(state);
    const offered = (action, id) =>
      posts.some((p) => p.taskId === id && p.options.some((o) => o.id === action));
    assert.deepEqual(
      [
        offered("clarify", subject),
        offered("continue", subject),
        offered("resume", subject),
        offered("select/" + original, original),
        offered("continue", other),
      ],
      expected.map((x) => x === "true"),
      key,
    );
    assert.equal(
      posts.filter((p) => p.options.some((o) => o.id === "resume")).length,
      Number(expected[2] === "true"),
      key,
    );
  }
}
assert.equal(seen.size, 80);
console.log(seen.size + " mixed comparison, recovery and suspended input cases matched Lean");
