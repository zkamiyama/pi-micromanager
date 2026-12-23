import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { precedingFailure } from "../dist/automation/approval-rework.js";
import { internalRunId } from "../dist/core/identifiers.js";
import { integrationWaits } from "../roam/approval-status.ts";

const cases = execFileSync("lean", ["-DwarningAsError=true", "--run", "RoamApprovals.lean"], {
  cwd: new URL(".", import.meta.url), encoding: "utf8",
}).trim().split("\n");
const seen = new Set();
const id = "q".repeat(64);
const headSha = "a".repeat(40);
const runId = internalRunId("qc", id, 1);
for (const row of cases) {
  const fields = row.split(" ");
  const answer = fields.pop();
  assert.ok(answer === "true" || answer === "false", row);
  const key = fields.join("/");
  assert.ok(!seen.has(key), row);
  seen.add(key);
  const [kind, mask, started, old, next] = fields;
  const b = (i) => Boolean(Number(mask) & (1 << i));
  const attempts = Number(started);
  if (kind === "retry") {
    const task = {
      spec: { id: b(4) ? id : "other", kind: b(5) ? "implementation" : "synthesis" },
      attempts, status: b(6) ? "ready" : "held",
      lastQc: { verdict: b(7) ? "fail" : "pass", attempt: Number(old) },
    };
    const g = { definition: { id: "billing" }, tasks: { [id]: task } };
    const a = {
      state: b(0) ? "pending" : "stale", action: b(1) ? "git.commit" : "git.integrate",
      headSha: b(2) ? "pre-commit" : headSha, workflowId: b(3) ? "billing" : "other",
      taskId: id, runId: internalRunId("impl", id, Number(next)),
    };
    assert.equal(precedingFailure(g, a), answer === "true" ? task.lastQc : undefined, row);
  } else {
    assert.equal(kind, "wait");
    const source = { id, status: b(3) ? "passed" : "running", qc: { headSha, runId, verdict: "pass" } };
    const target = { id: "total", status: b(5) ? "ready" : "held", attempts,
      dependsOn: b(2) ? [id] : [], active: Number(b(7)) };
    const approvals = [{
      taskId: id, action: b(0) ? "git.integrate" : "git.commit", headSha, runId: b(4) ? runId : "old",
      target: JSON.stringify([b(1) ? "total" : "other", "workspace", "b".repeat(40), "branch"]),
    }];
    if (b(6)) approvals.push({ taskId: "total", action: "git.commit" });
    const result = integrationWaits([source, target], approvals, [{ taskId: "total", live: b(8) }]);
    assert.deepEqual([...result], answer === "true" ? [["total", [id]]] : [], row);
  }
}
assert.equal(seen.size, 256 * 27 + 512 * 2);
console.log("Roam rework and integration approval:", seen.size, "Lean cases");
