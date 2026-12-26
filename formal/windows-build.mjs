import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { permit } from "../application/windows-worker.mjs";
import { ticketFor, buildKey } from "../dist/security/windows-broker.js";
const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "WindowsBuild.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");
assert.equal(new Set(rows).size, 64);
const key = buildKey(
  { projectId: "p", orchestraWorkspaceId: "o", workflowId: "w", taskId: "t", generation: 7 },
  "a".repeat(64),
  "b".repeat(40),
);
for (const row of rows) {
  const [ticket, source, generation, reviewed, fresh, used, expected] = row
    .split(" ")
    .map((s) => JSON.parse(s));
  const approval = {
    ticket: ticket ? ticketFor(key) : "0".repeat(64),
    sha: source ? key.sha : "c".repeat(40),
    generation: generation ? 7 : 8,
    reviewed,
    expiresAt: fresh ? 101 : 100,
  };
  assert.equal(permit(key, approval, used, 100), expected);
}
console.log("64 Windows build admission cases passed");
