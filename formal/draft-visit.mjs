import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { draftStore } from "../studio/drafts.mjs";
import { observeVisits } from "../tests/draft-visit.mjs";

const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "DraftVisit.lean"], {
  cwd: new URL(".", import.meta.url), encoding: "utf8",
}).trim().split("\n");
const expected = rows.splice(0, 4).map(line => {
  const [event, project, open, focused] = line.split(" ");
  return [event, project, open === "true", focused === "true"];
});
assert.deepEqual(expected.map(row => row[0]), ["close", "reopen", "remove", "review"]);
assert.deepEqual(await observeVisits(), expected);

const state = mkdtempSync(join(tmpdir(), "mm-draft-visit-"));
const open = () => draftStore({ state, projects: {} }, () => true);
let db = open();
try {
  const { retentionVersion } = db.execute("drafts.settings", {
    days: 7, reviewed: [], retentionVersion: db.execute("drafts.list", {}).retentionVersion,
  });
  for (const next of [false, true]) {
    const key = "step/alpha/wk-test/step-1";
    const text = "  Keep spaces\nLine 2  ";
    const write = version => db.execute("drafts.put", {
      key, version, retentionVersion, value: { next, text, revision: 1, runId: "writer" },
    }).version;
    const old = write(null);
    const version = write(old);
    db.close();
    db = open();
    assert.equal(rows.length, 128);
    for (const [index, line] of rows.entries()) {
      const [kind, mask, ok] = line.split(" ");
      assert.equal(kind, "send");
      assert.equal(+mask, index);
      const draftVersion = mask & 32 ? version : old;
      const input = {
        draftVersion,
        project: mask & 1 ? "alpha" : "bravo",
        workflowId: mask & 2 ? "wk-test" : "wk-other",
        taskId: mask & 4 ? "step-1" : "step-2",
        text: mask & 8 ? text : text.trim(),
        action: (!!(mask & 16) === next) ? "followUp" : "steer",
        requestId: mask & 64 ? draftVersion : crypto.randomUUID(),
      };
      assert.equal(db.matchesMessage(input), ok === "true", line);
      assert.equal(db.matchesMessage(input), ok === "true", "retry " + line);
    }
    db.retire(key, version);
    assert.equal(db.matchesMessage({
      project: "alpha", workflowId: "wk-test", taskId: "step-1",
      text, action: next ? "followUp" : "steer", requestId: version, draftVersion: version,
    }), false);
    // The same instruction can predate an opt-in. Its earlier identity
    // remains mandatory after reopening the saved edit.
    const deliveryId = crypto.randomUUID();
    const saved = db.execute("drafts.put", { key, version: null, retentionVersion,
      value: { text, next, deliveryId, revision: 1, runId: "writer" } });
    const request = { project: "alpha", workflowId: "wk-test", taskId: "step-1",
      text, action: next ? "followUp" : "steer", draftVersion: saved.version };
    assert.equal(db.matchesMessage({ ...request, requestId: deliveryId }), true);
    assert.equal(db.matchesMessage({ ...request, requestId: saved.version }), false);
    db.retire(key, saved.version);
  }
} finally {
  db.close();
  rmSync(state, { recursive: true, force: true });
}
console.log("PASS Lean / Chromium: 4 draft visits. Lean / SQLite: 256 saved-message cases and 2 retirements.");
