import assert from "node:assert/strict";
import { it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { dispatchTool } from "../order.ts";
import { dispatchGoal, orderScope, repositoryOrder } from "../order-intent.ts";

const order = {
	target: "task_graph",
	intent: "run_now",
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
		{ ...order, target: "unknown" },
		{ ...order, evidence: "" },
		{ ...order, autoStart: true },
	])
		assert.ok(checkValue(schema, invalid));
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

it("binds the destination to owner text and local YOLO to the newest order", () => {
	const words = "プロジェクト作った。YOLOでディスパッチしてみて。";
	const before = ["ReaMierのAVX2と融合を比較したい"];
	const args = {
		...order,
		evidence: "ディスパッチしてみて",
		project: "reamier",
		mode: "yolo",
		modeEvidence: "YOLOで",
		context: "Compare AVX2 and fusion",
	} as const;
	assert.deepEqual(orderScope(words, before, args), { project: "reamier", mode: "yolo" });
	assert.equal(orderScope(words, [], args), undefined);
	assert.equal(orderScope(words, ["reamier-fork"], args), undefined);
	assert.equal(orderScope(words, before, { ...args, project: "sound" }), undefined);
	assert.equal(orderScope("ディスパッチしてみて", [...before, words], args), undefined);
	assert.equal(orderScope(words, before, { ...args, modeEvidence: "ディスパッチ" }), undefined);
	assert.deepEqual(orderScope(`ReaMierで${words}`, [], args), { project: "reamier", mode: "yolo" });
});

it("binds only an explicit project and literal complete path in this owner turn", () => {
	const source = String.raw`F:\_dev\Example_Render_Main`;
	const evidence = `Example3Dを「${source}」に紐付けて`;
	const args = { intent: "set_now" as const, project: "example3d", source, evidence };
	assert.deepEqual(repositoryOrder(evidence, args), { project: "example3d", source });
	assert.equal(repositoryOrder(evidence, { ...args, project: "example" }), undefined);
	assert.equal(repositoryOrder(evidence, { ...args, source: source.slice(0, -5) }), undefined);
	assert.equal(repositoryOrder(evidence, { ...args, intent: "other" }), undefined);
	assert.equal(repositoryOrder("別の依頼", args), undefined);
});
