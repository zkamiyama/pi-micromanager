import assert from "node:assert/strict";
import { it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { dispatchTool } from "../order.ts";
import { dispatchGoal } from "../order-intent.ts";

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
