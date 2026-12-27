import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { resumeGate } from "../dist/runtime/generation-checkpoint.js";
const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "ModelContinuation.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");
assert.equal(new Set(rows).size, 32);
for (const row of rows) {
  const [scope, shutdown, verified, spent, block, result] = row.split(" ").map((s) => JSON.parse(s));
  assert.equal(resumeGate(scope, shutdown, verified, spent, block), result);
}
console.log("32 interrupted-generation admission cases passed");
