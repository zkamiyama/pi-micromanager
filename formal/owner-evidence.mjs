import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { observed } from "../tests/owner-evidence.mjs";

const expected = JSON.parse(execFileSync(
  "lean", ["-DwarningAsError=true", "--run", "OwnerEvidence.lean"],
  { cwd: new URL(".", import.meta.url), encoding: "utf8" },
));
assert.equal(expected.length, 12);
assert.deepEqual(observed, expected);
console.log(`PASS Home evidence consent: ${expected.length} Lean / Chromium observations`);
