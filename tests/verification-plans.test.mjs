import test from "node:test";
import assert from "node:assert/strict";
import { definition } from "../application/workflow.mjs";
import {
  resourceSteps,
  resourceField,
  reviewLanes,
  requireMeasurement,
  admittedLanes,
  unguardedSteps,
} from "../application/verification-plan.mjs";
import { adapterFixture } from "./verification-fixture.mjs";

const step = (resource, after = []) => ({
  resource,
  title: "Fixture",
  requirements: "Add a check",
  constraints: "Keep local",
  nonGoals: "Other changes",
  criteria: ["Totals match", "No regressions"],
  after,
});
function catalog(t) {
  const { adapter } = adapterFixture(t);
  return { profiles: adapter.catalog, unavailable: adapter.unavailable, ready: () => true };
}
test("only enrolled host profiles can supply criteria, dependencies survive review", (t) => {
  const c = catalog(t);
  assert.deepEqual(resourceField(c).enum, ["portable", "check-totals", "exclusive-press"]);
  const steps = resourceSteps([step("portable"), step("exclusive-press", [1])], c);
  const lanes = admittedLanes(steps, c);
  assert.equal(lanes[1], c.profiles[1].lane);
  const def = definition("Run press-check", steps, "demo", undefined, lanes);
  assert.equal(def.tasks[1].verification, lanes[1]);
  assert.ok(def.tasks[1].acceptanceCriteria.at(-1).includes(lanes[1]));
  assert.doesNotThrow(() => reviewLanes(steps, steps));
  assert.throws(() => reviewLanes(steps, [steps[0], { ...steps[1], after: [] }]));
  assert.throws(() => reviewLanes(steps, steps.slice(1)));
  assert.throws(() => admittedLanes(steps, { ...c, ready: () => false }));
  assert.throws(() => admittedLanes(steps, { ...c, profiles: [] }));
  assert.throws(() => unguardedSteps(steps));
  assert.throws(() => unguardedSteps([step("portable")]));
});
test("unknown, injected, stale, unapproved and mislabeled selectors are never inferred", (t) => {
  const c = catalog(t);
  for (const r of [
    "opaque",
    "Windows",
    "check",
    "check-totals-",
    c.profiles[1].lane,
    undefined,
    null,
    ["portable"],
  ])
    assert.throws(() => resourceSteps([step(r)], c));
  for (const change of [
    { constraints: "[mm-lane:portable] existing" },
    { constraints: "mixed [MM-lane:other]" },
    { verification: "check" },
    { criteria: ["MM verification v1: private"] },
    { criteria: ["outside\nMM verification v2: injected"] },
  ])
    assert.throws(() => resourceSteps([{ ...step("portable"), ...change }], c));
});
test("explicit resource intent is a veto; goals cannot replace an original named check", (t) => {
  const c = catalog(t);
  const one = (r) => resourceSteps([step(r)], c);
  const simple = one("portable"),
    check = one("check-totals"),
    exclusive = one("exclusive-press");
  assert.throws(() => requireMeasurement("Run check-sums without using another machine", simple, c));
  assert.throws(() => requireMeasurement("Run check-sums and avoid changes to docs", simple, c));
  assert.throws(() => requireMeasurement("Run press-check", exclusive, c, "other"));
  assert.throws(() => requireMeasurement("Windowsを使用しない。press-check", exclusive, c));
  for (const text of [
    "check-sums",
    "Run check-sums but do not run press-check",
    "press-checkは禁止。ただしcheck-sumsを実行",
  ]) {
    assert.throws(() => requireMeasurement(text, simple, c));
    assert.doesNotThrow(() => requireMeasurement(text, check, c));
  }
  for (const text of [
    "absent-check",
    "never run press-check",
    "no device, run press-check",
    "Windows禁止、press-check",
    "other check",
    "do not run press-check, run press-check",
  ])
    assert.throws(() => requireMeasurement(text, exclusive, c));
  assert.doesNotThrow(() => requireMeasurement("perform press-check", exclusive, c));
  assert.throws(() => requireMeasurement("other", [{ ...simple[0], criteria: ["check-sums"] }], c));
  assert.throws(() => requireMeasurement("other", [{ ...simple[0], title: "absent-check" }], c));
});
