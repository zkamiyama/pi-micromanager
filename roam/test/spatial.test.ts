import assert from "node:assert/strict";
import test from "node:test";
import type { Row } from "../activity.ts";
import { catchUpRate, compactPauses, nextRate, supersedeWaiting } from "../mixer.ts";
import { Cast, NoticeCursor, roleOf, SpeechCursor, voices } from "../spatial.ts";
import { femaleSlot, slots } from "../voice-slots.ts";

const base: Row = { taskId: "a", runId: "one", seat: "implementer", model: "", live: true, entries: [] };
const delta = (text: string, at: number): Row => ({ ...base, entries: [{ kind: "message_delta", text, at }] });
const done = (text: string, at: number): Row => ({ ...base, entries: [{ kind: "message_completed", text, at }] });
test("public speech ignores tools, history, duplicate snapshots and muted backlog", () => {
	const cursor = new SpeechCursor();
	assert.deepEqual(cursor.take(done("前回。", 1), true, 2), []);
	assert.deepEqual(cursor.take({ ...base, entries: [{ kind: "tool_started", text: "bash", at: 2 }] }, true), []);
	assert.deepEqual(cursor.take(delta("調べ", 3), true), []);
	assert.deepEqual(cursor.take(delta("調べます。あれ", 4), true), []);
	assert.deepEqual(cursor.take(done("調べます。あれ？", 5), true), [["調べます。", "あれ？"]]);
	assert.deepEqual(cursor.take(done("調べます。あれ？", 5), true), []);
	assert.deepEqual(cursor.take(delta("中断中", 6), false), []);
	assert.deepEqual(cursor.take(done("中断中です。", 7), true), [["中断中です。"]]);
});
test("casting keeps locations across QC and uses distinct voices until exhausted", () => {
	const cast = new Cast();
	const parts = Array.from({ length: 14 }, (_, i) => cast.assign(String(i), "implementer"));
	assert.equal(new Set(parts.map((p) => p.voice)).size, 14);
	assert.ok(parts.every((p) => Math.abs(p.pan) <= 0.75));
	assert.deepEqual(cast.assign("0", "implementer"), parts[0]);
	assert.equal(cast.assign("0", "qc").pan, parts[0].pan);
	assert.equal(roleOf({ ...base, taskId: "mm-final-integration", seat: "qc" }), "senior");
	assert.equal(roleOf({ ...base, seat: "planner" }), "planner");
});

