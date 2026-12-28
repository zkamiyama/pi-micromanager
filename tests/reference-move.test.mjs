import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Clarifications } from "../dist/security/clarification.js";
import { movedTarget, moveScope } from "../dist/runtime/reference-move.js";
import { referenceNote } from "../dist/automation/verification-issue.js";
import { digest } from "../dist/automation/quality.js";

const pixel = "tests/stage_c_pixel_layout_contract.cpp",
  target = "tests/stage_c_added_contract.cpp";
const before = `const s = readFileSync(new URL('../${pixel}', import.meta.url));\nassert.ok(s.length);`;
const after = before.replace(pixel, target);
test("Exactly one relative literal can move; the assertion, whitespace and every other reference are fixed", () => {
  assert.equal(movedTarget(before, after), target);
  for (const changed of [
    after + "\n",
    after.replace("s.length", "true"),
    before,
    after.replace("new URL", "new URI"),
    after.replace(target, "tests/../other_contract.cpp"),
    after.replace(target, "tests/engine_lifecycle_test_adapter.cpp"),
    after.replace(target, "tests/other.cpp"),
  ])
    assert.equal(movedTarget(before, changed), undefined);
  assert.equal(movedTarget(before + before, after + before), undefined);
  assert.equal(movedTarget(before + "\0", after + "\0"), undefined);
  const b = { projectId: "p", orchestraWorkspaceId: "o", workflowId: "w", taskId: "task" };
  for (const k of Object.keys(b)) assert.notEqual(moveScope({ ...b, [k]: "other" }, 3), moveScope(b, 3));
  assert.notEqual(moveScope(b, 4), moveScope(b, 3));
});

test("Consumed conflict identity binds a completed owner reply with its admitted input, not a proxy or a new answer", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`create table current_runs(key text primary key,outcome text); create table safety_inputs(run_key text,request_id text);
    insert into current_runs values('run','completed');`);
  const c = new Clarifications(db),
    file = "test/mm-a.test.mjs",
    q = { id: "question", category: "conflict", evidence: "read " + file };
  const answer = () => c.consumedConflict("run", q.id, file);
  c.draft("run", q);
  db.exec(`update owner_questions set parked=1,spent=1,answer='scoped'`);
  assert.equal(answer(), undefined);
  db.exec(`insert into safety_inputs values('run','mm:answer:question')`);
  const pin = answer();
  assert.equal(pin, digest(JSON.stringify([JSON.stringify(q), "scoped"])));
  for (const [column, value] of [
    ["source", "advisor"],
    ["spent", 0],
    ["parked", null],
    ["answer", null],
    ["body", JSON.stringify({ ...q, category: "missing" })],
  ]) {
    db.exec("begin");
    db.prepare("update owner_questions set " + column + "=?").run(value);
    assert.equal(answer(), undefined);
    db.exec("rollback");
  }
  assert.equal(c.consumedConflict("run", q.id, file + "2"), undefined);
  db.exec(`update owner_questions set answer='different'`);
  assert.notEqual(answer(), pin);
  db.exec(`update current_runs set outcome='uncertain'`);
  assert.equal(answer(), undefined);
});

test("Only exact, structured historical facts enter independent review and they are not QC credit", () => {
  const sha = "1".repeat(40),
    history = { generation: 4, ticket: digest("job"), manifest: digest("manifest"), sha };
  const details = JSON.stringify({ passed: true, reference: { review: digest("pin"), history } });
  assert.match(referenceNote(details, sha), /generation 4.*Not a current-generation receipt/);
  assert.doesNotMatch(referenceNote(details, "2".repeat(40)), /1\/1/);
  assert.doesNotMatch(referenceNote(details.replace(history.ticket, "untrusted"), sha), /untrusted|1\/1/);
  assert.equal(referenceNote("Prior regression failed at attempt 1", sha), "");
});
