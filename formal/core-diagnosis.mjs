import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { questions } from "../dist/automation/report-projection.js";
import { applyAction } from "../dist/core/workflow.js";
import { graph, at, original, held, snapshot } from "../tests/helpers/owner-dag.mjs";

const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "CoreDiagnosis.lean"], {
  cwd: new URL(".", import.meta.url), encoding: "utf8",
}).trim().split("\n");
const seen = new Set();
for (const row of rows) for (const cascade of [false, true]) {
  const [label, cap, bits, valid, offered] = row.split(" ");
  // Only an unpinned host may lower its cap below the three spent attempts.
  if (cascade && Number(cap) < 3) continue;
  const key = [label, cap, bits, cascade].join("/");
  assert(!seen.has(key), key);
  seen.add(key);
  const g = held(graph("qc_finalized"), original, label.split(".").at(-1));
  // A saved review after two host-check failures and one completed QC.
  const t = g.tasks[original];
  if (cascade) t.cascade = { fingerprint: "a".repeat(64), limit: 3, ceiling: Number(cap) };
  t.attempts = 3;
  t.lastQc.attempt = bits & 1 ? 3 : 2;
  t.lastQc.runId = "qc-editor-3";
  g.amendments[0].afterQcRunId = bits & 2 ? t.lastQc.runId : "stale";
  if (!(bits & 4)) g.tasks["diag-check-audit"].status = "running";
  if (bits & 16) t.qcBudget = 2;
  const state = snapshot(g);
  state.auto.config.maxAttempts = Number(cap);
  if (!(bits & 8)) state.diagnoses = [];
  const options = questions(state).flatMap((post) => post.options.map((o) => o.id));
  for (const [i, decision] of ["accept_pass", "rework", "close_failed"].entries()) {
    const action = () => applyAction(g, { type: "resume_after_diagnosis", amendmentId: "check", decision },
      at, cascade ? undefined : Number(cap));
    assert.equal(options.includes(decision), !!(offered & (1 << i)), key + decision);
    if (!(valid & (1 << i))) {
      assert.throws(action, (e) => ["invalid_transition", "budget_exhausted"].includes(e.code), key + decision);
      continue;
    }
    const next = action();
    assert.equal(next.tasks[original].attempts, 3, key);
    assert.equal(next.amendments[0].resolution, decision, key);
    if (decision === "close_failed") {
      assert.equal(next.tasks[original].status, "needs_human", key);
      assert.equal(next.tasks.child.status, "blocked", key);
    }
  }
}
assert.equal(seen.size, 480);
console.log("480 diagnosis cases matched Lean for pinned and host-supplied limits");
