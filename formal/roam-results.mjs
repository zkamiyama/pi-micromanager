import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { internalRunId } from "../dist/core/identifiers.js";
import { recoveryRunId } from "../dist/automation/report-recovery.js";
import { verifiedCompletion } from "../studio/roam-home.mjs";

const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "RoamResults.lean"], {
  cwd: new URL(".", import.meta.url), encoding: "utf8",
}).trim().split("\n");

// Use a maximal task name, a recovered reviewer and both Git object formats.
const task = "a".repeat(64);
const first = { taskId: task, runId: internalRunId("qc", task, 2), headSha: "a".repeat(40) };
const second = { taskId: "tax", runId: recoveryRunId(internalRunId("qc", "tax", 1)), headSha: "b".repeat(64) };
const runs = {
  sealed: { phase: "sealed" },
  running: { phase: "running" },
  waiting: { phase: "running", inputState: "waiting" },
  queued: { phase: "running", inputState: "queued" },
  stopping: { phase: "running", abortRequested: 1 },
  unsealed: { phase: "settled" },
};
const seen = new Set();
let shown = 0;
for (const row of rows) {
  const parts = row.split(" ");
  const expected = parts.pop();
  assert.ok(expected === "true" || expected === "false", row);
  const key = parts.join("/");
  assert.ok(!seen.has(key), key);
  seen.add(key);
  const [kind, name, value, generation] = parts;
  const post = { kind: "complete", id: "c".repeat(64), revision: 1, generation: 1,
    options: [], results: [{ ...first }, { ...second }] };
  const data = { home: { posts: [post] }, runs: [] };
  const [a, b] = post.results.map(({ taskId, headSha, runId }, i) => ({
    id: taskId, active: 0, status: i ? "integrated" : "passed", qc: { runId, headSha, verdict: "pass" },
  }));
  const investigation = { id: "audit", qcEligible: false, status: "done" };
  const flow = { scheduling: "paused", revision: 1, generation: 1, steps: [a, b, investigation], approvals: [] };
  if (kind === "guard") {
    const phase = name.split(".").at(-1);
    assert.ok(Object.hasOwn(runs, phase), row);
    data.runs = [{ taskId: b.id, runId: b.qc.runId, ...runs[phase] }];
    post.results.reverse();
    if (value & 1) flow.scheduling = "running";
    if (value & 2) post.kind = "paused";
    if (value & 4) data.home.reconciling = true;
    if (value & 8) data.starting = true;
    if (value & 16) data.settling = true;
    if (value & 32) a.active = 1;
    if (value & 64) flow.approvals.push({ taskId: a.id });
    if (value & 128) investigation.status = "blocked";
  } else {
    assert.equal(kind, "proof", row);
    post.revision = Number(value);
    post.generation = Number(generation);
    const result = post.results[1];
    switch (name) {
      case "normal": break;
      case "reverse": post.results.reverse(); break;
      case "empty": flow.steps = []; post.results = []; break;
      case "missing": post.results.pop(); break;
      case "duplicate": post.results[1] = { ...first }; break;
      case "extra": post.results.push({ ...second }); break;
      case "otherStep": result.taskId = "shipping"; break;
      case "oldRun": result.runId = internalRunId("qc", "tax", 1); break;
      case "oldCommit": result.headSha = "d".repeat(64); break;
      case "held": b.status = "held"; break;
      case "failed": b.qc.verdict = "fail"; break;
      case "badCommit": result.headSha = b.qc.headSha = "bad"; break;
      case "badRun": result.runId = b.qc.runId = ""; break;
      case "badPost": post.id = "bad"; break;
      case "twoPosts": data.home.posts.push({ ...post }); break;
      case "missingResults": delete post.results; break;
      default: assert.fail(row);
    }
  }
  const actual = verifiedCompletion(flow, data);
  assert.equal(actual, expected === "true", row);
  if (actual) shown++;
}
assert.equal(seen.size, 256 * 6 + 16 * 9);
assert.equal(shown, 3);
console.log(seen.size, "Roam completion and evidence cases matched Lean");
