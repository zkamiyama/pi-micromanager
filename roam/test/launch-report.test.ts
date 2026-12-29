import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { describeRejection, validRejection } from "../launch-rejection.ts";
import { type LaunchReport, launchNote, parseLaunches } from "../launch-report.ts";
import { statusTool } from "../order.ts";
import { resolveOrder } from "../order-intent.ts";
import { statusDelay } from "../order-server.ts";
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

it("observes long plans without resubmitting or interpreting the observation limit as completion", () => {
	assert.equal(statusDelay(0, "planning"), 1000);
	assert.equal(statusDelay(106_000, "planning"), 3000);
	assert.equal(statusDelay(5 * 180_000 + 4 * 10_000, "starting"), 3000);
	assert.equal(statusDelay(959_900, "planning"), 100);
	assert.equal(statusDelay(960_000, "starting"), 0);
	for (const phase of ["unknown", "failed", "answer", "complete", "review"]) assert.equal(statusDelay(0, phase), 0);
});

it("accepts only bounded per-request call timings and distinguishes deadline, cancellation and provider errors", () => {
	const call = { phase: "read_or_plan", startedAt: 1, budgetMs: 180000, elapsedMs: 5, outcome: "document" };
	const final = { ...call, phase: "plan", outcome: "timeout", elapsedMs: 180001 };
	const page = (plannerCalls: unknown[], stage = "model_error", code = "model_timeout") =>
		JSON.stringify({
			items: [
				{
					...row,
					timeline: ["claimed", "provider", stage],
					stage,
					failedAt: stage,
					reason: { code },
					plannerCalls,
				},
			],
			partial: false,
		});
	const calls = [call, call, call, call, final];
	const report = parseLaunches(page(calls), requestId).items[0];
	assert.deepEqual(report?.plannerCalls, calls);
	assert.match(launchNote(requestId, report), /model_timeout.*deadline/);
	assert.throws(() => parseLaunches(page(calls)));
	for (const bad of [
		[],
		[...calls, final],
		[final, call],
		[call, call, call, call, call],
		[{ ...call, startedAt: 0 }],
		[{ ...final, error: "private" }],
		[{ ...final, outcome: "unknown" }],
		[{ ...final, outcome: "pending" }],
		[{ ...final, elapsedMs: -1 }],
	])
		assert.throws(() => parseLaunches(page(bad), requestId));
	for (const code of ["model_timeout", "model_cancelled", "model_provider_error", "model_error"] as const) {
		assert.equal(validRejection({ code }, "model_error"), true);
		assert.equal(validRejection({ code }, "context"), false);
		assert.ok(describeRejection({ code }, true));
	}
	for (const code of ["document_timeout", "document_failed"] as const) {
		assert.equal(validRejection({ code }, "context"), true);
		assert.equal(validRejection({ code }, "model_error"), false);
	}
});

it("keeps explicit mode evidence separate from incidental status language and formatting", () => {
	const ask =
		"invoices の請求額の端数処理を修正して回帰テストを追加し、独立QC合格分だけをローカル統合する後続DAGを今から実行しますか？";
	const answer = "実行して";
	const order = {
		target: "task_graph",
		intent: "run_now",
		basis: "accept",
		project: "invoices",
		mode: "default",
		evidence: answer,
		context: ask,
	} as const;
	assert.equal(resolveOrder(answer, [], order, ask)?.confirmed, true);
	const status = `既存の設定はYOLOです。\n\n**${ask}**`;
	assert.equal(resolveOrder(answer, [], order, status)?.confirmed, true);
	assert.equal(resolveOrder(answer, [], order, status)?.mode, undefined);
	assert.equal(resolveOrder(answer, [], { ...order, mode: "yolo", modeEvidence: "YOLO" }, status), undefined);
	assert.equal(resolveOrder(answer, [], order, `前の結果は \`abc\`。\n\n${ask}`)?.confirmed, true);
});

it("projects a verified field and correction without accepting exception text or unbound indexes", () => {
	const steps = { ...row, stage: "steps", failedAt: "steps", timeline: ["claimed", "steps"] };
	const reason = { code: "profile_unavailable", task: 1, step: 2 } as const;
	const page = (item: unknown) => parseLaunches(JSON.stringify({ items: [item], partial: false }), requestId);
	const valid = page({ ...steps, reason }).items[0];
	const note = launchNote(requestId, valid);
	assert.match(note, /\[profile_unavailable\] Plan 1 · Step 2 · resource: .*Do not substitute/);
	assert.match(note, /Do not resubmit/);
	assert.match(describeRejection(reason, true)!, /計画 1 · 工程 2 · resource: .*代替せず/);
	const plan = page({ ...steps, reason: { code: reason.code, task: 1 } }).items[0];
	assert.match(plan.diagnosis!, /Plan 1 · resource: .*profile is unavailable/);
	for (const bad of [
		{ ...reason, code: "unknown_profile_error" },
		{ code: reason.code },
		{ ...reason, task: 7 },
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
	assert.doesNotMatch(launchNote(randomUUID(), valid), /profile_unavailable|verification profile/);
});

it("binds profile diagnostics to the right plan or step in both languages", () => {
	for (const [code, scope, en, ja] of [
		["ambiguous_profile", "plan", /ambiguous/, /曖昧/],
		["profile_conflict", "plan", /conflicts/, /矛盾/],
		["profile_separate", "step", /criteria: .*separate step/, /criteria: .*別の工程/],
		["profile_not_requested", "step", /not explicitly requested/, /明示的に依頼されていません/],
		["physical_excluded", "step", /excluded resource/, /除外されたリソース/],
		["physical_missing", "plan", /required measurement/, /実測工程/],
		["windows_unavailable", "step", /Windows verification/, /Windows検証/],
		["invalid_resource", "step", /resource: .*execution environment/, /resource: .*実行環境/],
		["invalid_lane", "step", /constraints: .*verification label/, /constraints: .*検証ラベル/],
	] as const) {
		const plan = { code, task: 6 };
		const step = { ...plan, step: 8 };
		const reason = scope === "plan" ? plan : step;
		assert.equal(validRejection(reason, "steps"), true);
		assert.equal(validRejection(reason, "destination"), false);
		assert.equal(describeRejection(scope === "plan" ? step : plan), undefined);
		assert.match(describeRejection(reason)!, en);
		assert.match(describeRejection(reason, true)!, ja);
	}
});
