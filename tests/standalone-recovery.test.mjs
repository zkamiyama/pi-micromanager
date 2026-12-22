import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { standaloneRecovery } from "../studio/standalone-recovery.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "standalone-records-"));
  const state = join(root, "state");
  mkdirSync(state, { mode: 0o700 });
  const open = (name) => {
    const project = join(root, name);
    mkdirSync(project, { recursive: true });
    return standaloneRecovery({ project, state });
  };
  const db = open("one");
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { db, state, open };
}

const key = JSON.stringify(["localGoal", null]);
const draft = (value, base = null) => ({ key, value, base });

test("A delayed autosave cannot undo a later edit or revive a cleared draft", (t) => {
  const { db } = fixture(t);
  const writer = randomUUID();
  const put = (serial, value) => db.write({ writer, serial, changes: [draft(value)] });
  const initial = put(1, "first");
  put(3, "latest");
  assert.throws(() => put(2, "old"), /changed/);
  assert.equal(db.read().records[0].value, "latest");
  put(5, null);
  assert.throws(() => put(4, "late"), /changed/);
  for (const base of [null, initial.revision]) {
    assert.throws(() => db.write({ writer: randomUUID(), serial: 1, changes: [draft("revived", base)] }), /changed/);
  }
  assert.equal(db.read().records[0].value, null);
});

test("Failed confirmations leave a concurrent draft and its pending ID untouched", (t) => {
  const { db } = fixture(t);
  const writer = randomUUID();
  const goal = JSON.stringify(["goal", null]);
  const quick = JSON.stringify(["quick"]);
  const value = { origin: null, goal: "reviewed", requestId: randomUUID(), expectedProfileVersion: "v" };
  const { revision: base } = db.write({ writer, serial: 1, changes: [
    { key: goal, value: value.goal, base: null }, { key: quick, value, base: null },
  ] });
  db.write({ writer: randomUUID(), serial: 1, changes: [{ key: goal, value: "keep", base }] });
  assert.throws(() => db.write({ writer, serial: 2, changes: [
    { key: quick, value: null, base }, { key: goal, value: null, base },
  ] }), /changed/);
  const { records } = db.read();
  assert.deepEqual(records.find((r) => r.key === quick).value, value);
  assert.equal(records.find((r) => r.key === goal).value, "keep");
});

test("Recovery records stay scoped to the original project and omit undeclared fields", (t) => {
  const { db, state, open } = fixture(t);
  const writer = randomUUID();
  db.write({ writer, serial: 1, changes: [draft("private text")] });
  assert.equal(statSync(join(state, "standalone-recovery.sqlite")).mode & 0o777, 0o600);
  const other = open("two");
  try {
    assert.deepEqual(other.read().records, []);
    other.write({ writer, serial: 2, changes: [draft("separate")] });
    const reject = (change) => assert.throws(() =>
      other.write({ writer, serial: 3, changes: [change] }), /Invalid recovery/);
    reject({ key: '["key"]', base: null, value: "not a draft" });
    reject({ key: '["quick"]', base: null, value: {
      requestId: randomUUID(), origin: null, expectedProfileVersion: "v", goal: "test", token: "omit",
    } });
    reject(draft("x".repeat(32001)));
    assert.equal(db.read().records[0].value, "private text");
    assert.equal(other.read().records[0].value, "separate");
  } finally { other.close(); }
});

test("An instruction reserves both editor fields and cannot consume a later timing edit", (t) => {
  const { db } = fixture(t);
  const entry = (kind, value, base = null, session = "session") =>
    ({ key: JSON.stringify([kind, "flow", "task", "run", session]), value, base });
  const pending = { requestId: randomUUID(), mode: "followUp", textHash: "a".repeat(64) };
  const writer = randomUUID();
  const changes = [entry("message", "totals"), entry("delivery", "followUp"),
    entry("instruction", pending)];
  const put = (changes) => db.write({ writer, serial: 1, changes });
  assert.throws(() => put([...changes.slice(0, 2), entry("instruction", pending, null, "other")]),
    /Invalid recovery/);
  assert.throws(() => put([entry("instruction", { ...pending, mode: "abort" })]), /Invalid recovery/);
  assert.deepEqual(db.read().records, []);
  const { revision } = put(changes);
  db.write({ writer: randomUUID(), serial: 1, changes: [entry("delivery", null, revision)] });
  const before = db.read();
  assert.throws(() => db.write({ writer, serial: 2, changes: [
    entry("message", null, revision), entry("delivery", "followUp", revision),
    entry("instruction", null, revision),
  ] }), /changed/);
  assert.deepEqual(db.read(), before);
});
