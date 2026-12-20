// Opt-in paid acceptance. The only permission covers one synthetic commit on a temporary repository.
import { workspace } from "../studio/workspace.mjs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
if (!process.argv.includes("--use-luna"))
  throw Error("Explicit --use-luna required");
const d = mkdtempSync(join(tmpdir(), "quality-luna-"));
const project = "fixture",
  workflowId = "wk-check-0";
const cfg = {
  projects: {},
  state: d + "/state",
  newProjectRoot: d + "/projects",
  modelAuthFile: join(homedir(), ".pi/agent/auth.json"),
  models: [{ provider: "openai", model: "gpt-6-luna" }],
  defaults: {
    roles: { implementer: { effort: "low" }, qc: { effort: "low" } },
    ...(process.env.MM_LEAN_ROOT
      ? {
          proof: {
            file: "Identity.lean",
            theorem: "inc_strict",
            statement: "∀ n : Nat, n < n + 1",
          },
        }
      : {}),
  },
};
let w;
try {
  w = await workspace(cfg, () => {});
  const step = {
    title: "Implement increment",
    requirements:
      "Export named inc(n) from inc.mjs returning n+1. Test the initial missing export with a failing assertion before importing it. If a Lean obligation is specified write Identity.lean with theorem inc_strict : ∀ n : Nat, n < n + 1 := by intro n; exact Nat.lt_succ_self n",
    constraints: "No dependencies. Test zero and a negative integer.",
    nonGoals: "No other operations.",
    criteria: ["inc(0) returns 1.", "inc(-2) returns -1."],
    after: [],
  };
  const {
    results: [r],
  } = await w.execute("launch", {
    batch: "check",
    tasks: [
      {
        project,
        create: true,
        goal: "Implement increment for small integers",
        steps: [step],
      },
    ],
  });
  assert.ok(r.started, r.error);
  let prev = "",
    granted = false,
    t;
  for (let n = 0; n < 190; n++) {
    await new Promise((f) => setTimeout(f, 1000));
    t = (await w.execute("overview", {})).projects[0].tasks[0];
    const a = t.approvals.find((a) => a.state === "pending");
    const txt = [
      t.status,
      t.workflow.tasks["step-1"].status,
      t.runs.map((r) => r.phase),
      t.history.filter((h) => h.kind === "tool_started").at(-1)?.text,
      a?.action,
    ].join(" / ");
    if (prev !== txt) console.log(txt.slice(0, 300));
    prev = txt;
    if (a) {
      if (
        granted ||
        a.action !== "git.commit" ||
        a.taskId !== "step-1" ||
        a.headSha !== "pre-commit" ||
        a.workflowId !== workflowId
      )
        break;
      granted = true;
      await w.execute("auto.permission.decide", {
        project,
        workflowId,
        approvalId: a.id,
        decision: "approved",
      });
    }
    if (!t.enabled || t.workflow.tasks["step-1"].status === "passed") break;
  }
  console.log(
    t.history
      .filter((h) => h.kind === "message_completed" || h.kind === "error")
      .map((h) => h.text.slice(-160))
      .slice(-6),
  );
  const view = await w.execute("inspect", {
    project,
    workflowId,
    taskId: "step-1",
  });
  console.log(
    view.runs.map((x) => [
      x.id,
      x.red?.slice(0, 12),
      x.action?.verdict,
      x.evidence?.text.slice(0, 470),
    ]),
  );
  assert.ok(view.runs.some((x) => x.red));
  assert.ok(view.runs.some((x) => x.report?.checks?.length === 3));
  const stats = await w.execute("metrics", {});
  assert.deepEqual(
    stats.rows.map((r) => [r.attempts, r.green, r.reviews, r.passed]),
    [[1, 1, 1, 1]],
  );
  assert.ok(
    view.runs.every(
      (x) => x.verification?.passed && x.contract?.instructions && x.prompt,
    ),
  );
  await w.close();
  w = await workspace(cfg, () => {});
  const restored = await w.execute("inspect", {
    project,
    workflowId,
    taskId: "step-1",
  });
  assert.deepEqual(restored.runs, view.runs);
  assert.equal(t.workflow.tasks["step-1"].status, "passed");
  assert.equal(t.runs.filter((r) => r.phase === "sealed").length, 2);
  console.log(
    "PASS real TDD, commit and independent QC",
    process.env.MM_LEAN_ROOT ? "with Lean" : "",
  );
} finally {
  await w?.close();
  rmSync(d, { force: true, recursive: true });
}
