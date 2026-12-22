import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { overviewRows } from "../packages/renderer/overview.js";
import * as view from "../packages/renderer/workspace-state.js";
import { normalizeStep } from "../studio/profiles.mjs";

const rows = execFileSync("lean", ["--run", "UserViews.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");
assert.equal(rows.length, 132);
for (const row of rows) {
  const [command, a, b, c, d, e, f] = row.split(" ");
  switch (command) {
    case "selection": {
      const task = { workflow: { definition: { id: "shared" } } };
      const scopes = new Map([
        ["0/shared", { project: "0" }],
        ["1/shared", { project: "1" }],
      ]);
      const projects = ["0", "1"].map((id) => ({
        id,
        tasks: id === b && c === "true" ? [task] : [],
      }));
      const choices = view.availableWorkflows(scopes, projects, a);
      assert.deepEqual(
        choices.map((s) => s.project),
        d === "true" ? [a] : [],
        row,
      );
      break;
    }
    case "status": {
      const taskId = "edit",
        runId = "active";
      const run = {
        taskId,
        runId,
        seat: "implementer",
        phase: a === "true" ? "running" : "sealed",
      };
      const post = {
        taskId,
        runId: d === "true" ? runId : "other",
        kind: "clarification",
        inputId: "one",
        question: "Which version?",
      };
      const workflow = {
        definition: { id: "w", title: "try" },
        retiredTaskIds: b === "true" ? [taskId] : [],
        tasks: {
          [taskId]: {
            spec: { id: taskId, kind: "implementation" },
            status: "running",
          },
        },
      };
      const data = {
        workflow,
        runs: [run],
        home: { posts: Array.from({ length: +c }, () => ({ ...post })) },
      };
      const { active, questions } = view.workflowActivity(data);
      assert.deepEqual(
        [active.length, questions.length],
        [Number(e === "true"), +f],
        row,
      );
      const rows = overviewRows([{ id: "p", tasks: [data] }], { project: "p" });
      for (const summary of [rows.projects[0], rows.workflows[0]])
        assert.deepEqual(
          [summary.running, summary.waiting],
          [Number(e === "true"), +f],
          row,
        );
      assert.equal(rows.agents.length, active.length, row);
      break;
    }
    case "event":
      assert.equal(view.activityBadge(a) !== "routine", b === "true", row);
      break;
    case "field": {
      const length = Number(b);
      const text =
        "🧑".repeat(Math.floor(length / 2)) + "文".repeat(length % 2);
      assert.equal(view.excess(text, +a), +c, row);
      break;
    }
    case "criteria": {
      const values = Array.from(
        { length: +a },
        (_, i) => String(i) + "x".repeat(+b - 1),
      );
      const valid = c === "true";
      const step = {
        title: "Check",
        requirements: "Test",
        constraints: "Local",
        nonGoals: "Other",
        criteria: values,
      };
      if (valid) assert.doesNotThrow(() => normalizeStep(step), row);
      else assert.throws(() => normalizeStep(step), row);
      assert.equal(view.criteriaIssue(values.join("\n")) === null, valid, row);
      break;
    }
    default:
      throw Error(row);
  }
}
console.log(
  rows.length + " Lean / workspace status, history and input cases passed",
);
