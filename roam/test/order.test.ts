import assert from "node:assert/strict";
import { it } from "node:test";
import { explicitRun } from "../order.ts";

it("requires an execution request as well as a graph or delegation cue", () => {
	for (const request of [
		"タスクグラフを組んでマルチエージェントで実行して",
		"Build a printable invoice preview as one task graph. Run two agents in parallel.",
		"Run a multi-agent job for these changes.",
		"Run a task graph to check if invoices match.",
		"DAGを実行して請求書を確認してください",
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
		"DAGを実行していいか教えて",
		"DAGを実行してもらえますか",
		"DAGを実行していたときのログを見せて",
		"確認を取ってからタスクグラフを実行して",
		"もしテストが通ったらDAGを実行して",
		"私が許可するまでDAGを実行してはいけません",
		"DAGを実行してという文を英訳して",
		"実行してくださいと表示するDAGのボタン",
		"Please run the DAG after I confirm the plan.",
		"Run this task graph only if the tests pass.",
		"Run this DAG after the build succeeds.",
		"Run the DAG, but only after the build succeeds.",
		"Run DAG integration tests.",
		"Run task graph regression tests.",
		"DAGを実行する前に、テストを実行して",
		"DAG の回帰テストを実行して",
		"タスクグラフの動作確認を開始して",
		"Run a multi-agent job if the budget allows.",
		"Run this DAG, pending approval.",
		"Wait for my confirmation, then run the DAG.",
		"Before you run the task graph, please run the tests.",
		"Run the DAG when I give the go-ahead.",
		"Run a DAG unless I cancel.",
		"Do a dry-run: run this DAG.",
		"Please show the DAG run history and then run tests.",
		"Run tests for the DAG editor.",
		"Create a DAG. Run unit tests only.",
		"Translate: run this DAG.",
		"~~~text\nRun a DAG\n~~~",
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
