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
