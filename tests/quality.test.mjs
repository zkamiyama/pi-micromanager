import test from "node:test";
import assert from "node:assert/strict";
import {
  qualityGate,
  parseQuality,
  makeContract,
  validateReview,
} from "../dist/automation/quality.js";
import { projectProfile, normalizeStep } from "../studio/profiles.mjs";
import { definition } from "../studio/workspace.mjs";
import { reportTools } from "../dist/runtime/durable-reports.js";
const c = {
  models: [
    { provider: "faux", model: "faux-1" },
    { provider: "faux", model: "faux-2" },
  ],
  profiles: {
    alpha: {
      roles: { qc: { model: 1, effort: "high" } },
      test: { file: "python3", args: ["-m", "unittest"] },
      tdd: "python",
    },
  },
};
const step = {
  title: "Reject blank names",
  requirements: "Return validation errors.",
  constraints: "Preserve input.",
  nonGoals: "No UI change.",
  criteria: ["Reject empty", "Reject only spaces"],
  after: [],
};
test("Host owns role selection, tests and immutable quality versions", () => {
  const a = projectProfile(c, "alpha"),
    b = projectProfile(c, "beta");
  assert.equal(a.models.qc.model, "faux-2");
  assert.equal(a.models.implementer.model, "faux-1");
  assert.equal(a.models.qc.effort, "high");
  assert.equal(a.test.execution, "sandbox");
  assert.equal(a.quality.tdd, "python");
  assert.notEqual(a.quality.version, b.quality.version);
  assert.deepEqual(parseQuality(a.quality), a.quality);
  assert.throws(() => parseQuality({ ...a.quality, qc: "tampered" }));
  assert.throws(() =>
    projectProfile(
      { ...c, profiles: { alpha: { roles: { qc: { model: 9 } } } } },
      "alpha",
    ),
  );
  assert.throws(() =>
    projectProfile(
      { ...c, profiles: { alpha: { test: { execution: "trusted-host" } } } },
      "alpha",
    ),
  );
});
test("Criteria and formal obligations are bound to the step", () => {
  assert.throws(() => normalizeStep({ ...step, criteria: ["x", " x "] }));
  assert.throws(() => normalizeStep({ ...step, criteria: ["x"] }));
  const task = definition("Validate names", [step], "alpha").tasks[0];
  assert.match(task.description, /No UI change/);
  assert.equal(task.acceptanceCriteria.length, 3);
  const p = projectProfile(c, "alpha");
  const job = makeContract(p.quality, "alpha", task, 1, "qc");
  assert.equal(job.count, 3);
  assert.match(job.testFile, /\.py$/);
});
test("No pass without one matching read and verdict per criterion", async () => {
  const item = {
    id: 1,
    verdict: "pass",
    file: "x.ts",
    line: 5,
    evidence: "Validation rejects the empty input",
  };
  const rows = [item, { ...item, id: 2 }];
  const read = (path, n) => path === "x.ts" && n === 5;
  for (const bad of [
    [],
    [item],
    [item, item],
    [item, { ...item, id: 2, line: 6 }],
    [item, { ...item, id: 2, verdict: "fail" }],
  ]) {
    assert.throws(() => validateReview("pass", bad, 2, read));
  }
  let stored;
  const tools = reportTools("qc", "qc-1", (r) => (stored = r), 1, undefined, {
    count: 2,
    read,
  });
  const submit = (checks) =>
    tools.qc.execute(
      {
        summary: "Both boundaries hold",
        verdict: "pass",
        checks,
        counterexample: "Tried spaces and empty input",
      },
      {},
      {},
    );
  await assert.rejects(submit([item]));
  await submit(rows);
  assert.equal(stored.checks.length, 2);
  await assert.rejects(submit(rows));
});
test("A model pass cannot override any failed independent gate", () => {
  for (let m = 0; m < 16; m++)
    assert.equal(qualityGate(...[1, 2, 4, 8].map((b) => !!(m & b))), m === 15);
});
