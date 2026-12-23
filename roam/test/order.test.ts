import assert from "node:assert/strict";
import { it } from "node:test";
import { explicitRun } from "../order.ts";

it("requires an execution request as well as a graph or delegation cue", () => {
	for (const request of [
		"タスクグラフを組んでマルチエージェントで実行して",
		"Build a printable invoice preview as one task graph. Run two agents in parallel.",
		"Run a multi-agent job for these changes.",
	])
		assert.equal(explicitRun(request), true, request);
	for (const request of [
		"DAGについて教えて",
		"タスクグラフを実行できる？",
		"マルチエージェントで実行しないで",
		"How do I run a task graph?",
		"Do not run a DAG",
		"Explain how to run a task graph",
		"Implement invoice taxes",
		"Draft a task graph",
		"Build a task graph for later",
		"Run a DAG?",
		"タスクグラフで実行してほしくない",
		"Build a task graph but do not execute it.",
	])
		assert.equal(explicitRun(request), false, request);
});

it("does not turn a mention, quoted instruction or withdrawal into permission to start", () => {
	for (const request of [
		"Cancel the DAG run.",
		"Please stop the task graph run.",
		"Show me the latest multi-agent run.",
		"How do I run a task graph",
		"Run a DAG after I approve it.",
		"Run this DAG later.",
		"Run this DAG only after my approval.",
		"Please run this DAG if needed.",
		"DAGを実行していません",
		"DAGを実行しているか確認して",
		"タスクグラフを実行してほしくありません",
		"DAG の実行をお願いしません",
		"明日DAGを実行して",
		"Run a task graph. Actually, cancel the run.",
		"Quote “Run a task graph.”",
		"Translate 'Run a task graph' into Japanese.",
		"Copy this message:\n> Run the DAG",
		"Put `Run a DAG` on the button.",
		"タスクグラフの実行状況を教えて",
		"DAGの実行を中止してください",
		"DAGの実行は保留",
		"マルチエージェントで実行して。やっぱり中止して。",
		"タスクグラフを実行してもいいか確認して",
		"「タスクグラフを実行して」と書いて",
	])
		assert.equal(explicitRun(request), false, request);
});

it("keeps direct orders actionable when the work itself concerns cancellation or quoted text", () => {
	for (const request of [
		"Please build and run a multi-agent task graph to add a cancel button.",
		"Create a task graph and run this with multiple agents.",
		"Run a DAG to translate ‘Cancel this order’ into Japanese.",
		"DAGを実行して停止ボタンを追加してください",
		"マルチエージェントで「中止」を実装して",
	])
		assert.equal(explicitRun(request), true, request);
});
