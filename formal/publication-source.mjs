import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { publicationSource } from "../dist/core/future-plan.js";
import { finalMergeShas } from "../dist/automation/final-sources.js";
import { PermissionLedger } from "../dist/automation/permissions.js";

const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "PublicationSource.lean"], {
  cwd: new URL(".", import.meta.url), encoding: "utf8",
}).trim().split("\n");

// Keep the SHA, run, destination and approval ID fixed while varying the
// restored workflow facts. No Git or publication command is dispatched.
const sha = "a".repeat(40), runId = "qc-build-1";
const publication = { remote: "origin", baseBranch: "main", draft: true };
const target = { repository: "test/example", sourceBranch: "feature", pushUrl: "https://github.com/test/example.git" };
const workflow = {
  definition: { permissions: { actions: { "git.push": "ask" } } },
  tasks: { build: {
    spec: { id: "build", kind: "implementation" }, status: "passed", attempts: 1,
    lastQc: { runId, headSha: sha, attempt: 1, verdict: "pass" }, cascade: { limit: 3 },
  } },
  amendments: [],
};
const task = workflow.tasks.build;
const ledger = new PermissionLedger(":memory:", { get: () => workflow }, { get: () => ({ config: { publication } }) });
const request = () => ledger.ensure("p", "o", "w", "build", "git.push", runId, sha, publication, target);
const approval = request().approval;
const decide = () => ledger.decide("p", "o", approval.id, "approved", "w");
const seen = new Set();
try {
  for (const row of rows) {
    const [state, index, accepted, final] = row.split(" ");
    const key = state + "-" + index;
    assert(!seen.has(key), key);
    seen.add(key);
    const bit = i => Boolean(+index & (1 << i));
    task.status = state.split(".").at(-1);
    task.spec.kind = bit(0) ? "implementation" : "diagnosis";
    workflow.contests = bit(1) ? [{ target: "build", candidates: [{ id: "build" }] }] : [];
    task.attempts = bit(2) ? 1 : 0;
    task.lastQc.attempt = bit(3) ? task.attempts : task.attempts + 1;
    task.lastQc.verdict = bit(4) ? "pass" : "fail";
    workflow.amendments = (bit(5) ? ["completed", "cancelled"] : ["completed"])
      .map(status => ({ targetTaskId: "build", status, afterQcRunId: runId }));
    assert.equal(publicationSource(workflow, task), accepted === "true", row);
    if (accepted === "true") {
      assert.equal(request().approval.id, approval.id, row);
      assert.equal(decide().state, "approved", row);
    } else {
      assert.throws(request, /QC-passed/, row);
      assert.throws(decide, /no longer matches/, row);
    }
    const edge = { taskId: "build", gate: bit(6) ? "qc_passed" : "qc_finalized" };
    const sources = () => finalMergeShas(workflow, { spec: { dependsOn: [edge] } });
    if (final === "true") assert.deepEqual(sources(), [sha], row);
    else assert.throws(sources, /Final integration/, row);
  }
} finally { ledger.close(); }
assert.equal(seen.size, 3 * 128);
console.log(seen.size, "Lean / final integration and publication permission cases passed");
