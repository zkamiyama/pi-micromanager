import test from "node:test";
import assert from "node:assert/strict";
import { RunLiveness, silentGeneration } from "../dist/runtime/liveness.js";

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

test("Time in provider backoff, deferred polling and operator waits is not a stalled model", () => {
  const clock = new RunLiveness();
  clock.observe({ type: "auto_retry_start", errorMessage: "private" });
  assert.equal(clock.snapshot().state, "waiting");
  clock.observe({ type: "auto_retry_end" }, 200);
  assert.equal(clock.snapshot().state, "observing");
  assert.equal(clock.snapshot().lastProgressAt, 200);
  clock.observe({ type: "deferred_poll" });
  assert.equal(clock.snapshot().state, "waiting");
  clock.observe({ type: "snapshot", generation: { attempt: 1 } }, 500);
  assert.equal(clock.snapshot().state, "observing");
  assert.equal(clock.snapshot(true).state, "waiting");
  assert.ok(!JSON.stringify(clock).includes("private"));
});

test("Only a busy generation without tools, compaction or another sender's input can be nudged", () => {
  const generation = { run: {}, generation: { attempt: 1 } };
  const permitted = (change, items = []) =>
    silentGeneration({ ...generation, ...change }, { items }, new Set(["ours"]));
  assert.equal(permitted({}), true);
  for (const facts of [
    { run: undefined }, { generation: undefined }, { generation: { retry: {} } },
    { generation: { deferred: {} } }, { tools: [{}] }, { nestedTools: [{}] },
    { compactions: [{}] },
  ]) assert.equal(permitted(facts), false);
  assert.equal(permitted({}, [{ mode: "steer", id: "ours" }]), true);
  for (const mode of ["write", "followUp", "steer"])
    assert.equal(permitted({}, [{ mode, id: "operator" }]), false);
});
