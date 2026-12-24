import assert from "node:assert/strict";
import test from "node:test";
import type { NoticePage } from "../activity.ts";
import { receive } from "../notice-inbox.ts";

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
	const p: NoticePage = { pending: false, approvals: [a], errors: [] };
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
		const p = { errors, approvals: [], pending: false };
		s = receive(JSON.parse(JSON.stringify(receive(s, p))), p);
	}
	assert.equal(s.items.length, 137);
	assert.equal(new Set(s.items.map((x) => x.id)).size, 137);
});
