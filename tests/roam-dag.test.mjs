import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workspace } from "../studio/workspace.mjs";
import { dagOperation } from "../studio/roam-dag.mjs";

const step = {
  title: "Round trip", requirements: "Serialize", constraints: "Offline",
  nonGoals: "No release", criteria: ["Preserve values", "Reject corrupt input"], after: [],
};
const target = { project: "alpha", workflowId: "wk-review-0" };
const change = {
  reason: "Replace the middle step",
  remove: ["step-2"],
  rewire: [{ id: "step-3", after: ["reader", "step-1"] }],
  add: [{ ...step, id: "reader", after: ["step-1"] }],
};

test("Roam applies only the host preview, preserves pauses and invalidates a racing decision", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mm-dag-"));
  const w = await workspace({
    projects: {},
    newProjectRoot: join(dir, "projects"),
    state: join(dir, "state"),
    models: [{ provider: "faux", model: "faux-1" }],
  }, () => {});
  t.after(async () => {
    await w.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const result = await w.execute("launch", {
    batch: "review", tasks: [{
      project: target.project, create: true, goal: "Process forms",
      steps: [step, { ...step, after: [1] }, { ...step, after: [2] }],
    }],
  });
  assert.equal(result.results[0].started, true);
  const pause = async () => {
    await w.execute("auto.pause", target);
    const { revision, generation } = await w.execute("dag.info", target);
    return { ...target, revision, generation };
  };
  const first = await pause();
  const expired = await dagOperation(w, "dag.preview", { ...first, change });
  const scope = await pause();
  await assert.rejects(dagOperation(w, "dag.info", first));
  await assert.rejects(dagOperation(w, "dag.apply", { ...first, ticket: expired.ticket }));
  const info = await dagOperation(w, "dag.info", scope);
  assert.equal(info.tasks.length, 3);
  assert.deepEqual(Object.keys(info).sort(), ["barrier", "remaining", "retired", "tasks"]);
  await assert.rejects(dagOperation(w, "dag.preview", {
    ...scope, change: { ...change, add: [{ ...step, id: "reader", after: ["step-3"] }] },
  }));
  const review = await dagOperation(w, "dag.preview", { ...scope, change });
  assert.equal(review.enabled, false);
  assert.equal(review.after.find((s) => s.id === "reader").criteria.length, 3);
  assert.equal(review.before.length, 2);
  const args = { ...scope, ticket: review.ticket };
  for (const patch of [{ project: "other" }, { generation: 77 }, { revision: 99 }, { change }, { ticket: "bogus" }])
    await assert.rejects(dagOperation(w, "dag.apply", { ...args, ...patch }));
  const [saved, duplicate] = await Promise.allSettled([
    dagOperation(w, "dag.apply", args), dagOperation(w, "dag.apply", args),
  ]);
  assert.deepEqual(saved, { status: "fulfilled", value: { enabled: false, revision: scope.revision + 1 } });
  assert.equal(duplicate.status, "rejected");
  const actual = await w.execute("dag.info", target);
  assert.equal(actual.enabled, false);
  assert.deepEqual(actual.retired, ["step-2"]);
  assert.deepEqual(actual.tasks.find((s) => s.id === "step-3").after, ["reader", "step-1"]);
  assert.equal(actual.changes.length, 1);
});

test("Roam rejects extra actions, unreviewed fields and partial edit disclosures", async () => {
  const scope = { ...target, revision: 1, generation: 2 };
  let calls = 0;
  const engine = {
    execute() {
      calls++;
      return {
        enabled: true, revision: 1, generation: 2, ticket: "not-visible",
        change: { revision: 2, reason: "test", before: [], after: [
          { id: "reader", title: "Public", description: "api_key=never-send", dependsOn: [] },
        ] },
      };
    },
  };
  for (const op of ["dag.home", "dag.supervisor", "dag.internal", "launch"])
    await assert.rejects(dagOperation(engine, op, scope));
  for (const patch of [
    { kind: "compare" }, { remove: null }, { remove: ["step-2", "step-2"] },
    { reason: "secret never-send" }, { add: [{ ...change.add[0], command: "hidden" }] },
    { rewire: [{ id: "reader", after: [4] }] },
  ]) await assert.rejects(dagOperation(engine, "dag.preview", { ...scope, change: { ...change, ...patch } }));
  assert.equal(calls, 0);
  await assert.rejects(dagOperation(engine, "dag.preview", { ...scope, change }), /full step/);
  await assert.rejects(dagOperation(engine, "dag.apply", { ...scope, ticket: "not-visible" }));
  assert.equal(calls, 1);
});

test("Two owners can preview independent graphs concurrently without invalidating each other's review", async () => {
  const alpha = { ...target, revision: 5, generation: 3 };
  const beta = { ...alpha, project: "beta" };
  const engine = {
    async execute(op, input) {
      if (op === "dag.apply") {
        assert.equal(input.ticket, input.project);
        return { revision: 6, enabled: true };
      }
      assert.equal(op, "dag.preview");
      return {
        enabled: true, revision: 5, generation: 3, ticket: input.project,
        change: { revision: 6, reason: change.reason, before: [], after: [] },
      };
    },
  };
  const scopes = [alpha, beta];
  const previews = await Promise.all(scopes.map((scope) =>
    dagOperation(engine, "dag.preview", { ...scope, change })));
  const applied = await Promise.all(scopes.map((scope, index) =>
    dagOperation(engine, "dag.apply", { ...scope, ticket: previews[index].ticket })));
  assert.deepEqual(applied, scopes.map(() => ({ revision: 6, enabled: true })));
});
