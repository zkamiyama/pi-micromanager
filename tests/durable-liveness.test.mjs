import test from "node:test";
import assert from "node:assert/strict";
import { REMINDER_IDS, RunLiveness, silentGeneration } from "../dist/runtime/liveness.js";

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

test("The clock allows at most two reminders and one escalation, including after reopen", () => {
  const clock = new RunLiveness();
  clock.progress(0);
  assert.equal(clock.due(299_999), undefined);
  assert.equal(clock.due(300_000), "remind");
  clock.queued(300_000);
  assert.equal(clock.due(479_999), undefined);
  assert.equal(clock.due(480_000), "remind");
  clock.queued(480_000);
  assert.equal(clock.due(659_999), undefined);
  assert.equal(clock.due(660_000), "escalate");
  assert.equal(clock.snapshot().lastProgressAt, 0, "queued inputs are not responses");
  clock.stop();
  assert.equal(clock.due(900_000), undefined);
  const restored = new RunLiveness(["other", ...REMINDER_IDS]);
  restored.progress(900_000);
  assert.equal(restored.due(900_001), undefined);
  assert.equal(restored.due(1_200_000), "escalate");
  assert.equal(new RunLiveness(REMINDER_IDS, true).due(Number.MAX_SAFE_INTEGER), undefined);
});

test("Progress and legitimate waits restart the observation window without refunding reminders", () => {
  const clock = new RunLiveness();
  clock.progress(0);
  clock.queued(300_000);
  clock.progress(305_000);
  assert.equal(clock.due(480_000), undefined);
  clock.waiting(604_000);
  assert.equal(clock.due(606_000), undefined);
  assert.equal(clock.snapshot().lastProgressAt, 305_000);
  assert.equal(clock.due(904_000), "remind");
  clock.queued(904_000);
  clock.beginTool();
  assert.equal(clock.due(Number.MAX_SAFE_INTEGER), undefined);
  clock.endTool();
  assert.equal(clock.due(Number.MAX_SAFE_INTEGER), "escalate");
});

test("A watch revision reports committed visible text only once", async () => {
  const { progressSince } = await import("../dist/runtime/conversation-progress.js");
  const before = { docs: {}, entries: [{ id: 1 }] };
  const after = { docs: {}, entries: [...before.entries, { id: 2, model: [
    { role: "assistant", content: [{ type: "thinking", thinking: "private" }, { type: "text", text: "done" }] },
  ] }] };
  assert.deepEqual(progressSince(before, after), [{ type: "message_end", text: "done" }]);
  assert.deepEqual(progressSince(after, after), []);
});
