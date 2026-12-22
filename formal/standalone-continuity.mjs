import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { observed } from "../tests/standalone-continuity.mjs";

const expected = JSON.parse(execFileSync(
  "lean", ["-DwarningAsError=true", "--run", "StandaloneContinuity.lean"],
  { cwd: new URL(".", import.meta.url), encoding: "utf8" },
));
assert.equal(expected.arrivals.length, 4);
assert.equal(expected.visits.length, 6);
assert.equal(expected.quick.length, 3);
assert.deepEqual(observed, expected);
console.log("PASS Lean / Chromium standalone navigation and quick launch recovery");
