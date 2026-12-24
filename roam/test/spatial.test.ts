import assert from "node:assert/strict";
import test from "node:test";
import type { Row } from "../activity.ts";
import { Cast, roleOf, SpeechCursor } from "../spatial.ts";

const base: Row = { taskId: "a", runId: "one", seat: "implementer", model: "", live: true, entries: [] };
const delta = (text: string, at: number): Row => ({ ...base, entries: [{ kind: "message_delta", text, at }] });
const done = (text: string, at: number): Row => ({ ...base, entries: [{ kind: "message_completed", text, at }] });
test("public speech ignores tools, history, duplicate snapshots and muted backlog", () => {
	const cursor = new SpeechCursor();
	assert.deepEqual(cursor.take(done("前回。", 1), true, 2), []);
	assert.deepEqual(cursor.take({ ...base, entries: [{ kind: "tool_started", text: "bash", at: 2 }] }, true), []);
	assert.deepEqual(cursor.take(delta("調べ", 3), true), []);
	assert.deepEqual(cursor.take(delta("調べます。あれ", 4), true), []);
	assert.deepEqual(cursor.take(done("調べます。あれ？", 5), true), ["調べます。", "あれ？"]);
	assert.deepEqual(cursor.take(done("調べます。あれ？", 5), true), []);
	assert.deepEqual(cursor.take(delta("中断中", 6), false), []);
	assert.deepEqual(cursor.take(done("中断中です。", 7), true), ["中断中です。"]);
});
test("casting keeps locations across QC and uses distinct voices until exhausted", () => {
	const cast = new Cast();
	const parts = Array.from({ length: 14 }, (_, i) => cast.assign(String(i), "implementer"));
	assert.equal(new Set(parts.map((p) => p.voice)).size, 14);
	assert.ok(parts.every((p) => Math.abs(p.pan) <= 0.5));
	assert.deepEqual(cast.assign("0", "implementer"), parts[0]);
	assert.equal(cast.assign("0", "qc").pan, parts[0].pan);
	assert.equal(roleOf({ ...base, taskId: "mm-final-integration", seat: "qc" }), "senior");
	assert.equal(roleOf({ ...base, seat: "planner" }), "planner");
});
