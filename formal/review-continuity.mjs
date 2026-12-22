import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { observed } from "../tests/review-continuity.mjs";

const expected = JSON.parse(execFileSync(
  "lean", ["-DwarningAsError=true", "--run", "ReviewContinuity.lean"],
  { cwd: new URL(".", import.meta.url), encoding: "utf8" },
));
assert.equal(expected.length, 5);
assert.deepEqual(observed, expected);
console.log("PASS Lean / Chromium shared answer controls and dispatches");
