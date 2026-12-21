import { test } from "node:test";
import assert from "node:assert/strict";
import { validatedInput } from "../dist/security/clarification.js";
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
  db.questions.answer(k2, "other", "Look again", "supervisor");
  db.questions.take(k2, "other");
  db.finish(k2, "completed");
  assert.deepEqual(db.questions.decisions([k2]), []);
});
