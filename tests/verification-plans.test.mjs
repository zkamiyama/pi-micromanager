import test from "node:test";
import assert from "node:assert/strict";
import { definition } from "../application/workflow.mjs";
import {
  resourceSteps,
  resourceField,
  resourceInstructions,
  reviewLanes,
  ownerGoal,
  installedReview,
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
  return { profiles: adapter.catalog, ready: () => true };
}
test("only enrolled host profiles can supply criteria, dependencies survive review", (t) => {
  const c = { ...catalog(t), scope: installedReview };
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
test("Profile words in a goal, title, requirements or criteria neither select nor veto a lane", (t) => {
  const c = catalog(t);
  const goal = 'Document the "do not run press-check" Windows message without changing check-sums.';
  for (const resource of ["portable", "check-totals"]) {
    const input = {
      ...step(resource),
      title: "Document absent-check",
      requirements: "Explain how to skip press-check without disabling other examples.",
      criteria: ["The absent-check example is visible", "Do not rename check-sums or press-check"],
    };
    const steps = resourceSteps([input], c);
    const lanes = admittedLanes(steps, c);
    assert.deepEqual(lanes, [resource === "portable" ? "portable" : c.profiles[0].lane]);
    const [task] = definition(goal, steps, "demo", undefined, lanes).tasks;
    assert.equal(task.verification, lanes[0]);
    assert.deepEqual(task.acceptanceCriteria.slice(0, -1), input.criteria);
    assert.ok(task.description.includes(goal));
  }
});
test("Only the private manual review scope can admit an explicit installed profile, exclusive or not", (t) => {
  const { policy, open, save } = adapterFixture(t);
  policy.profiles[0].explicit = true;
  const profiles = open(save()).catalog;
  const review = { profiles, ready: () => true, scope: installedReview };
  const inputs = profiles.map(p => ({ ...step(p.name), requirements: "Run check-sums and press-check" }));
  const steps = resourceSteps(inputs, review);
  assert.deepEqual(admittedLanes(steps, review), profiles.map(p => p.lane));
  assert.match(resourceInstructions(review), /Exercise the reserved machine/);
  for (const scope of [undefined, true, "installedReview", "review", ownerGoal, Symbol("Ticketed review of installed checks")]) {
    const automatic = { ...review, scope };
    assert.deepEqual(resourceField(automatic).enum, ["portable"]);
    assert.doesNotMatch(resourceInstructions(automatic), /check-totals|exclusive-press|reserved machine/);
    for (const [i, input] of inputs.entries()) {
      assert.throws(() => resourceSteps([{ ...input, explicit: true, scope: "review" }], automatic));
      assert.throws(() => admittedLanes([steps[i]], automatic));
    }
  }
});
