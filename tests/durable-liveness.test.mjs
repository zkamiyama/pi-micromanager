import test from "node:test";
import assert from "node:assert/strict";
import { RunLiveness } from "../dist/runtime/liveness.js";

test("Live activity records timestamps without retaining private provider output", () => {
  const clock = new RunLiveness();
  clock.progress(100);
  for (const event of [
    { type: "message_update", changes: [] },
    { type: "inbox_update", items: [] },
    { type: "usage_changed" },
  ]) clock.observe(event, 150);
  assert.equal(clock.snapshot().lastProgressAt, 100);
  clock.observe({ type: "message_update",
    changes: [{ type: "thinking_delta", delta: "unpublished" }] }, 200);
  assert.deepEqual(clock.snapshot(), { state: "observing", lastProgressAt: 200, reminders: 0 });
  assert.ok(!JSON.stringify(clock).includes("unpublished"));
  clock.beginTool();
  clock.beginTool();
  clock.endTool();
  assert.equal(clock.snapshot().state, "tool");
  clock.endTool();
  assert.equal(clock.snapshot().state, "observing");
});
