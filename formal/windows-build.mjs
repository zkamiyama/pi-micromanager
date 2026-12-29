import {windowsAccess,probeDecision} from "../dist/core/verification-lane.js";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { trustedAdmission } from "../application/windows-trust.mjs";
import { stageCAccess } from "../dist/runtime/windows-tools.js";
import { permit } from "../application/windows-worker.mjs";
import { ticketFor, buildKey } from "../dist/security/windows-broker.js";
const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "WindowsBuild.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");
assert.equal(new Set(rows).size, 126);
const key = buildKey(
  { projectId: "p", orchestraWorkspaceId: "o", workflowId: "w", taskId: "t", generation: 7 },
  "a".repeat(64),
  "b".repeat(40),
);
for (const row of rows) {
  if (row.startsWith("lane ")) {
    const [,trusted,lane,cpu,expected]=row.split(" ");
    assert.equal(windowsAccess(JSON.parse(trusted),lane==="absent"?undefined:lane,JSON.parse(cpu)),expected);
    continue;
  }
  if (row.startsWith("probe ")) {
    const [,observation,held,expected]=row.split(" ");
    assert.equal(probeDecision(observation,JSON.parse(held)),expected);
    continue;
  }
  if (row.startsWith("cpu ")) {
    const [,trusted,writer,frozen,expected] = row.split(" ");
    assert.equal(stageCAccess(...[trusted,writer,frozen].map(x=>JSON.parse(x))), expected);
    continue;
  }
  if (row.startsWith("local ")) {
    const [a, b, c, d, e, f] = row
      .split(" ")
      .slice(1)
      .map((x) => JSON.parse(x));
    assert.equal(trustedAdmission(a, b, c, d, e), f);
    continue;
  }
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
console.log("96 Windows build admission 8 CPU profile and 22 verification lane cases passed");
