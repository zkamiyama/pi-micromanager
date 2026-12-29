import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { type LaunchReport, launchNote, parseLaunches } from "../launch-report.ts";
import { statusTool } from "../order.ts";
import { resolveOrder } from "../order-intent.ts";
import { Work } from "../workspace-api.ts";

const requestId = randomUUID();
const row: LaunchReport = {
	requestId,
	claimed: true,
	phase: "failed",
	stage: "validation",
	failedAt: "validation",
	timeline: ["claimed", "planner", "validation"],
	batch: false,
	launch: "not_recorded",
};
it("keeps diagnostics off the browser remote and rejects malformed, conflicting or cross-receipt summaries", () => {
	const encode = (...items: unknown[]) => JSON.stringify({ items, partial: false });
	assert.deepEqual(parseLaunches(encode(row), requestId).items, [row]);
	assert.ok(checkValue(Work, { instance: randomUUID(), op: "goal.diagnostics", payload: "{}" }));
	assert.equal(checkValue(statusTool.parameters, { evidence: "which request", requestId }), undefined);
	assert.ok(checkValue(statusTool.parameters, { evidence: "which request", requestId: "no" }));
	for (const change of [
		{ requestId: randomUUID() },
		{ timeline: ["provider"] },
		{ error: "private" },
		{ stage: "arbitrary" },
		{ launch: "started" },
		{ launch: "no_work" },
		{ failedAt: "decode" },
		{ timeline: Array(65).fill("validation") },
	])
		assert.throws(() => parseLaunches(encode({ ...row, ...change }), requestId));
	assert.throws(() => parseLaunches(encode(row, row)));
	assert.throws(() => parseLaunches("{"));
	assert.match(launchNote(requestId, row), /firstFailure=validation.*phase=failed.*Do not resubmit/);
	assert.match(launchNote(randomUUID(), row), /Outcome unknown/);
});

it("does not weaken approval rules for a decorated launch question or unrelated status language", () => {
	const ask =
		"invoices の仕様書第3節の5項目を実測・原因特定・修正・再測定し、独立QC合格分だけをローカル統合する後続DAGを今から実行しますか？";
	const answer = "実行して";
	const order = { target: "task_graph", intent: "run_now", evidence: answer, context: "" } as const;
	assert.equal(resolveOrder(answer, [], order, ask)?.confirmed, true);
	assert.equal(resolveOrder(answer, [], order, `既存の設定はYOLOです。\n\n**${ask}**`), undefined);
	assert.equal(resolveOrder(answer, [], order, `前の結果は \`abc\`。\n\n${ask}`), undefined);
});

it("projects a verified field and correction without accepting exception text or unbound indexes", () => {
	const steps = { ...row, stage: "steps", failedAt: "steps", timeline: ["claimed", "steps"] };
	const reason = { code: "hyb_series_unavailable", task: 1, step: 2 };
	const page = (item: unknown) => parseLaunches(JSON.stringify({ items: [item], partial: false }), requestId);
	const valid = page({ ...steps, reason }).items[0];
	const note = launchNote(requestId, valid);
	assert.match(note, /hyb_series_unavailable/);
	assert.match(note, /Step 2/);
	assert.match(note, /DirectScene/);
	assert.match(note, /Do not resubmit/);
	for (const bad of [
		{ code: "PRIVATE" },
		{ ...reason, step: 9 },
		{ ...reason, task: 0 },
		{ ...reason, step: "2" },
		{ ...reason, message: "PRIVATE" },
		{ ...reason, code: "invalid_goal" },
		{ code: "invalid_dependencies", task: 1 },
		{ code: "invalid_dependencies", step: 1 },
		{ ...reason, code: "model_error" },
	])
		assert.throws(() => page({ ...steps, reason: bad }));
	for (const bad of [
		{ ...steps, failedAt: undefined },
		{ ...steps, timeline: ["steps"] },
		{ ...steps, phase: "planning" },
		{ ...steps, batch: true, launch: "unconfirmed" },
		row,
	])
		assert.throws(() => page({ ...bad, reason }));
	assert.equal(page(steps).items[0]?.reason, undefined);
	assert.match(launchNote(requestId, page(steps).items[0]), /No rejection detail recorded/);
	assert.ok(note.length <= 500);
	assert.doesNotMatch(launchNote(randomUUID(), valid), /hyb_series|DirectScene/);
});