test("alternating lanes fill the stereo field without moving earlier tasks", () => {
	const cast = new Cast();
	const pans = Array.from({ length: 32 }, (_, i) => cast.assign(String(i), "implementer").pan);
	assert.deepEqual(pans.slice(0, 11), [-0.75, 0.75, -0.6, 0.6, -0.45, 0.45, -0.3, 0.3, -0.15, 0.15, 0]);
	assert.equal(new Set(pans).size, 32);
	assert.ok(pans.every((x) => Math.abs(x) <= 0.75));
	assert.equal(cast.assign("2", "qc").pan, -0.6);
});
test("catch-up includes time spent waiting even on the last line", () => {
	assert.equal(catchUpRate(80, 1000, false), 1.2);
	assert.equal(catchUpRate(525, 0, false), 1.6);
	assert.equal(catchUpRate(900, 0, false), 2);
	assert.equal(catchUpRate(0, 0, true), 2);
	assert.equal(catchUpRate(0, 3200, false), 2);
	assert.equal(catchUpRate(30000, 8000, false), 2);
	assert.equal(nextRate(1.95, 2), 2);
	assert.equal(nextRate(1, 2), 1.16);
});
test("full pause shortening works even without backlog without touching voice boundaries", () => {
	const pcm = new Float32Array(1000).fill(0.1);
	pcm.fill(0, 200, 800);
	const short = compactPauses(pcm, 1000);
	assert.equal(short.length, 580);
	assert.deepEqual(short.slice(0, 200), pcm.slice(0, 200));
	assert.deepEqual(short.slice(-200), pcm.slice(-200));
	assert.equal(pcm.length, 1000);
});
test("short pauses, quiet consonants and empty speech are preserved", () => {
	const pcm = new Float32Array(1000).fill(0.01);
	pcm.fill(0, 100, 300);
	pcm.fill(0.003, 400, 800);
	assert.equal(compactPauses(pcm, 1000), pcm);
	pcm.fill(0);
	assert.equal(compactPauses(pcm, 1000), pcm);
	pcm.fill(0.1, 200, 800);
	assert.equal(compactPauses(pcm, 1000).length, 760);
});
test("one older message triggers skipping across runs on its own node only", () => {
	const current = { lane: "a", queue: [{ started: true }] };
	const qc = { lane: "a", queue: [{ started: false }] };
	const parallel = { lane: "b", queue: [{ started: false }] };
	assert.equal(supersedeWaiting([current, parallel], "a").length, 0);
	assert.equal(current.queue.length, 1);
	assert.equal(supersedeWaiting([current, qc, parallel], "a").length, 2);
	assert.equal(current.queue.length + qc.queue.length, 0);
	assert.equal(parallel.queue.length, 1);
});
test("100000 arrivals under continuous overload retain only the newest pending report", () => {
	const channel = { lane: "a", queue: [] as { started: boolean; id: number }[] };
	for (let id = 0; id < 100000; id++) {
		supersedeWaiting([channel], "a");
		channel.queue.push({ started: false, id });
		assert.equal(channel.queue.length, 1);
	}
	assert.equal(channel.queue[0]?.id, 99999);
});
test("multiple sentences are one report even in a snapshot with two completions", () => {
	const cursor = new SpeechCursor();
	assert.deepEqual(
		cursor.take({ ...base, entries: [...done("一。二。三。", 1).entries, ...done("四。", 2).entries] }, true),
		[["一。", "二。", "三。"], ["四。"]],
	);
});
const step = {
	id: "a",
	role: "implementer",
	title: "Error! 承認",
	status: "running",
	attempts: 1,
	qcRounds: 0,
	dependsOn: [],
};
const approval = {
	taskId: "a",
	runId: "one",
	id: "receipt",
	action: "git.commit",
	headSha: "pre-commit",
	target: "private",
};
test("prose never promotes a message and typed errors never expose diagnostic text", () => {
	const c = new NoticeCursor();
	assert.deepEqual(c.take([done("エラー、失敗、承認してください。 ERROR failed", 1)], [step], [], 0), []);
	const row: Row = { ...base, entries: [{ kind: "error", text: "private diagnostic", at: 5 }] };
	const alert = c.take([row], [step], [], 1);
	assert.equal(alert.length, 1);
	assert.equal(alert[0]?.text, "工程1、エラーが発生しました。");
	assert.deepEqual(c.take([row], [step], [], 1), []);
});
test("typed receipts survive timestamp collisions and suppress history and replay", () => {
	const c = new NoticeCursor();
	const r = {
		...base,
		errors: [
			{ id: 1, at: 2 },
			{ id: 2, at: 4 },
			{ id: 3, at: 4 },
		],
	};
	assert.equal(c.take([r], [step], [], 3).length, 2);
	assert.deepEqual(c.take([r], [step], [], 3), []);
});
test("approvals survive missing live rows and deduplicate across token rotation", () => {
	const c = new NoticeCursor();
	const notices = c.take([], [step], [approval], 0);
	assert.equal(notices[0]?.row.runId, "one");
	assert.equal(notices[0]?.text, "工程1、コミットの承認をお願いします。");
	assert.deepEqual(c.take([base], [step], [{ ...approval, token: "new" }], 0), []);
	assert.equal(c.take([base], [{ ...step, status: "waiting" }], [approval], 0).length, 1);
	assert.equal(c.take([base], [{ ...step, status: "waiting" }], [approval], 0).length, 0);
	assert.equal(c.take([], [{ ...step, status: "needs_human" }], [{ ...approval, id: "two" }], 0).length, 2);
});
test("backlog replacement preserves protected receipts and their order across a handoff", () => {
	const first = { started: false, important: true },
		second = { started: false, important: true };
	const a = { lane: "a", queue: [first, { started: false, important: false }, second] };
	const b = { lane: "a", queue: [{ started: true, important: true }] };
	supersedeWaiting([a, b], "a");
	assert.deepEqual(a.queue, [first, second]);
	assert.equal(b.queue.length, 1);
	assert.deepEqual(supersedeWaiting([a, b], "a"), []);
});
test("only a current structured QC failure or inconclusive result alerts", () => {
	const c = new NoticeCursor();
	const qc = { runId: "review", verdict: "pass", headSha: "head" };
	assert.deepEqual(c.take([], [{ ...step, qc }], [], 0), []);
	const failed = { ...step, qc: { ...qc, verdict: "fail" } };
	const first = c.take([], [failed], [], 0);
	assert.equal(first[0]?.row.seat, "qc");
	assert.equal(first[0]?.text, "工程1、品質検査で不合格です。");
	assert.deepEqual(c.take([], [failed], [], 0), []);
	assert.equal(c.take([], [{ ...step, qc: { ...qc, runId: "next", verdict: "inconclusive" } }], [], 0).length, 1);
});

test("voice age roles keep a node in one voice group and cover all slots", () => {
	assert.equal(roleOf({ ...base, seat: "supervisor" }), "supervisor");
	assert.deepEqual(
		Object.values(voices)
			.flat()
			.sort((a, b) => a - b),
		Array.from({ length: 30 }, (_, i) => i),
	);
	assert.equal(new Set(slots).size, 30);
	for (const pool of Object.values(voices)) assert.equal(pool.filter(femaleSlot).length, pool.length / 2);
	const cast = new Cast();
	for (let i = 0; i < 40; i++) {
		const group = (role: keyof typeof voices) => femaleSlot(Number(cast.assign(String(i), role).voice.slice(1)));
		const initial = group("implementer");
		for (const role of ["senior", "qc", "planner", "supervisor"] as const) assert.equal(group(role), initial);
	}
});
