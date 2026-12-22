import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { evidenceExcerpt, searchWorkspace } from "../studio/evidence.mjs";
import { reviewedHints, usesHomeTranscript } from "../studio/home-session.mjs";
import { knowledgeOperation } from "../studio/roam-knowledge.mjs";
import { digest } from "../dist/automation/quality.js";

const rows = execFileSync("lean", ["--run", "UserMemory.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");
const selected = (mask) => [0, 1, 2].filter((i) => Number(mask) & (1 << i));
// Give the abstract row IDs stable note identities. Studio accepts unbound
// legacy requests too. A Roam project goal always binds a preview, even [].
const hints = (mask) => selected(mask).map((id) => ({
  text: "Note " + id, updatedAt: "2026-01-01", pinned: false,
}));
const project = "example";
const revision = digest(project);
let bound = 0, searches = 0;
for (const row of rows) {
  const [kind, a, b, c] = row.split(" ");
  if (kind === "purpose") {
    assert.equal(usesHomeTranscript(a, b === "true"), c === "true", row);
  } else if (kind === "notes") {
    const preview = a === "8" ? undefined : digest(JSON.stringify(selected(a)));
    assert.equal(reviewedHints(selected(b), preview), c === "true", row);
    if (preview !== undefined) {
      const engine = {
        execute(op, input) {
          assert.equal(op, "memory.preview");
          assert.deepEqual(input, { project, revision, text: "question", bind: true });
          return { search: "keyword", hints: hints(a), memoryDigest: digest(JSON.stringify(hints(a))) };
        },
      };
      const shown = await knowledgeOperation(engine, "knowledge.preview", { project, revision, text: "question" });
      assert.deepEqual(shown.hints, hints(a), row);
      assert.equal(reviewedHints(hints(b), shown.memoryDigest), c === "true", row);
      bound++;
    }
  } else {
    assert.equal(kind, "excerpt");
    const values = Array.from(
      { length: 8 },
      (_, i) => (Number(a) & (1 << i) ? "Match " : "Other ") + i,
    );
    const checks = values.map((v, i) => ({
      id: i,
      verdict: "fail",
      file: i % 2 ? v : "file",
      line: 1,
      evidence: i % 2 ? "example" : v,
    }));
    const [result] = evidenceExcerpt([{ checks, failures: values }], "match");
    assert.equal(result.checks.map((r) => r.id).join(","), b, row);
    assert.equal(
      result.failures.map((v) => values.indexOf(v)).join(","),
      c,
      row,
    );
    // Drive Studio's cross-project lookup, through the same excerpt and
    // projection that the Roam owner reviews. The client cannot pick fields.
    const hosts = new Map([["other", { search: () => [{ checks, failures: values }] }]]);
    const engine = {
      execute(op, input) {
        if (op === "overview")
          return { projects: [{ id: project }], profiles: { [project]: { routing: digest(project) } } };
        assert.equal(op, "evidence.search");
        assert.deepEqual(input, { query: "match" });
        return searchWorkspace(hosts, input);
      },
    };
    const { excerpt: [shown] } = await knowledgeOperation(engine, "knowledge.search", { project, query: "match" });
    assert.equal(shown.project, "other", row);
    assert.equal(shown.checks.map((item) => item.id).join(","), b, row);
    assert.equal(shown.failures.map((v) => values.indexOf(v)).join(","), c, row);
    searches++;
  }
}
assert.equal(new Set(rows).size, 338);
assert.equal(bound, 64);
assert.equal(searches, 256);
console.log("PASS Roam against Lean memory cases", { bound, searches });
console.log(
  rows.length,
  "Lean / Home transcript, memory and evidence cases passed",
);
