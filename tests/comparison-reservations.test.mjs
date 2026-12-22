import test from "node:test";
import assert from "node:assert/strict";
import { act, graph, original, other } from "./helpers/owner-dag.mjs";
import { canCancelComparison } from "../dist/core/future-plan.js";

const reason = "Keep the original plan";
const open = (g, count, target = original) =>
  act(g, "compare_future", {
    target,
    source: "home",
    reason: "Evaluate alternatives",
    approaches: ["one", "two", "three"].slice(0, count),
    attemptLimit: 1,
  });
const cancel = (g, target = original) =>
  act(g, "cancel_comparison", { source: "home", target, reason });
const removeChild = (g) =>
  act(g, "revise_future", {
    source: "home",
    plan: { reason, add: [], remove: ["child"], rewire: [] },
  });
const nearLimit = (free) => {
  const g = graph("qc_passed");
  g.retiredTaskIds = Array.from({ length: 512 - free }, (_, i) => "old-" + i);
  return g;
};

test("every accepted, untouched comparison can still be withdrawn at the retirement limit", () => {
  for (const count of [2, 3]) {
    for (const free of [0, 1, 2, 3]) {
      const g = nearLimit(free);
      if (free < count - 1) {
        assert.throws(() => open(g, count), /retired identity/);
        continue;
      }
      const opened = open(g, count);
      assert.ok(canCancelComparison(opened, opened.contests[0]));
      const restored = cancel(opened);
      assert.deepEqual(restored.definition, g.definition);
      assert.equal(restored.retiredTaskIds.length, 512 - free + count - 1);
      if (free === count - 1) {
        assert.throws(() => removeChild(opened), /retired identity/);
        assert.throws(() => open(opened, 2, "child"), /retired identity/);
        for (const taskId of [original, other]) {
          const started = act(opened, "start", { taskId });
          assert.equal(removeChild(started).tasks.child, undefined);
          assert.throws(() => cancel(started), /untouched/);
        }
      } else {
        assert.deepEqual(cancel(removeChild(opened)).definition, removeChild(g).definition);
      }
    }
  }
});

test("two pending comparisons reserve their withdrawals independently in either order", () => {
  const before = nearLimit(3);
  const both = open(open(before, 3), 2, "child");
  for (const [first, second] of [[original, "child"], ["child", original]]) {
    const restored = cancel(cancel(both, first), second);
    assert.deepEqual(restored.definition, before.definition);
    assert.equal(new Set(restored.retiredTaskIds).size, 512);
  }
});
