import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { questions } from "../dist/automation/report-projection.js";
import { graph, act, compare, original, held, snapshot } from "../tests/helpers/owner-dag.mjs";

const cases = execFileSync("lean", ["-DwarningAsError=true", "--run", "HeldEvidence.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
}).trim().split("\n");
const decisions = ["accept_pass", "rework", "close_failed"];
const seen = new Set();
for (const row of cases) {
  const [scope, review, index, valid, offered] = row.split(" ");
  const key = [scope, review, index].join("/");
  assert(!seen.has(key), key);
  seen.add(key);
  const alternative = scope.split(".").at(-1);
  const verdict = review.split(".").at(-1);
  const base = graph("qc_passed");
  const g = held(alternative === "single" ? base : compare(base, alternative === "spent" ? 1 : 2), original, verdict);
  const t = g.tasks[original];
  const investigation = g.tasks["diag-check-audit"];
  const synthesis = g.tasks["synthesis-check"];
  if (!(index & 1)) t.attempts++;
  if (!(index & 2)) g.amendments[0].afterQcRunId = "stale";
  if (!(index & 4)) investigation.parentTaskId = "child";
  if (!(index & 8)) investigation.status = "running";
  if (!(index & 16)) synthesis.parentTaskId = "child";
  if (!(index & 32)) synthesis.status = "running";
  if (index & 64) t.qcBudget = t.qcRounds + 1;
  const state = snapshot(g);
  state.auto.config.maxAttempts = 2;
  if (!(index & 128)) state.diagnoses = [];
  const options = questions(state).flatMap(p => p.options.map(o => o.id));
  for (const [i, decision] of decisions.entries()) {
    const detail = key + " " + decision;
    assert.equal(options.includes(decision), !!(offered & (1 << i)), detail);
    const run = () => act(g, "resume_after_diagnosis", { amendmentId: "check", decision });
    if (!(valid & (1 << i))) {
      assert.throws(run, e => ["invalid_transition", "blocked", "budget_exhausted"].includes(e.code), detail);
    } else {
      const next = run();
      assert.equal(next.tasks[original].status, ["passed", "ready", "needs_human"][i], detail);
      assert.equal(next.tasks[original].attempts, t.attempts, detail);
      assert.equal(next.amendments[0].status, "completed", detail);
      assert.throws(() => act(next, "resume_after_diagnosis", { amendmentId: "check", decision }),
        { code: "invalid_transition" }, detail);
    }
  }
}
assert.equal(seen.size, 2304);
console.log("2304 held review states matched Lean for all three decisions and Home options");
