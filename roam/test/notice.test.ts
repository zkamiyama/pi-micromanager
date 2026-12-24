import assert from "node:assert/strict";
import test from "node:test";
import type { NoticePage } from "../activity.ts";
import { type Guard, type History, receive, subscribe } from "../notice-inbox.ts";

test("duplicate and empty pages cannot replay, and a decision retracts a queued request", () => {
	const a = {
		id: "r",
		taskId: "a",
		runId: "r",
		action: "git.commit",
		seq: 1,
		state: "pending",
		event: "pending",
	} as const;
	const p: NoticePage = { origin: "one", pending: false, approvals: [a], errors: [] };
	const initial = { errors: 0, requests: 0, items: [], since: 0 };
	const first = receive(initial, p);
	assert.equal(first.items.length, 1);
	const claimed = { ...first, items: [] };
	assert.deepEqual(receive(receive(claimed, { ...p, approvals: [] }), p), claimed);
	const resolved = receive(first, { ...p, approvals: [{ ...a, state: "approved", event: "approved", seq: 2 }] });
	assert.equal(receive(resolved, p).items.length, 0);
	assert.equal(receive(initial, { ...p, approvals: [{ ...a, state: "approved" }] }).items.length, 0);
});
test("reconnect after every page with duplicate retries retains 137 unique receipts", () => {
	let s: ReturnType<typeof receive> = { since: 0, errors: 0, requests: 0, items: [] };
	for (let i = 0; i < 137; i += 64) {
		const errors = Array.from({ length: Math.min(64, 137 - i) }, (_, j) => ({
			seq: 2 * (i + j) + 1,
			taskId: "a",
			runId: "r",
			seat: "qc",
			at: 1,
		}));
		const p = { origin: "one", errors, approvals: [], pending: false };
		s = receive(JSON.parse(JSON.stringify(receive(s, p))), p);
	}
	assert.equal(s.items.length, 137);
	assert.equal(new Set(s.items.map((x) => x.id)).size, 137);
});

test("reconnect, competing tabs, separate profiles and resolution during synthesis", async () => {
	const profile = (): History => {
		const heard = new Set<string>();
		return async (key, write) => {
			if (heard.has(key)) return false;
			if (write) heard.add(key);
			return true;
		};
	};
	const desktop = profile(),
		phone = profile();
	let pending = true;
	const connect = async (history: History, scope = "project/workflow", position = 0) => {
		const guards: Guard[] = [];
		const stop = subscribe(
			scope,
			async ({ check }) => ({
				origin: "stable",
				start: { errors: position, requests: position },
				pending: !!check && pending,
				errors: [],
				approvals: [
					{
						id: "request",
						taskId: "a",
						runId: "r",
						action: "git.commit",
						seq: 1,
						state: "pending",
						event: "pending",
					},
				],
			}),
			(_row, _text, guard) => {
				guards.push(guard);
				return true;
			},
			() => [],
			() => assert.fail("unexpected storage error"),
			history,
		);
		await new Promise((resolve) => setTimeout(resolve, 0));
		return { guards, stop };
	};
	const a = await connect(desktop),
		b = await connect(desktop),
		c = await connect(phone);
	try {
		assert.deepEqual(await Promise.all([a, b, c].map((x) => x.guards[0]?.())), [true, false, true]);
	} finally {
		a.stop();
		b.stop();
		c.stop();
	}
	const late = await connect(profile(), "project/workflow", 1);
	late.stop();
	assert.equal(late.guards.length, 0);
	const after = await connect(desktop);
	after.stop();
	assert.equal(after.guards.length, 0);
	const other = await connect(desktop, "other/workflow");
	try {
		pending = false;
		assert.equal(await other.guards[0]?.(), false);
	} finally {
		other.stop();
	}
});
