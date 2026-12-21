import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import {
  mayReplace,
  mayAnswer,
  mayComplete,
} from "../dist/core/report-routing.js";

const rows = execFileSync("lean", ["--run", "ReportRouting.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");

const samples = [0, 1, Number.MAX_SAFE_INTEGER];
function number(s) {
  const n = Number(s);
  assert.ok(samples.includes(n) && String(n) === s, "Invalid sample: " + s);
  return n;
}
const version = (r, g) => ({ revision: number(r), generation: number(g) });
function bool(s) {
  assert.ok(s === "true" || s === "false", "Invalid boolean: " + s);
  return s === "true";
}

const counts = { replace: 0, answer: 0, complete: 0 };
const seen = new Set();
for (const line of rows) {
  const fields = line.split(" ");
  const expected = bool(fields.pop());
  const key = fields.join(" ");
  assert.ok(!seen.has(key), "Duplicate Lean example: " + key);
  seen.add(key);
  const [kind, a, b, c, d, ...flags] = fields;
  switch (kind) {
    case "replace": {
      assert.equal(flags.length, 0);
      const previous = a === "-" && b === "-" ? undefined : version(a, b);
      assert.equal(mayReplace(previous, version(c, d)), expected, line);
      break;
    }
    case "answer":
      assert.equal(flags.length, 4);
      assert.equal(
        mayAnswer(version(a, b), version(c, d), ...flags.map(bool)),
        expected,
        line,
      );
      break;
    case "complete":
      assert.equal(flags.length, 0);
      assert.equal(
        mayComplete(number(a), number(b), bool(c), bool(d)),
        expected,
        line,
      );
      break;
    default:
      throw Error("Unexpected Lean output: " + line);
  }
  counts[kind]++;
}
assert.deepEqual(counts, { replace: 90, answer: 1296, complete: 36 });
console.log(rows.length + " Lean / TypeScript report routing cases passed");
