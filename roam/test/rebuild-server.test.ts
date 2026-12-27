import assert from "node:assert/strict";
import { it } from "node:test";
import { approveAndResume } from "../rebuild-server.ts";
import type { Command, Outcome, Snapshot } from "../wire.ts";
import type { Work, WorkReply } from "../workspace-api.ts";

const instance = "first";
const scope = { project: "demo", workflowId: "plan", revision: 12, generation: 5, taskId: "api" };
const command: Work = { instance, op: "node.approveAndResume", payload: JSON.stringify(scope) };
const snapshot = (after: boolean): Snapshot => ({
	version: 1,
	mode: "workspace",
	instance,
	truncated: false,
	flows: [
		{
			project: scope.project,
			id: scope.workflowId,
			title: "Build",
			revision: after ? 13 : 12,
			generation: 5,
			canResume: true,
			canPause: false,
			scheduling: "paused",
			approvals: [],
			steps: [
				{
					id: scope.taskId,
					title: "Trace",
					role: "implementer",
					status: after ? "held" : "needs_human",
					attempts: 5,
					qcRounds: 5,
					dependsOn: [],
					qc: { verdict: "fail", headSha: "a".repeat(40), runId: "qc-api-5" },
				},
			],
		},
	],
});
const ok = (value: unknown): WorkReply => ({ ok: true, value: JSON.stringify(value) });
function fixture() {
	const frames = [snapshot(false), snapshot(true)];
	const actions: unknown[] = [];
	const controller = new AbortController();
	const result = {
		decision: ok({ approved: true }),
		info: ok({ amendment: { id: "supervisor-rebuild", status: "activated" } }),
		resume: "ok" as Outcome,
	};
	const studio = {
		snapshot: async () => frames.shift() ?? null,
		work: async (_home: string, cmd: Work) => {
			actions.push([cmd.op, cmd.instance, JSON.parse(cmd.payload)]);
			return cmd.op === "node.rebuild" ? result.decision : result.info;
		},
		send: async (_home: string, input: Command) => {
			actions.push(input);
			return result.resume;
		},
	};
	async function run(input = command) {
		const receipt = await approveAndResume("fixture", input, controller.signal, studio);
		return receipt.ok ? JSON.parse(receipt.value) : null;
	}
	return { frames, result, controller, actions, studio, run };
}
const approval = ["node.rebuild", instance, { ...scope, approve: true }];
const read = ["node.info", instance, { ...scope, revision: 13 }];
const resume = {
	instance,
	project: scope.project,
	workflowId: scope.workflowId,
	revision: 13,
	generation: 5,
	action: "resume",
};

it("schedules exactly once with the post-decision revision and original generation; replays cannot start", async () => {
	const x = fixture();
	assert.deepEqual(await x.run(), { approved: true, resume: "ok" });
	x.frames.push(snapshot(true));
	assert.equal(await x.run(), null);
	assert.deepEqual(x.actions, [approval, read, resume]);
});

it("does not turn a plain decision, changed scope or unrelated hold into consent to resume", async () => {
	for (const c of [
		{ ...command, op: "node.rebuild" as const },
		{ ...command, payload: JSON.stringify({ ...scope, approve: false }) },
		{ ...command, instance: "later" },
		{ ...command, payload: "{}" },
	]) {
		const x = fixture();
		assert.equal(await x.run(c), null);
		assert.deepEqual(x.actions, []);
	}
	const x = fixture();
	x.frames[0].flows[0].steps[0].status = "held";
	assert.equal(await x.run(), null);
	assert.deepEqual(x.actions, []);
});

it("never starts after a refused, lost, malformed or contradictory approval", async () => {
	for (const response of [
		{ ok: false as const, error: "lost" },
		ok({ approved: false }),
		ok({ approved: 1 }),
		ok({ approved: true, unexpected: true }),
		{ ok: true as const, value: "?" },
	]) {
		const x = fixture();
		x.result.decision = response;
		assert.equal(await x.run(), null);
		assert.deepEqual(x.actions, [approval]);
	}
});

it("honors an intervening operator pause, replacement, new QC, active work or disabled Resume", async () => {
	const changes: ((s: Snapshot) => void)[] = [
		(s) => {
			s.instance = "other";
		},
		(s) => {
			s.truncated = true;
		},
		(s) => {
			s.flows[0].project = "other";
		},
		(s) => {
			s.flows[0].id = "other";
		},
		(s) => {
			s.flows[0].generation = 6;
		},
		(s) => {
			s.flows[0].revision = 14;
		},
		(s) => {
			s.flows[0].canResume = false;
		},
		(s) => {
			s.flows[0].scheduling = "running";
		},
		(s) => {
			s.flows[0].steps[0].status = "ready";
		},
		(s) => {
			s.flows[0].steps[0].active = 1;
		},
		(s) => {
			s.flows[0].steps[0].qc = undefined;
		},
		(s) => {
			s.flows[0].steps[0].attempts++;
		},
		(s) => {
			s.flows[0].steps[0].qcRounds++;
		},
		(s) => {
			s.flows[0].approvals.push({
				id: "pending",
				taskId: "api",
				runId: "run",
				headSha: "a".repeat(40),
				action: "git.commit",
				target: "abc",
			});
		},
	];
	for (const change of changes) {
		const x = fixture();
		change(x.frames[1]);
		assert.deepEqual(await x.run(), { approved: true, resume: "stale" });
		assert.deepEqual(x.actions, [approval]);
	}
});

it("requires the exact activated amendment and a live owner through the final check", async () => {
	for (const info of [
		{},
		{ amendment: { id: "other", status: "activated" } },
		{ amendment: { id: "supervisor-rebuild", status: "armed" } },
	]) {
		const x = fixture();
		x.result.info = ok(info);
		assert.deepEqual(await x.run(), { approved: true, resume: "stale" });
		assert.deepEqual(x.actions, [approval, read]);
	}
	const x = fixture();
	const work = x.studio.work;
	x.studio.work = async (home, input) => {
		const reply = await work(home, input);
		if (input.op === "node.info") x.controller.abort();
		return reply;
	};
	assert.deepEqual(await x.run(), { approved: true, resume: "stale" });
	assert.deepEqual(x.actions, [approval, read]);
});

it("preserves the recorded approval when Start refuses or loses its receipt; never retries", async () => {
	for (const outcome of ["stale", "denied", "unknown"] as const) {
		const x = fixture();
		x.result.resume = outcome;
		assert.deepEqual(await x.run(), { approved: true, resume: outcome });
		assert.deepEqual(x.actions, [approval, read, resume]);
	}
});
