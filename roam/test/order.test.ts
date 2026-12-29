import assert from "node:assert/strict";
import { it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { dispatchInstructions, dispatchTool } from "../order.ts";
import {
	checkOrder,
	confirmedProject,
	consistentDestination,
	dispatchGoal,
	repositoryOrder,
	resolveOrder,
} from "../order-intent.ts";

const order = {
	target: "task_graph",
	intent: "run_now",
	basis: "direct",
	mode: "default",
	evidence: "タスクグラフを実行してください",
	context: "",
} as const;

it("requires a complete structured decision and rejects the old free-form goal", () => {
	const schema = dispatchTool.parameters;
	assert.equal(checkValue(schema, order), undefined);
	for (const invalid of [
		{ goal: "Run a task graph" },
		...Object.keys(order).map((key) => Object.fromEntries(Object.entries(order).filter(([k]) => k !== key))),
		{ ...order, intent: true },
		{ ...order, basis: "guess" },
		{ ...order, mode: "admin" },
		{ ...order, target: "unknown" },
		{ ...order, evidence: "" },
		{ ...order, autoStart: true },
		{ ...order, publish: true },
	])
		assert.ok(checkValue(schema, invalid));
});

it("scopes the publication rule to Micromanager rather than all of Coding", () => {
	assert.doesNotMatch(dispatchInstructions, /(?:^|\. )Never (?:push|publish)\./iu);
	assert.match(dispatchInstructions, /Micromanager dispatch must never push or publish/iu);
	assert.match(dispatchInstructions, /Git requests outside a DAG[^.]*host and repository rules/iu);
});

it("does not dispatch a standalone Git request or treat it as accepting a previous graph offer", () => {
	const offer = "Shall I run the invoices parser DAG now with YOLO?";
	for (const words of ["Merge into main and push.", "main にマージしてPushしておいて"]) {
		const decision = { ...order, target: "other" as const, evidence: words, context: "Run the invoices DAG" };
		assert.equal(resolveOrder(words, [], decision), undefined);
		assert.equal(resolveOrder(words, [], decision, offer), undefined);
	}
});

it("preserves the full order including dependencies, exclusions and error handling", () => {
	for (const words of [
		"Node.jsの標準機能だけでタスクグラフを実行してください。\n異常時は標準エラーに説明を出してください。外部公開は不要です。",
		"受注と単価の読込を並行に作り、両方が完了したら集計するタスクグラフを実行してください。外部公開は不要です。",
		"タスクグラフを実行してください。外部公開はしないでください。",
	])
		assert.equal(dispatchGoal(words, order), words);
});

it("withholds even a matching quote if Coding reports a condition, withdrawal or different target", () => {
	assert.equal(
		dispatchGoal("両方が完了したらタスクグラフを実行してください。", { ...order, intent: "deferred" }),
		undefined,
	);
	assert.equal(
		dispatchGoal("タスクグラフを実行してください。やっぱり中止。", { ...order, intent: "no_order" }),
		undefined,
	);
	assert.equal(
		dispatchGoal("Run tests for the DAG editor.", { ...order, target: "other", evidence: "Run tests" }),
		undefined,
	);
});

it("uses only the current message as evidence and retains the owner's scope when resolving references", () => {
	const context = "Build an invoice preview and add tests.";
	const words = "Run that graph now. Keep it private.";
	for (const evidence of [" ", "Run a DAG", context, "Run that graph now. Keep it public."])
		assert.equal(dispatchGoal(words, { ...order, evidence, context }), undefined);
	assert.equal(
		dispatchGoal(words, { ...order, evidence: "Run that graph now", context }),
		`${words}\n\nReferenced work: ${context}`,
	);
});

it("never truncates a request to make room for context", () => {
	const words = order.evidence.padEnd(3000, "x");
	assert.equal(dispatchGoal(words, order), words);
	assert.equal(dispatchGoal(`${words}x`, order), undefined);
	assert.equal(dispatchGoal(words, { ...order, context: "More" }), undefined);
});

it("binds only an explicit project and literal complete path in this owner turn", () => {
	const source = String.raw`C:\work\demo\billing_main`;
	const evidence = `Billing2を「${source}」に紐付けて`;
	const args = { intent: "set_now" as const, project: "billing2", source, evidence };
	assert.deepEqual(repositoryOrder(evidence, args), { project: "billing2", source });
	assert.equal(repositoryOrder(evidence, { ...args, project: "billing" }), undefined);
	assert.equal(repositoryOrder(evidence, { ...args, source: source.slice(0, -5) }), undefined);
	assert.equal(repositoryOrder(evidence, { ...args, intent: "other" }), undefined);
	assert.equal(repositoryOrder("別の依頼", args), undefined);
});

const proposal =
	"Billing2の後続DAGで請求書の集計と印刷を修正し、独立QCとローカル統合を行います。\nこの方針で、両方ともYOLOで今から実行していいですか？";
const accept = {
	...order,
	basis: "accept",
	project: "billing2",
	evidence: "OK",
	mode: "yolo",
	modeEvidence: "YOLO",
	context: proposal,
} as const;

it("binds the full acceptance to the delivered proposal without a reply grammar", () => {
	for (const words of [
		"実行してYOLO",
		"実行して YOLO",
		"実行して、YOLO",
		"YOLOで実行して",
		"OK",
		"はい、お願いします！",
		"それでいこう",
		"Go ahead",
		"Sure, thanks!",
		"👍",
		"その手順でお願いします。\n準備から検証まで、よろしく。",
		"そのまま進めて".repeat(30),
		"Sí, adelante",
		"按刚才说的执行",
	]) {
		assert.deepEqual(resolveOrder(words, [], { ...accept, evidence: words }, proposal), {
			project: "billing2",
			mode: "yolo",
			confirmed: true,
			text: `${words}\n\nReferenced work: ${proposal}`,
		});
	}
});

it("does not make punctuation, markup, status language, or an example in the task an approval rule", () => {
	const context = "billing2 — verify the “待って” action and the ‘cancel’ translation, without publishing";
	const visible = `Earlier question: what about the example?\n\n**${context}**\nProceed now?`;
	const decision = { ...order, basis: "accept", project: "billing2", evidence: "それで！", context } as const;
	assert.deepEqual(resolveOrder(decision.evidence, [], decision, visible), {
		project: "billing2",
		confirmed: true,
		text: `それで！\n\nReferenced work: ${visible}`,
	});
});

it("requires actual delivery, the whole owner reply, visible scope and explicit mode evidence", () => {
	const pick = (change: Partial<Parameters<typeof checkOrder>[2]>, offer?: string) =>
		checkOrder("OK", ["billing2", proposal], { ...accept, ...change }, offer).reason;
	assert.equal(pick({}), "missing_offer");
	assert.equal(pick({}, "an unrelated answer"), "offer_quote");
	for (const [name, change] of [
		["not_run_now", { target: "other" }],
		["not_run_now", { intent: "deferred" }],
		["not_run_now", { intent: "no_order" }],
		["owner_quote", { evidence: "GO" }],
		["incomplete_reply", { evidence: "O" }],
		["offer_quote", { context: "" }],
		["offer_quote", { context: "billing2 改め別作業 YOLO" }],
		["offer_project", { project: undefined }],
		["offer_project", { project: "billing" }],
		["offer_project", { project: "other" }],
		["offer_project", { context: "YOLO" }],
		["project_id", { project: "../billing2" }],
		["offer_mode", { modeEvidence: "OK" }],
		["offer_mode", { modeEvidence: "集計" }],
		["offer_mode", { modeEvidence: undefined }],
		["offer_mode", { mode: "default" }],
	] as const)
		assert.equal(pick(change, proposal), name);
	assert.equal(pick({}, proposal.padEnd(3000, "x")), "goal_too_long");
	assert.equal(pick({}, `not-${proposal}`), "offer_project");
	const anchor = "billing2: use YOLO";
	assert.equal(pick({ context: anchor }, `${anchor}-test`), "offer_mode");
	assert.equal(pick({ context: anchor }, `${anchor}-test. Later, YOLO.`), "offer_mode");
	assert.equal(pick({ context: anchor }, `${anchor}-test. ${anchor}`), undefined);
	const changed = "OK for a different project";
	assert.equal(resolveOrder(changed, ["billing2"], accept, proposal), undefined);
	const manual = "billing2: do the integration after manual commit approval";
	assert.equal(resolveOrder("OK", [], { ...accept, context: manual }, manual), undefined);
	assert.equal(
		resolveOrder(
			"OK",
			[],
			{ ...accept, context: manual, mode: "review", modeEvidence: "manual commit approval" },
			manual,
		)?.mode,
		"review",
	);
});

it("does not infer approval, direct intent or overrides from language", () => {
	for (const [words, intent] of [
		["OK、でも待って", "deferred"],
		["OK if it passes", "deferred"],
		["OK、その後で", "deferred"],
		["承認しない", "no_order"],
		["実行して。中止します。", "no_order"],
		["YOLO", "no_order"],
		["実行してYOLO", "no_order"],
		["そのDAGを実行して", "deferred"],
	] as const) {
		const args = { ...accept, evidence: words, intent };
		assert.equal(resolveOrder(words, [], args, proposal), undefined);
		assert.equal(resolveOrder(words, [], { ...args, basis: "direct" }, proposal), undefined);
	}
	const other = "Run tests for the DAG editor.";
	assert.equal(resolveOrder(other, [], { ...order, target: "other", evidence: other }), undefined);
	assert.equal(resolveOrder("OK", [], { ...accept, basis: undefined as never }, proposal), undefined);
});

it("never borrows a stale destination, editor selection or partial project ID", () => {
	const projects = ["invoices", "inventory"];
	assert.equal(consistentDestination("inventoryでこのDAGを実行して", projects, "invoices"), false);
	assert.equal(consistentDestination("このDAGを実行して", projects, "invoices"), true);
	assert.equal(consistentDestination("invoicesで実行して", projects, "invoices"), true);
	assert.equal(confirmedProject("invoices: parser", projects, "invoices"), "invoices");
	assert.equal(confirmedProject("invoices: parser", projects, "inventory"), undefined);
	assert.equal(confirmedProject("invoices inventory", projects, "invoices"), undefined);
	assert.equal(confirmedProject("invoices-fork", projects), undefined);
	assert.deepEqual(resolveOrder(order.evidence, [], { ...order, project: "invoices" }), {
		text: order.evidence,
		project: "invoices",
		requireFolder: true,
	});
	assert.deepEqual(resolveOrder(order.evidence, [], order), { text: order.evidence });
});

it("a direct decision works for any language and is not vetoed by an earlier answer", () => {
	const context = "Fix invoice totals and preserve the regression cases.";
	for (const words of [
		"Billingのhandoffを続行　YOLO 最大並列",
		"そのチームで並行作業を開始してください！",
		"Weiter mit dem Team.",
		"直前の案ではなく、前に決めた内容で実行。",
		"まず調査、そのあとに全部実装して",
	]) {
		const decision = { ...order, context, evidence: words };
		assert.deepEqual(resolveOrder(words, [], decision, proposal), {
			text: `${words}\n\nReferenced work: ${context}`,
		});
	}
	assert.equal(
		resolveOrder("今やって", [], { ...order, evidence: "今やって", basis: "accept", context, project: "billing2" }),
		undefined,
	);
});

it("keeps mode and destination evidence separate from the language decision", () => {
	const words = "プロジェクト作った。YOLOでディスパッチしてみて。";
	const decision = {
		...order,
		evidence: "ディスパッチ",
		mode: "yolo",
		modeEvidence: "YOLOで",
		project: "ordertotals",
		context: "Compare line items.",
	} as const;
	const before = ["OrderTotalsの注文集計と明細を照合したい"];
	assert.deepEqual(resolveOrder(words, before, decision), {
		project: "ordertotals",
		mode: "yolo",
		text: `${words}\n\nReferenced work: ${decision.context}`,
	});
	assert.equal(resolveOrder(words, [], decision)?.requireFolder, true);
	assert.equal(resolveOrder(words, ["ordertotals-fork"], decision)?.requireFolder, true);
	assert.equal(resolveOrder(words, before, { ...decision, context: "" })?.requireFolder, true);
	assert.equal(resolveOrder("ディスパッチ", [...before, words], decision), undefined);
	assert.equal(resolveOrder(words, before, { ...decision, modeEvidence: "ディスパッチ" }), undefined);
	assert.equal(resolveOrder("YOLO-testでディスパッチ", before, { ...decision, modeEvidence: "YOLO-test" }), undefined);
	assert.equal(resolveOrder("YOLO-testでディスパッチ", before, { ...decision, modeEvidence: "YOLO" }), undefined);
	assert.equal(resolveOrder(`OrderTotalsで${words}`, [], decision)?.requireFolder, undefined);
	const manual = "今すぐ実行、各コミットは先に確認します。";
	assert.equal(
		resolveOrder(manual, [], {
			...order,
			evidence: "今すぐ実行",
			mode: "review",
			modeEvidence: "各コミットは先に確認します",
		})?.mode,
		"review",
	);
});
