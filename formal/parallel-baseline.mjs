// Compare the real gate with all combinations of the previous receipt facts.
// Git ancestry and agent evidence are exercised by yolo-convergence.test.mjs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { priorIntegration } from "../dist/core/parallel.js";

const lines = execFileSync("lean", ["-DwarningAsError=true", "--run", "ParallelBaseline.lean"], {
  cwd: new URL(".", import.meta.url), encoding: "utf8",
}).trim().split("\n");
const sha = "a".repeat(40), merge = "b".repeat(40), other = "c".repeat(40);
const seen = new Set();
for (const line of lines) {
  const [index, result, expected] = line.split(" ");
  const key = index + "-" + result;
  assert(!seen.has(key), key);
  seen.add(key);
  const b = i => Boolean(+index & (1 << i));
  const source = {
    spec: { id: "parent", kind: b(5) ? "implementation" : "diagnosis" },
    status: b(6) ? "integrated" : "held",
    attempts: b(8) ? 1 : 2,
    lastQc: { attempt: 1, runId: "qc-parent-1", verdict: b(9) ? "pass" : "fail", headSha: sha },
  };
  const workflow = {
    tasks: {
      parent: source,
      child: { spec: { dependsOn: b(4) ? [{ taskId: "parent", gate: "integrated" }] : [] } },
    },
    contests: b(7) ? [] : [{ candidates: [{ id: "parent" }, { id: "alternative" }] }],
  };
  const receipt = {
    state: b(0) ? "completed" : "reserved",
    targetTaskId: b(1) ? "child" : "other",
    targetWorkspaceId: b(2) ? "workspace" : "elsewhere",
    branch: b(3) ? "feature" : "different",
    sourceTaskId: "parent",
    qcRunId: b(10) ? "qc-parent-1" : "qc-parent-2",
    sourceSha: b(11) ? sha : other,
    resultSha: [null, merge, merge, null][+result],
  };
  const head = [sha, merge, sha, other][+result];
  assert.equal(priorIntegration(workflow, "child", "workspace", "feature", head, receipt),
    expected.split(".").at(-1), line);
}
assert.equal(seen.size, 4096 * 4);
console.log(seen.size, "Lean / parallel integration receipt cases passed");
