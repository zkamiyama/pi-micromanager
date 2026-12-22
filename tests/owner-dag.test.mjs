import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { homeDesk } from "../studio/home.mjs";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { applyAction } from "../dist/core/workflow.js";
import { canPropagate, settledComparison } from "../dist/core/future-plan.js";
import { questions } from "../dist/automation/report-projection.js";
import { reportCommand, WorkflowReports } from "../dist/automation/workflow-reports.js";

import {
  at,
  gates,
  original,
  other,
  graph,
  act,
  compare,
  choose,
  review,
  held,
  snapshot,
  close,
} from "./helpers/owner-dag.mjs";

test("Home can close an exhausted failed diagnosis without granting work or picking a winner", () => {
  for (const gate of gates)
    for (const verdict of ["fail", "inconclusive"])
      for (const loser of [original, other]) {
        const winner = loser === other ? original : other;
        const g = held(review(compare(graph(gate)), winner, "pass"), loser, verdict);
        assert.equal(g.tasks.child.status, "blocked");
        assert.throws(() => choose(g, winner), /intervention/);
        const [post] = questions(snapshot(g));
        assert.deepEqual(
          post.options.map((o) => o.id),
          ["close_failed"],
        );
        const { operation, input } = reportCommand(
          "publish",
          { ...post, id: "check-now", revision: g.revision, generation: 1 },
          "close_failed",
        );
        assert.equal(operation, "act");
        assert.equal(input.expectedRevision, g.revision);
        const resolved = applyAction(g, input.action, at);
        assert.equal(resolved.tasks[loser].status, "needs_human");
        assert.deepEqual(resolved.tasks[loser], { ...g.tasks[loser], status: "needs_human" });
        assert.equal(resolved.amendments[0].status, "completed");
        assert.equal(resolved.contests[0].winner, undefined);
        assert.equal(settledComparison(resolved, resolved.contests[0]), true);
        assert.equal(resolved.tasks.child.status, "blocked");
        assert.equal(canPropagate(resolved, loser), false);
        assert.throws(() => close(resolved));
        assert.throws(() => act(resolved, "start", { taskId: loser }));
        assert.throws(() => choose(resolved, loser), /PASS/);
        const selected = choose(resolved, winner);
        assert.equal(selected.tasks["diag-check-audit"].parentTaskId, loser);
        assert.deepEqual(selected.tasks.child.spec.dependsOn, [{ taskId: winner, gate }]);
        assert.equal(selected.tasks.child.status, gate === "integrated" ? "blocked" : "ready");
        assert.equal(act(selected, "integrate", { taskId: winner }).tasks.child.status, "ready");
      }
});

test("a diagnosis cannot be closed as exhausted without a matching, failed last attempt", () => {
  const g = held(compare(graph("qc_passed")), original, "fail");
  const stale = structuredClone(g);
  stale.tasks[original].lastQc.attempt = 0;
  const pending = structuredClone(g);
  pending.tasks["synthesis-check"].status = "running";
  for (const invalid of [
    stale,
    pending,
    held(graph("qc_passed"), original, "fail"),
    held(compare(graph("qc_passed"), 2), original, "fail"),
    held(compare(graph("qc_passed")), original, "pass"),
  ]) {
    assert.throws(() => close(invalid));
    assert.ok(!questions(snapshot(invalid)).some((p) => p.options.some((o) => o.id === "close_failed")));
  }
  assert.deepEqual(questions({ ...snapshot(g), diagnoses: [] })[0].options, []);
});

test("a spare QC round cannot authorize rework past the implementation limit", () => {
  const g = compare(graph("qc_passed"));
  g.definition.maxQcRounds = 3;
  for (const verdict of ["fail", "inconclusive", "pass"]) {
    const done = held(g, original, verdict);
    const status = snapshot(done);
    status.auto.config.maxAttempts = 3;
    const [post] = questions(status);
    assert.deepEqual(
      post.options.map((o) => o.id),
      [verdict === "pass" ? "accept_pass" : "close_failed"],
    );
    assert.throws(
      () =>
        act(done, "resume_after_diagnosis", {
          amendmentId: "check",
          decision: "rework",
        }),
      { code: "budget_exhausted" },
    );
  }
});

