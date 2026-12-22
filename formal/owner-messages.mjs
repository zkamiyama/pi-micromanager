import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  commandOutcome,
  messageTarget,
  workflowActivity,
} from "../packages/renderer/workspace-state.js";
import { searchWorkspace } from "../studio/evidence.mjs";
import { evidenceFor } from "../studio/supervision.mjs";

const lines = execFileSync(
  "lean",
  ["-DwarningAsError=true", "--run", "OwnerMessages.lean"],
  {
    cwd: new URL(".", import.meta.url),
    encoding: "utf8",
  },
)
  .trim()
  .split("\n");
const expected = { reply: 8, target: 256, share: 72 };
const observed = new Set();
const hosts = (mask) =>
  new Map([
    [
      "alpha",
      {
        search: () =>
          [0, 1, 2]
            .filter((i) => mask & (1 << i))
            .map((i) => ({
              kind: "qc",
              runId: "run-" + i,
              summary: "example " + i,
              at: String(i),
            })),
      },
    ],
  ]);
for (const line of lines) {
  const [kind, a, b, c] = line.split(" ");
  const key = [kind, a, kind === "target" ? "" : b].join("/");
  assert.ok(!observed.has(key), line);
  observed.add(key);
  expected[kind]--;
  if (kind === "reply") {
    const status = a.split(".").at(-1);
    const requestId = b === "1" ? "current" : "other";
    assert.equal(
      commandOutcome("current", { requestId, status }),
      c.split(".").at(-1),
      line,
    );
  } else if (kind === "target") {
    const run = {
      taskId: "work",
      runId: "one",
      phase: a & 1 ? "running" : "settled",
      sessionId: a & 2 ? "session" : null,
      inputState: a & 32 ? "queued" : a & 128 ? "waiting" : undefined,
      abortRequested: (a & 64) ? 1 : 0,
    };
    const item = {
      workflow: { retiredTaskIds: a & 8 ? ["work"] : [] },
      runs: [run, { ...run, taskId: "other", runId: "other" }],
      home: { posts: a & 4 ? [{ ...run, kind: "clarification" }] : [] },
    };
    const { active, paused } = workflowActivity(item);
    const state = active.includes(run) ? "working"
      : run.phase !== "running" || item.workflow.retiredTaskIds.length ? "inactive"
      : paused.get(run.runId);
    assert.equal(state, c.split(".").at(-1), line);
    if (a & 16) item.runs.push({ ...run, runId: "second" });
    assert.equal(
      messageTarget(item, "work"),
      b === "true" ? run : undefined,
      line,
    );
  } else {
    assert.equal(kind, "share");
    const query = "example";
    const seen =
      a === "8"
        ? undefined
        : searchWorkspace(hosts(a), { query }).evidenceDigest;
    const deliver = () => evidenceFor(hosts(b), query, seen);
    if (c === "true")
      assert.deepEqual(
        deliver(),
        searchWorkspace(hosts(b), { query }).excerpt,
        line,
      );
    else assert.throws(deliver, /evidence/i, line);
  }
}
assert.deepEqual(expected, { reply: 0, target: 0, share: 0 });
console.log(
  observed.size,
  "Lean / command receipts, active targets and reviewed excerpts matched",
);
