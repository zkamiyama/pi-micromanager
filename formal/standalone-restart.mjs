import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { standaloneRecovery } from "../studio/standalone-recovery.mjs";
import { QuickLaunchLedger, quickProfileVersion } from "../dist/automation/quick-launch.js";

const { traces, races, ...expected } = JSON.parse(execFileSync(
  "lean", ["-DwarningAsError=true", "--run", "StandaloneRestart.lean"],
  { cwd: new URL(".", import.meta.url), encoding: "utf8" },
));

// Reserve through the production ledger. Keep one request ID, profile and
// normalized goal per trace. A reopen after the second event drops all handles.
const setup = JSON.parse(readFileSync(new URL("../examples/trial.one-command.json", import.meta.url)));
const directory = mkdtempSync(join(tmpdir(), "standalone-restart-"));
const file = join(directory, "quick.sqlite");
const seen = new Set();
let db = new QuickLaunchLedger(file);
try {
  for (const trace of traces) {
    const path = trace.map((step) => step.event).join("/");
    assert.equal(trace.length, 4);
    assert(!seen.has(path), path);
    seen.add(path);
    const scope = ["test", "editor-" + seen.size];
    const id = crypto.randomUUID();
    const version = quickProfileVersion(db.saveProfile(...scope, setup));
    const find = () => db.find(...scope, id);
    for (const [i, { event, phase, admitted }] of trace.entries()) {
      const before = find();
      if (i === 2) {
        db.close();
        db = new QuickLaunchLedger(file);
        assert.deepEqual(find(), before, path);
      }
      if (event === "send") {
        const receipt = db.begin(...scope, "  recover this  ", id, version);
        assert.equal(receipt.goal, "recover this", path);
        assert.deepEqual(receipt, before ?? find(), path);
      } else if (event === "obsolete") {
        assert.throws(() => db.begin(...scope, "recover this", id, "stale"), /settings changed/, path);
        assert.deepEqual(find(), before, path);
      } else if (event === "stop") {
        if (before?.phase === "reserved")
          db.phase(...scope, id, "needs_attention", "Stopped before a model call");
      } else assert.equal(event, "lookup", path);
      const after = find();
      assert.equal(after?.phase ?? "absent", phase, path);
      assert.equal(!before && !!after, admitted, path);
      assert.deepEqual(db.list(...scope), after ? [after] : [], path);
    }
  }
  assert.equal(seen.size, 256);
} finally {
  db.close();
  rmSync(directory, { recursive: true, force: true });
}
console.log(seen.size + " Lean / SQLite quick reservation histories with restart passed");

// A launch atomically saves the current goal and request. Reopen before
// trying to commit an older tab's copy, checking for partial writes as well.
assert.equal(races.length, 4);
for (const { draftChanged, reservationChanged, sent } of races) {
  const state = mkdtempSync(join(tmpdir(), "standalone-edits-"));
  const project = mkdtempSync(join(tmpdir(), "standalone-project-"));
  let store = standaloneRecovery({ state, project });
  try {
    const goal = JSON.stringify(["goal", null]);
    const quick = JSON.stringify(["quick"]);
    const attempt = () => ({
      goal: "recover this", origin: null,
      requestId: crypto.randomUUID(), expectedProfileVersion: "profile",
    });
    const commit = (changes) => store.write({ writer: crypto.randomUUID(), serial: 1, changes });
    const { revision: base } = commit([{ key: goal, value: "recover this", base: null }]);
    if (draftChanged) commit([{ key: goal, value: "newer text", base }]);
    if (reservationChanged) commit([{ key: quick, value: attempt(), base: null }]);
    const current = store.read();
    store.close();
    store = standaloneRecovery({ state, project });
    const value = attempt();
    const save = () => commit([
      { key: goal, value: value.goal, base }, { key: quick, value, base: null },
    ]);
    if (sent) {
      const { revision } = save();
      const { records } = store.read();
      assert.equal(records.length, 2);
      assert(records.every((r) => r.revision === revision));
      assert.deepEqual(records.find((r) => r.key === quick)?.value, value);
    } else {
      assert.throws(save, /Recovery record changed/);
      assert.deepEqual(store.read(), current);
    }
  } finally {
    store.close();
    rmSync(project, { recursive: true, force: true });
    rmSync(state, { recursive: true, force: true });
  }
}
console.log(races.length + " Lean / SQLite cross-tab reservation cases passed");

const { observed } = await import("../tests/standalone-restart.mjs");
assert.equal(expected.drafts.length, 9);
assert.equal(expected.launches.length, 6);
assert.deepEqual(observed, expected);
console.log("PASS Lean / Chromium draft and Quick Start recovery across browser restarts");
