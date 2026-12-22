// Generate whole action sequences in Lean and drive the production reducer.
// JS only maps actions and observes the resulting state. Rejected transitions
// must be atomic, and cancelling cannot repurpose an old task identity.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { newWorkflow, applyAction } from "../dist/core/workflow.js";
const lines = execFileSync(
  "lean",
  ["-DwarningAsError=true", "--run", "UserComparison.lean"],
  {
    cwd: new URL(".", import.meta.url),
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  },
)
  .trim()
  .split("\n")
  .map((line) => line.split(" "))
  .sort((a, b) => a[0].split("/").length - b[0].split("/").length);
assert.equal(lines.length, 4680);
const ready = (id, dependsOn = []) => ({
  id,
  title: id,
  kind: "implementation",
  role: "implementer",
  dependsOn,
});
const ids = ["a", "x".repeat(58), "x".repeat(59), "x".repeat(64)];
const states = new Map();
for (const id of ids) {
  states.set(
    id,
    newWorkflow(
      {
        id: "compare",
        title: "Find the right approach",
        maxQcRounds: 3,
        maxParallelByRole: {
          implementer: 2,
          reviewer: 1,
          planner: 1,
          architect: 1,
        },
        tasks: [ready(id), ready("after", [{ taskId: id, gate: "qc_passed" }])],
      },
      "0",
    ),
  );
}
let checks = 0;
for (const [path, allowed, n, left, right, held] of lines) {
  const parts = path.split("/"),
    event = parts.pop();
  for (const id of ids) {
    const key = [id, ...parts].join("/");
    const g = states.get(key);
    assert(g, key);
    const alt = g.contests?.[0]?.candidates[1]?.id ?? "missing";
    const subject = {
      source: "home",
      target: id,
      reason: "Review the implementation.",
    };
    const a = {
      two: {
        ...subject,
        type: "compare_future",
        approaches: ["sort", "scan"],
        attemptLimit: 3,
      },
      three: {
        ...subject,
        type: "compare_future",
        approaches: ["sort", "scan", "hash"],
        attemptLimit: 3,
      },
      cancel: { ...subject, type: "cancel_comparison" },
      start: { type: "start", taskId: id },
      startOther: { type: "start", taskId: alt },
      intervene: {
        type: "request_intervention",
        targetTaskId: id,
        interventionId: "hold-" + g.revision,
        instruction: "Check edge cases",
        afterQcRunId: "next",
      },
      release: {
        type: "cancel_amendment",
        amendmentId: g.amendments.at(-1)?.id ?? "missing",
      },
      adopt: {
        ...subject,
        type: "adopt_future",
        winner: id,
        runId: "unreviewed",
        headSha: "a".repeat(40),
      },
      downstream: { type: "start", taskId: "after" },
    }[event];
    assert(a, event);
    const untouched = JSON.stringify(g);
    const note =
      "ID length " + id.length + ", shortest failing sequence: " + path;
    let result, reason;
    try {
      result = applyAction(g, a, "1");
    } catch (error) {
      reason = error.message;
    }
    assert.equal(JSON.stringify(g), untouched, note);
    assert.equal(
      !!result,
      allowed === "true",
      note + " (" + (reason || "accepted") + ")",
    );
    const out = result ?? g;
    const candidates = out.contests?.[0]?.candidates;
    assert.equal(out.tasks.after.status, "blocked", note);
    assert.equal(out.revision, g.revision + Number(!!result), note);
    assert.equal(Object.keys(out.tasks).length, Number(n) + 1, note);
    assert.equal(candidates?.length ?? 1, Number(n), note);
    assert.equal(out.tasks[id].attempts, Number(left === "true"), note);
    assert.equal(
      candidates?.slice(1).some((x) => out.tasks[x.id].attempts > 0) ?? false,
      right === "true",
      note,
    );
    assert.equal(
      out.amendments.some((x) => x.status === "planning"),
      held === "true",
      note,
    );
    for (const retired of out.retiredTaskIds ?? [])
      assert(!Object.hasOwn(out.tasks, retired), note);
    if (result) states.set(key + "/" + event, result);
    checks++;
  }
}
console.log(
  "Owner comparison / intervention: " +
    lines.length +
    " traces, " +
    checks +
    " reducer checks",
);
