import assert from "node:assert/strict";
import test from "node:test";
import { overviewRows } from "../packages/renderer/overview.js";

const step = (id, status, attempts = 1, verdict) => ({
  spec: { id, title: "Step " + id, kind: "implementation" },
  status,
  attempts,
  ...(verdict && {
    lastQc: {
      attempt: attempts,
      verdict,
      runId: "qc-" + id,
      headSha: "sha-" + id,
    },
  }),
});
const dag = (id, ...steps) => ({
  workflow: {
    definition: { id, title: "Goal " + id },
    tasks: Object.fromEntries(steps.map((s) => [s.spec.id, s])),
    amendments: [],
  },
  approvals: [],
  runs: [],
});
const empty = { projects: [], workflows: [], qc: [], agents: [] };

test("Only current host rows contribute to project summaries and scoped details", () => {
  const first = dag(
    "one",
    step("build", "integrated", 1, "pass"),
    step("review", "awaiting_qc"),
    step("wait", "blocked", 0),
    step("limit", "needs_human", 3, "fail"),
    step("pause", "held", 1, "pass"),
    { ...step("audit", "done"), spec: { id: "audit", kind: "diagnosis" } },
  );
  first.status = "Waiting for owner";
  first.approvals = ["pending", "stale", "approved", "rejected"].map(
    (state) => ({ state, target: "private details" }),
  );
  first.runs = ["reserved", "running", "sealed", "settled", "failed"].map(
    (phase) => ({
      taskId: "review",
      seat: "qc",
      phase,
      latestText: "private details",
    }),
  );
  const projects = [
    { id: "alpha", tasks: [first, dag("two", step("build", "ready", 0))] },
    { id: "beta", tasks: [dag("one", step("other", "ready", 0))] },
    { id: "new", tasks: [] },
  ];
  const source = structuredClone(projects);
  const rows = overviewRows(projects, { project: "alpha" });
  assert.deepEqual(rows.projects, [
    {
      project: "alpha",
      workflows: 2,
      total: 7,
      done: 2,
      running: 1,
      waiting: 0,
      queued: 0,
      stopping: 0,
      pending: 1,
      blocked: 3,
    },
    {
      project: "beta",
      workflows: 1,
      total: 1,
      done: 0,
      running: 0,
      waiting: 0,
      queued: 0,
      stopping: 0,
      pending: 0,
      blocked: 0,
    },
    {
      project: "new",
      workflows: 0,
      total: 0,
      done: 0,
      running: 0,
      waiting: 0,
      queued: 0,
      stopping: 0,
      pending: 0,
      blocked: 0,
    },
  ]);
  assert.equal(rows.workflows[1].status, null);
  assert.equal(rows.qc.length, 6);
  assert.equal(JSON.stringify(rows).includes("private details"), false);
  const scoped = overviewRows(projects, {
    project: "alpha",
    workflowId: "one",
  });
  assert.deepEqual(scoped.projects, [
    { ...rows.projects[0], workflows: 1, total: 6 },
  ]);
  assert.deepEqual(scoped.workflows, [
    {
      project: "alpha",
      workflowId: "one",
      title: "Goal one",
      total: 6,
      done: 2,
      running: 1,
      waiting: 0,
      queued: 0,
      stopping: 0,
      pending: 1,
      blocked: 3,
      status: "Waiting for owner",
    },
  ]);
  assert.deepEqual(scoped.agents, [
    {
      project: "alpha",
      workflowId: "one",
      taskId: "review",
      seat: "qc",
      phase: "running",
    },
  ]);
  assert.deepEqual(
    scoped.qc.map(({ taskId, attempt, verdict }) => [taskId, attempt, verdict]),
    [
      ["build", 1, "pass"],
      ["review", 1, null],
      ["wait", 0, null],
      ["limit", 3, "fail"],
      ["pause", 1, "pass"],
    ],
  );
  assert.deepEqual(overviewRows(projects, {}), {
    ...empty,
    projects: rows.projects,
  });
  assert.deepEqual(overviewRows(projects, { workflowId: "one" }), empty);
  assert.deepEqual(
    overviewRows(projects, { project: "alpha", workflowId: "lost" }),
    empty,
  );
  assert.deepEqual(projects, source);
});

test("A contender's pass alone never completes a step, and only the chosen revision counts", () => {
  const job = dag(
    "contest",
    step("a", "passed", 1, "pass"),
    step("b", "passed", 2, "pass"),
  );
  const contest = { candidates: [{ id: "a" }, { id: "b" }] };
  job.workflow.contests = [contest];
  job.workflow.retiredTaskIds = ["old"];
  job.runs = [{ taskId: "old", seat: "implementer", phase: "running" }];
  const rows = () =>
    overviewRows([{ id: "alpha", tasks: [job] }], { project: "alpha" });
  assert.equal(rows().projects[0].done, 0);
  assert.equal(rows().qc.length, 2);
  assert.deepEqual(rows().agents, []);
  contest.winner = { id: "b", runId: "qc-b", headSha: "sha-b" };
  assert.equal(rows().projects[0].total, 1);
  assert.equal(rows().workflows[0].done, 1);
  assert.deepEqual(rows().qc, [
    {
      project: "alpha",
      workflowId: "contest",
      taskId: "b",
      title: "Step b",
      attempt: 2,
      verdict: "pass",
    },
  ]);
  contest.winner.headSha = "changed";
  assert.equal(rows().workflows[0].done, 0);
  assert.equal(rows().qc[0].verdict, null);
});

test("Old, missing and superseded QC cannot turn work green", () => {
  const job = dag(
    "flow",
    { ...step("old", "passed", 1, "pass"), attempts: 2 },
    step("rework", "ready", 1, "pass"),
    step("held", "held", 1, "pass"),
    step("absent", "passed", null),
    step("open", "ready", 2, "inconclusive"),
    step("current", "passed", 2, "pass"),
  );
  job.workflow.amendments.push({
    status: "completed",
    targetTaskId: "held",
    afterQcRunId: "qc-held",
  });
  const rows = overviewRows([{ id: "alpha", tasks: [job] }], {
    project: "alpha",
  });
  assert.equal(rows.projects[0].done, 1);
  assert.deepEqual(
    rows.qc.map((r) => r.verdict),
    [null, null, null, null, "inconclusive", "pass"],
  );
  assert.equal(rows.qc[3].attempt, null);
});

test("A superseding intervention invalidates only its own task's PASS", () => {
  const job = dag(
    "cascade",
    { ...step("old", "passed", 2, "pass"), cascade: {} },
    step("current", "held", 2, "pass"),
  );
  // Check both target and run, even where two tasks share the same run label.
  job.workflow.tasks.current.lastQc.runId = "qc-old";
  job.workflow.amendments.push(
    { targetTaskId: "old", afterQcRunId: "qc-old", status: "completed" },
    { targetTaskId: "old", afterQcRunId: "qc-old", status: "cancelled" },
  );
  const rows = overviewRows([{ id: "alpha", tasks: [job] }], {
    project: "alpha",
  });
  assert.equal(rows.projects[0].done, 0);
  assert.deepEqual(
    rows.qc.map((r) => r.verdict),
    [null, "pass"],
  );
});