test("a comparison only opens when every existing consumer can follow the chosen result", () => {
  for (const gate of gates)
    for (const kind of ["diagnosis", "synthesis"]) {
      const g = graph(gate, kind);
      assert.throws(() => compare(g), /dependent/);
      const direct = review(g, original, "pass");
      assert.equal(direct.tasks.child.status, gate === "integrated" ? "blocked" : "ready");
    }
});

test("read-only consumers wait for current approval on restored graphs", () => {
  for (const kind of ["diagnosis", "synthesis"]) {
    for (const gate of ["completed", "integrated", "qc_passed"]) {
      let g = review(graph(gate, kind), original, "pass");
      if (gate === "integrated") g = act(g, "integrate", { taskId: original });
      assert.equal(g.tasks.child.status, "ready");
      g.tasks[original].attempts++;
      assert.throws(() => act(g, "start", { taskId: "child" }), { code: "blocked" });
    }
  }
});

test("Home checks the current diagnosis and replays its recorded closure once across a restart", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "closed-diagnosis-"));
  const path = join(dir, "automation.sqlite");
  const ledger = new AutopilotLedger(path);
  const status = snapshot(held(review(compare(graph("qc_passed")), other, "pass"), original, "fail"));
  status.auto.generation = 1;
  status.auto.config.models = { planner: { provider: "faux", model: "planner" } };
  const project = "docs",
    workflowId = "publish";
  let home,
    reports,
    applied = 0;
  async function request(op, input) {
    assert.equal(input.workflowId, workflowId);
    if (op === "auto.report.inspect") {
      await reports.refresh(workflowId);
      return { ...status, delivered: reports.acknowledged(workflowId) };
    }
    assert.equal(op, "auto.report.answer");
    return reports.answer(input, async (post, choice) => {
      const cmd = reportCommand(workflowId, post, choice);
      assert.equal(cmd.input.expectedRevision, status.workflow.revision);
      assert.equal(cmd.input.expectedGeneration, status.auto.generation);
      status.workflow = applyAction(status.workflow, cmd.input.action, at);
      applied++;
    });
  }
  function open() {
    home = homeDesk({
      state: dir,
      roots: new Map([[project, dir]]),
      hosts: new Map([[project, { request }]]),
      notify() {},
    });
    reports = new WorkflowReports(
      path,
      {
        projectId: project,
        workspaceId: "main",
        ...home.receiver(project),
      },
      async () => status,
      () => assert.fail("Unexpected report failure"),
    );
    reports.bind(workflowId);
  }
  async function shutdown() {
    await reports.close();
    home.close();
  }
  open();
  t.after(async () => {
    await shutdown();
    ledger.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const decision = async () => {
    const data = home.present(project, await request("auto.report.inspect", { workflowId }));
    return { project, workflowId, id: data.posts[0].id, choice: "close_failed" };
  };
  const stale = await decision();
  status.auto.generation++;
  await assert.rejects(home.execute("home.decide", stale), /changed/);
  assert.equal(applied, 0);
  const current = await decision();
  const receipt = await home.execute("home.decide", current);
  assert.deepEqual(receipt, { choice: "close_failed", recorded: true });
  await shutdown();
  open();
  assert.deepEqual(await home.execute("home.decide", current), receipt);
  await assert.rejects(home.execute("home.decide", { ...current, choice: "rework" }), /already/);
  assert.equal(applied, 1);
  assert.equal(status.workflow.tasks.child.status, "blocked");
  assert.equal(status.workflow.contests[0].winner, undefined);
  assert.equal(status.auto.enabled, false);
});
