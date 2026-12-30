import { test } from "node:test";
import assert from "node:assert/strict";
import { impact } from "../dist/core/clarification.js";
import { boundedInput, boundedOwnerReply, validatedInput } from "../dist/security/clarification.js";
import { publicText } from "../dist/automation/public-evidence.js";
import {
  RunSafetyLedger,
  DEFAULT_LIMITS,
} from "../dist/security/run-safety.js";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
const request = {
  category: "ambiguous",
  question: "Unit?",
  impact: "timeout",
  alternative: "seconds",
  criterion: 1,
};
test("evidence comes from observed tools, not self-reported investigation", () => {
  const seen = new Set(["read README.md"]);
  assert.throws(() => validatedInput(request, new Set(), 1));
  for (const bad of [
    { criterion: 2 },
    { category: "pass" },
    { question: "Bearer abc" },
    { impact: "" },
    { alternative: "auth.json" },
  ])
    assert.throws(() => validatedInput({ ...request, ...bad }, seen, 1));
  const q = validatedInput({ ...request, evidence: "invented" }, seen, 1);
  assert.equal(q.evidence, "read README.md");
});
test("Technical wording survives clarification screening without exempting the surrounding reply", () => {
  const question = "Which tokenizer reads the task-scheduler export?";
  const answer = "Use tokenizer.ts for the secretary's files.";
  assert.equal(validatedInput({ ...request, question }, new Set(["read tokenizer.ts"]), 1).question, question);
  assert.equal(boundedInput(answer), answer);
  assert.equal(boundedOwnerReply(answer), answer);
  for (const suffix of [" refreshToken=hidden", " sk-abcdefgh", " client_secret: hidden"]) {
    assert.throws(() => boundedInput(answer + suffix));
    assert.equal(boundedOwnerReply(answer + suffix), answer + suffix);
  }
});

test("private owner answers accept URLs, revisions, paths and technical vocabulary without public screening", () => {
  const revision = "ab12cd34".repeat(5);
  const url = "https://github.com/example/renderer/tree/release/main/modules/imaging/integration";
  for (const answer of [
    "_tmp/mm/wb2/evidence/qualification.md", url, revision, "字".repeat(700),
    "Read the authorization header documentation", "Check the token count, not the password length",
    `C:\\packages\\renderer\\imaging\\reference-data ${url} at ${revision}`,
    "  参照先: " + url + "\n比較版は未確認。  ",
  ]) assert.equal(boundedOwnerReply(answer), answer.trim());
  for (const value of [url, revision, "token count", "api_key documentation"]) {
    assert.equal(publicText(value), "[withheld]");
    assert.throws(() => boundedInput(value));
  }
  for (const invalid of [null, "  ", "字".repeat(701), " [withheld] ", "a\0b", "\ud800"])
    assert.throws(() => boundedOwnerReply(invalid), /not sent/i);
});

test("an answered question holds no capacity and can be consumed only once with the original budget", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mm-input-"));
  const db = new RunSafetyLedger(join(dir, "safety.db"));
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const k = "a".repeat(64),
    q = validatedInput(request, new Set(["read README"]), 1);
  db.reserve(k, "fixture", DEFAULT_LIMITS, Date.now());
  db.consume(k, "model");
  db.questions.draft(k, q);
  db.questions.park(k);
  assert.throws(() => db.consume(k, "tool"));
  assert.throws(() => db.questions.answer("b".repeat(64), q.id, "yes"));
  db.questions.answer(k, q.id, "seconds");
  assert.equal(db.occupied(), 0);
  db.questions.take(k, q.id);
  assert.equal(db.occupied(), 1);
  assert.equal(db.get(k).requests, 1);
  assert.ok(db.inputs(k).includes("mm:answer:" + q.id));
  assert.throws(() => db.questions.take(k, q.id));
  assert.deepEqual(db.questions.decisions([k]), []);
  db.finish(k, "completed");
  assert.deepEqual(db.questions.decisions(["b".repeat(64)]), []);
  assert.deepEqual(
    db.questions.decisions([k]).map((row) => ({ ...row })),
    [{ question: "Unit?", answer: "seconds", criterion: 1 }],
  );
  const k2 = "c".repeat(64);
  db.reserve(k2, "fixture", DEFAULT_LIMITS, Date.now());
  db.questions.draft(k2, { ...q, id: "other" });
  db.questions.park(k2);
  assert.throws(() => db.questions.answer(k2, "other", "_tmp/mm/wb2/evidence/qualification.md", "supervisor"));
  db.questions.answer(k2, "other", "Look again", "supervisor");
  db.questions.take(k2, "other");
  db.finish(k2, "completed");
  assert.deepEqual(db.questions.decisions([k2]), []);
});

test("downstream impact counts shared descendants once with a single dependency scan", () => {
  let reads = 0;
  const task = (...ids) => ({
    spec: {
      get dependsOn() {
        reads++;
        return ids.map((taskId) => ({ taskId }));
      },
    },
  });
  const graph = {
    join: task("a", "b"),
    last: task("join", "root"),
    other: task(),
    b: task("root"),
    a: task("root"),
    root: task(),
  };
  assert.equal(impact(graph, "root"), 4);
  assert.equal(reads, Object.keys(graph).length);
  assert.equal(impact(graph, "a"), 2);
  assert.equal(impact(graph, "other"), 0);
  assert.equal(impact(graph, "last"), 0);
});
