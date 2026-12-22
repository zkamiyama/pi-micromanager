import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { evidenceExcerpt } from "../studio/evidence.mjs";
import { reviewedHints, usesHomeTranscript } from "../studio/home-session.mjs";
import { digest } from "../dist/automation/quality.js";

const rows = execFileSync("lean", ["--run", "UserMemory.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");
const selected = (mask) => [0, 1, 2].filter((i) => Number(mask) & (1 << i));
for (const row of rows) {
  const [kind, a, b, c] = row.split(" ");
  if (kind === "purpose") {
    assert.equal(usesHomeTranscript(a, b === "true"), c === "true", row);
  } else if (kind === "notes") {
    const preview = a === "8" ? undefined : digest(JSON.stringify(selected(a)));
    assert.equal(reviewedHints(selected(b), preview), c === "true", row);
  } else {
    assert.equal(kind, "excerpt");
    const values = Array.from(
      { length: 8 },
      (_, i) => (Number(a) & (1 << i) ? "Match " : "Other ") + i,
    );
    const checks = values.map((v, i) => ({
      file: i % 2 ? v : "file",
      evidence: i % 2 ? "example" : v,
      id: i,
    }));
    const [result] = evidenceExcerpt([{ checks, failures: values }], "match");
    assert.equal(result.checks.map((r) => r.id).join(","), b, row);
    assert.equal(
      result.failures.map((v) => values.indexOf(v)).join(","),
      c,
      row,
    );
  }
}
assert.equal(new Set(rows).size, 338);
console.log(
  rows.length,
  "Lean / Home transcript, memory and evidence cases passed",
);
