import assert from "node:assert/strict";
import { once } from "node:events";
import { chmod, mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { conversationId, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import {
	owner,
	ROOT_CONVERSATION,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall, LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import { controls } from "../control-targets.ts";
import { DagEntry, eventFacts, noticeIdentity, retryOffer } from "../dag-event.ts";
import type { HomeCards } from "../home-api.ts";
import type { NodeInfo } from "../node-api.ts";
import { mmPlugin } from "../plugin.ts";
import { Routes } from "../return-server.ts";
import type { Flow, Snapshot } from "../wire.ts";
import { installedPlugin } from "./installed.ts";

const receipt = "645a11d3-ef22-4171-b667-999a13bb30de";
const workflow = `wk-b${receipt}-0`;
const task = "step-4";
const scope = { project: "demo", workflowId: workflow, revision: 7, generation: 2 };
const flow: Flow = {
	project: scope.project,
	id: workflow,
	title: "Build",
	revision: 7,
	generation: 2,
	scheduling: "running",
	canPause: true,
	canResume: false,
	approvals: [],
	steps: [{ id: task, title: "SDK", role: "implementer", status: "waiting", attempts: 1, dependsOn: [], qcRounds: 0 }],
};
const snap: Snapshot = {
	version: 1,
	instance: "one",
	mode: "workspace",
	flows: [flow],
	projects: ["demo"],
	truncated: false,
};
const card = {
	id: "1".repeat(64),
	key: "2".repeat(64),
	kind: "clarification" as const,
	taskId: task,
	question: "Which SDK?",
	advice: "No fallback",
	status: "missing · Criterion 1 · 0 downstream",
	criteria: ["Check SDK 26.03"],
	options: [{ id: "clarify", label: "Answer" }],
};
const frame: HomeCards = {
	...scope,
	title: "Test",
	enabled: true,
	complete: false,
	running: 0,
	passed: 0,
	total: 1,
	truncated: false,
	cards: [card],
};
const first = controls(snap, flow, frame)[0]!.view;
const active: Flow = { ...flow, steps: [{ ...flow.steps[0]!, status: "running" }] };
const moving: HomeCards = { ...frame, cards: [], running: 1 };
const node: NodeInfo = {
	description: "Build",
	criteria: [],
	qcBudget: 1,
	actions: ["steer", "followUp"],
	activity: [],
	runs: [{ seat: "implementer", phase: "running", runId: "run-a", target: "9".repeat(64), model: "faux" }],
};
const pause: Flow = {
	...flow,
	scheduling: "paused",
	canPause: false,
	canResume: true,
	steps: [{ ...flow.steps[0]!, status: "ready" }],
};
const stopped = { ...frame, cards: [], enabled: false };

// Home hides the buttons when the title is private. Task Graph can still
// resume scheduling without deciding a post or disclosing that title.
const queuedFlow: Flow = {
	...pause,
	title: "[withheld]",
	steps: [
		{ ...pause.steps[0]!, status: "queued", active: 0 },
		{ ...pause.steps[0]!, id: "step-5", status: "running", active: 0 },
		{ ...pause.steps[0]!, id: "step-6", status: "queued", active: 0 },
	],
};
const pauseCard = {
	kind: "paused" as const,
	id: "3".repeat(64),
	key: "4".repeat(64),
	taskId: "step-6",
	question: "2 replies are queued. Resume scheduling?",
	advice: "All eligible steps can start.",
	options: [],
};
const queuedHome: HomeCards = { ...stopped, title: queuedFlow.title, total: 3, cards: [pauseCard] };

const exhausted: Flow = {
	...pause,
	steps: [{ ...flow.steps[0]!, status: "needs_human", attempts: 5, qcRounds: 0 }],
};
const retry = {
	...pauseCard,
	taskId: task,
	kind: "intervention" as const,
	question: "Goal unverified.",
	advice: "One attempt left. Separate Start required.",
	options: [
		{ id: "continue", label: "Keep sessions" },
		{ id: "reset-qc", label: "Fresh QC" },
		{ id: "reset-all", label: "Fresh pair" },
		{ id: "rethink", label: "Reconsider" },
	],
};
const mixed: Flow = {
	...queuedFlow,
	steps: [exhausted.steps[0]!, ...queuedFlow.steps.slice(1).map((s) => ({ ...s, status: "queued" }))],
};
const shared = {
	...queuedHome,
	localControl: "siblings" as const,
	cards: [pauseCard, { ...retry, id: "5".repeat(64), key: "6".repeat(64), options: [] }],
};
it("shares only a host-proved sibling Start with two queued replies and an exhausted step", () => {
	const offered = controls(snap, mixed, shared);
	assert.deepEqual(
		offered.map((i) => i.view.action),
		["resume"],
	);
	assert.deepEqual(controls(snap, mixed, { ...shared, localControl: "yolo" }), []);
	assert.deepEqual(controls(snap, mixed, { ...shared, localControl: undefined }), []);
	for (const kind of ["review", "permission", "recovery", "compare"] as const)
		assert.deepEqual(controls(snap, mixed, { ...shared, cards: [pauseCard, { ...shared.cards[1]!, kind }] }), []);
	for (const status of ["held", "stopping", "uncertain", "failed"])
		assert.deepEqual(
			controls(snap, { ...mixed, steps: [{ ...mixed.steps[0]!, status }, ...mixed.steps.slice(1)] }, shared),
			[],
		);
	assert.deepEqual(controls(snap, mixed, { ...shared, running: 1 }), []);
	assert.deepEqual(controls(snap, mixed, { ...shared, cards: [pauseCard, pauseCard] }), []);
	assert.deepEqual(controls(snap, mixed, { ...shared, truncated: true }), []);
	assert.deepEqual(controls(snap, { ...mixed, canResume: false }, shared), []);
	assert.notEqual(
		controls(snap, mixed, { ...shared, cards: [{ ...pauseCard, key: "7".repeat(64) }, shared.cards[1]!] })[0]?.view
			.binding,
		offered[0]?.view.binding,
	);
});
const labels = retry.options.map((o) => o.label);
const retryFrame: HomeCards = { ...stopped, cards: [retry], notifyChat: true };

it("binds the exact live choices or sealed proposal, not guessed decisions", () => {
	const local = { ...retryFrame, localControl: "yolo" as const };
	const targets = controls(snap, exhausted, local, task);
	assert.equal(controls(snap, flow, { ...frame, localControl: "yolo" }, task)[0]?.view.criterion, card.criteria[0]);
	assert.deepEqual(
		controls(snap, active, { ...moving, localControl: "yolo" }).map((x) => x.view.action),
		["pause"],
	);
	assert.deepEqual(
		targets.map((t) => t.view.choice),
		retry.options.map((o) => o.id),
	);
	assert.equal(new Set(targets.map((t) => t.view.binding)).size, 4);
	assert.deepEqual(controls(snap, exhausted, { ...local, cards: [retry, retry] }, task), []);
	const qc = { verdict: "fail" as const, headSha: "a".repeat(40), runId: "qc-step-4-5" };
	const f = { ...exhausted, steps: [{ ...exhausted.steps[0]!, qc }] };
	const proposal = {
		...local,
		cards: [{ ...retry, title: "SDK", options: [], status: "Rebuild decision required", criteria: node.criteria }],
	};
	const info = {
		...node,
		rebuild: { profile: "known", direction: "Investigate failure", investigations: ["One"] },
		runs: [{ ...qc, phase: "sealed", seat: "qc", model: "test" }],
	};
	assert.deepEqual(
		controls(snap, f, proposal, task, info).map((t) => t.view.choice),
		["approveAndResume", "decline"],
	);
	assert.deepEqual(controls(snap, f, proposal, task, { ...info, runs: [] }), []);
	assert.deepEqual(
		controls(snap, f, proposal, task, { ...info, rebuild: { ...info.rebuild, profile: "[withheld]" } }),
		[],
	);
});
it("asks Coding for its own explained recommendation using only the live retry offer", () => {
	const facts = eventFacts(retryFrame, retry, exhausted);
	assert.deepEqual(facts && "choices" in facts && facts.choices, labels);
	assert.deepEqual(facts && "retry" in facts && facts.retry, { attempts: 5, qcRounds: 0 });
	assert.doesNotMatch(JSON.stringify(facts), /reset-qc|reset-all|binding/);
	assert.equal(eventFacts({ ...retryFrame, notifyChat: false }, retry, exhausted), undefined);
	assert.equal(eventFacts({ ...retryFrame, truncated: true }, retry, exhausted), undefined);
	assert.deepEqual(controls(snap, exhausted, retryFrame), []);
});

it("does not let a wait consume the retry notice or infer options from the budget", () => {
	const waiting = { ...retry, options: [] };
	assert.notEqual(noticeIdentity(waiting, exhausted), noticeIdentity(retry, exhausted));
	assert.equal(noticeIdentity(waiting, exhausted), noticeIdentity({ ...waiting, id: "rotated" }, exhausted));
	assert.equal(noticeIdentity(retry, exhausted), retry.key);
	assert.equal(noticeIdentity({ ...waiting, status: "Rebuild decision required" }, exhausted), retry.key);
	assert.equal(noticeIdentity(waiting, pause), retry.key);
	assert.equal(retryOffer(retryFrame, waiting, exhausted), undefined);
	const only = { ...retry, options: [retry.options[3]!], report: "x".repeat(540) };
	const limited = retryOffer({ ...retryFrame, cards: [only] }, only, exhausted);
	assert.deepEqual(limited?.choices, ["Reconsider"]);
	assert.equal(limited?.report?.length, 500);
	assert.equal(retryOffer(retryFrame, retry, active), undefined);
	assert.equal(retryOffer(retryFrame, retry, pause), undefined);
	for (const patch of [{ generation: 9 }, { revision: 8 }, { running: 1 }, { enabled: true }, { complete: true }]) {
		assert.equal(eventFacts({ ...retryFrame, ...patch }, retry, exhausted), undefined);
	}
	for (const other of [
		retry.options[0]!,
		{ id: "unknown", label: "Make up a permission" },
		{ id: "rethink", label: "[withheld]" },
		{ id: "rethink", label: "x".repeat(201) },
	]) {
		const invalid = { ...retry, options: [retry.options[0]!, other] };
		assert.equal(eventFacts({ ...retryFrame, cards: [invalid] }, invalid, exhausted), undefined);
	}
});

it("binds only a separate scheduler Start after the host replaces the last retry decision", () => {
	const current = {
		...exhausted,
		title: "[withheld]",
		revision: 8,
		steps: [{ ...exhausted.steps[0]!, status: "ready" }],
	};
	const post = { ...pauseCard, taskId: task, question: "A retry is authorized. Resume scheduling?" };
	const home = { ...stopped, title: current.title, revision: current.revision, cards: [post] };
	assert.deepEqual(controls(snap, current, retryFrame), []);
	assert.deepEqual(controls(snap, current, { ...home, cards: [{ ...post, kind: "recovery" }] }), []);
	assert.deepEqual(controls(snap, current, home, task), []);
	assert.deepEqual(
		controls(snap, current, home).map((c) => c.view.action),
		["resume"],
	);
});

it("separates ordinary scheduler authority from Home display options and exceptional decisions", () => {
	const view = controls(snap, queuedFlow, queuedHome);
	assert.equal(view.length, 1);
	assert.equal(view[0]?.view.action, "resume");
	assert.deepEqual(Object.keys(view[0]!.view).sort(), ["action", "binding"]);
	assert.deepEqual(controls(snap, queuedFlow, queuedHome, task), []);
	assert.deepEqual(
		controls(
			snap,
			{ ...queuedFlow, title: "Public" },
			{ ...queuedHome, title: "Public", cards: [{ ...pauseCard, options: [{ id: "resume", label: "Resume" }] }] },
		),
		view,
	);
	assert.notEqual(
		controls(snap, queuedFlow, { ...queuedHome, cards: [{ ...pauseCard, id: "5".repeat(64) }] })[0]?.view.binding,
		view[0]?.view.binding,
	);
	for (const change of [
		{ canResume: false },
		{ canPause: true },
		{ archive: "retired" as const },
		{ complete: true },
		{
			approvals: [
				{ id: "approval", taskId: task, action: "git.commit", target: "work", headSha: "pre-commit", runId: "run" },
			],
		},
	]) {
		assert.deepEqual(controls(snap, { ...queuedFlow, ...change }, queuedHome), []);
	}
	for (const state of ["held", "needs_human", "waiting", "exhausted", "stopping"]) {
		assert.deepEqual(
			controls(
				snap,
				{ ...queuedFlow, steps: [...queuedFlow.steps, { ...pause.steps[0]!, id: "other", status: state }] },
				queuedHome,
			),
			[],
		);
	}
	assert.deepEqual(
		controls(snap, { ...queuedFlow, steps: queuedFlow.steps.map((s) => ({ ...s, active: 1 })) }, queuedHome),
		[],
	);
	for (const change of [
		{ enabled: true },
		{ running: 1 },
		{ revision: 8 },
		{ generation: 3 },
		{ truncated: true },
		{ complete: true },
	]) {
		assert.deepEqual(controls(snap, queuedFlow, { ...queuedHome, ...change }), []);
	}
	for (const kind of [
		"permission",
		"recovery",
		"clarification",
		"intervention",
		"review",
		"compare",
		"exhausted",
		"complete",
	] as const) {
		assert.deepEqual(controls(snap, queuedFlow, { ...queuedHome, cards: [{ ...pauseCard, kind }] }), []);
	}
	for (const extra of [
		{ ...pauseCard, id: "invalid" },
		{ ...pauseCard, taskId: "unknown" },
		{ ...pauseCard, options: [{ id: "approved", label: "Approve" }] },
		{ ...pauseCard, report: "Hidden decision" },
	]) {
		assert.deepEqual(controls(snap, queuedFlow, { ...queuedHome, cards: [extra] }), []);
	}
	assert.deepEqual(controls(snap, queuedFlow, { ...queuedHome, cards: [pauseCard, card] }), []);
	assert.deepEqual(controls(snap, queuedFlow, { ...queuedHome, cards: [pauseCard, pauseCard] }), []);
});

it("never maps stale, truncated, ambiguous, approval, paused-hold or hidden data to a usable decision", () => {
	for (const next of [
		{ ...frame, complete: true },
		{ ...frame, generation: 3 },
		{ ...frame, revision: 8 },
		{ ...frame, truncated: true },
		{ ...frame, cards: [card, card] },
		{ ...frame, cards: [{ ...card, kind: "permission" as const }] },
		{ ...frame, cards: [{ ...card, options: [] }] },
	])
		assert.deepEqual(controls(snap, flow, next), []);
	assert.deepEqual(controls({ ...snap, truncated: true }, flow, frame), []);
	assert.deepEqual(controls(snap, { ...flow, archive: "retired" }, frame), []);
	assert.deepEqual(controls(snap, { ...pause, steps: [{ ...flow.steps[0]!, status: "held" }] }, stopped), []);
	assert.deepEqual(controls(snap, pause, { ...stopped, cards: [card] }), []);
	assert.equal(first.criterion, undefined);
	assert.equal(controls(snap, flow, frame, task, undefined, true)[0]?.view.criterion, card.criteria[0]);
	for (const category of ["ambiguous", "access", "conflict"])
		assert.equal(
			controls(snap, flow, { ...frame, cards: [{ ...card, status: category }] }, task, undefined, true)[0]?.view
				.criterion,
			undefined,
		);
	for (const next of [
		{ ...card, id: "8".repeat(64) },
		{ ...card, key: "8".repeat(64) },
		{ ...card, question: "Another?" },
	])
		assert.notEqual(controls(snap, flow, { ...frame, cards: [next] })[0]?.view.binding, first.binding);
	assert.notEqual(controls({ ...snap, instance: "another" }, flow, frame)[0]?.view.binding, first.binding);
	const runs = controls(snap, active, moving, task, node);
	assert.deepEqual(
		runs.map((c) => c.view.action),
		["steer", "followUp"],
	);
	assert.notEqual(runs[0]?.view.binding, runs[1]?.view.binding);
	assert.notEqual(
		runs[0]?.view.binding,
		controls(snap, active, moving, task, { ...node, runs: [{ ...node.runs[0]!, target: "3".repeat(64) }] })[0]?.view
			.binding,
	);
	assert.deepEqual(controls(snap, active, moving, task, { ...node, actions: [] }), []);
});

it("links a live owner command across long tool work to the original Home post, run and schedule only once", async (t) => {
	const plugin = await installedPlugin(t),
		app = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, ctx);
	let current = flow,
		home = frame,
		lose = false,
		withheld = "";
	const writes: Record<string, unknown>[] = [];
	let onAnswer: (() => void) | undefined;
	let preference = "v1",
		launches = 0,
		changeDuringPlan = false;
	const server = createServer(async (req, res) => {
		res.setHeader("content-type", "application/json");
		if (req.url === "/v1/snapshot")
			return res.end(
				JSON.stringify({
					...snap,
					localModes: [{ project: scope.project, enabled: true, version: preference }],
					flows: [current],
				}),
			);
		let raw = "";
		for await (const c of req) raw += c;
		const command = JSON.parse(raw);
		if (req.url === "/v1/command") {
			writes.push(command);
			return res.end(JSON.stringify({ outcome: "ok" }));
		}
		const reply = (x: unknown) => res.end(JSON.stringify({ ok: true, value: JSON.stringify(x) }));
		if (command.op === "goal.context")
			return reply({ autoStart: true, autoFollow: false, version: "v1", routing: "test" });
		if (command.op === "goal.submit") {
			const { requestId } = JSON.parse(command.payload);
			launches++;
			if (changeDuringPlan) preference = "v2";
			current = { ...flow, id: `wk-b${requestId}-0` };
			home = { ...frame, workflowId: current.id };
		}
		if (command.op === "goal.status" || command.op === "goal.submit")
			return reply({
				phase: "complete",
				results: [{ ...scope, workflowId: current.id, started: true, existing: false }],
			});
		if (command.op === "home.cards") return reply(home);
		if (command.op === "node.info") return reply(node);
		if (command.op === "home.reply" || command.op === "node.act") {
			const data = JSON.parse(command.payload);
			writes.push(data);
			if (data.choice === "clarify") onAnswer?.();
			if (lose) return res.destroy();
			if (withheld) return reply({ status: "withheld", reason: withheld });
			return reply({ status: "accepted", requestId: data.requestId });
		}
		return res.end(JSON.stringify({ ok: false, error: "Unavailable" }));
	});
	try {
		const dir = join(app.home, ".config", "pi-micromanager"),
			path = join(dir, "roam.sock");
		await mkdir(dir, { recursive: true, mode: 0o700 });
		server.listen(path);
		await once(server, "listening");
		await chmod(path, 0o600);
		const h = await testHarness(app, { plugins: [plugin] }, ctx);
		try {
			const me = await owner(app, ctx);
			let input = "再ビルドして構わない。続行";
			const call = (name: string, args: Record<string, string>) =>
				fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
			const status = () => call("micromanager_status", { evidence: input, workflow, task });
			const act = (args: Record<string, string>) =>
				call("micromanager_intervene", { workflow, evidence: input, basis: "owner", ...args });
			const ask = async (...replies: ReturnType<typeof call>[]) => {
				h.respond([...replies, fauxAssistantMessage("Done")]);
				assert.equal((await h.ask(input, ctx)).status, "done");
				await (await h.harness(ctx)).durable.waitForIdle(ctx);
				return h.results().at(-1)?.text ?? "";
			};
			const answer = { action: "answer", task, binding: first.binding, text: "SDK 26.03 を隔離再ビルド。" };
			await ask(act(answer));
			assert.equal(writes.length, 0);
			await app.host.root(async (c) => {
				const r = await c.get(Routes, {});
				const origin = { workspace: h.session, session: h.session, conversation: ROOT_CONVERSATION };
				assert.equal(await r.reserve({ receipt, person: me.person, origin }, c), true);
			}, ctx);
			await ask(
				act({ ...answer, evidence: "続行" }),
				act({ ...answer, basis: "technical" }),
				act({ ...answer, binding: "0".repeat(64) }),
			);
			assert.equal(writes.length, 0);
			current = exhausted;
			home = { ...retryFrame, notifyChat: false };
			const review = JSON.parse(await ask(status())).graphs[0];
			const prompt = h.sections().get("micromanager") ?? "";
			assert.match(prompt, /numbered list/);
			assert.match(prompt, /your own recommendation/);
			assert.deepEqual(review.requests[0].choices, labels);
			assert.deepEqual(review.requests[0].retry, { attempts: 5, qcRounds: 0 });
			assert.equal(review.controls, undefined);
			home = { ...home, generation: 3 };
			const stale = JSON.parse(await ask(status())).graphs[0];
			assert.equal(stale.requests[0].choices, undefined);
			assert.equal(stale.requests[0].retry, undefined);
			assert.doesNotMatch(JSON.stringify(review), /reset-qc|reset-all|binding/);
			assert.equal(writes.length, 0);
			current = flow;
			home = frame;
			const read = JSON.parse(await ask(...Array.from({ length: 18 }, status)));
			assert.equal(read.graphs[0].controls[0].binding, first.binding);
			await ask(...Array.from({ length: 17 }, status), act(answer), act({ ...answer, text: "do not repeat" }));
			assert.deepEqual([...writes], [{ ...scope, id: card.id, choice: "clarify", answer: answer.text }]);
			home = { ...frame, cards: [{ ...card, id: "4".repeat(64) }] };
			await ask(act(answer));
			assert.equal(writes.length, 1);
			lose = true;
			const lost = act({ ...answer, binding: controls(snap, flow, home)[0]!.view.binding });
			assert.match(await ask(lost, lost), /Already attempted/);
			assert.equal(writes.length, 2);
			lose = false;
			current = active;
			home = moving;
			const binding = controls(snap, active, moving, task, node)[0]!.view.binding;
			await ask(act({ action: "steer", task, binding, text: "invented" }));
			assert.equal(writes.length, 2);
			assert.match(await ask(act({ action: "steer", task, binding, text: input })), /Instruction acknowledged/);
			assert.equal(writes[2]?.target, node.runs[0]!.target);
			current = queuedFlow;
			home = queuedHome;
			const paused = JSON.parse(await ask(call("micromanager_status", { evidence: input, workflow }))).graphs[0];
			assert.equal(paused.title, "[withheld]");
			assert.deepEqual(
				paused.controls.map((c: { action: string }) => c.action),
				["resume"],
			);
			const resume = act(paused.controls[0]);
			current = { ...queuedFlow, canResume: false };
			assert.match(await ask(resume), /No verified current control/);
			assert.equal(writes.length, 3);
			current = queuedFlow;
			assert.match(await ask(resume), /Resume acknowledged/);
			assert.deepEqual(writes[3], { ...scope, instance: snap.instance, action: "resume" });
			assert.equal(writes.length, 4);
			assert.equal(launches, 0);

			// A single owner direction may address two different outstanding
			// questions. A duplicate within that turn cannot consume a third.
			const other = {
				...card,
				taskId: "step-5",
				question: "Which reference?",
				key: "a".repeat(64),
				id: "b".repeat(64),
			};
			current = { ...flow, steps: [...flow.steps, { ...flow.steps[0]!, id: other.taskId }] };
			home = { ...frame, total: 2, cards: [card, other] };
			const second = controls(snap, current, home, other.taskId)[0]!.view;
			await ask(
				act(answer),
				act({ ...answer, task: other.taskId, binding: second.binding, text: "Use the reference renderer." }),
				act(answer),
			);
			assert.deepEqual(
				writes.slice(4).map((w) => w.id),
				[card.id, other.id],
			);
			const launch = async (mode: string) => {
				input = `Start the demo graph now, ${mode} mode.`;
				const receipt = await ask(
					call("micromanager_dispatch", {
						target: "task_graph",
						intent: "run_now",
						basis: "direct",
						project: "demo",
						evidence: input,
						context: "",
						mode,
						...(mode === "default" ? {} : { modeEvidence: mode }),
					}),
				);
				assert.match(receipt, /Home started work/);
				input = "Answer with the current criterion if it resolves the question.";
				const view = JSON.parse(
					await ask(call("micromanager_status", { evidence: input, workflow: current.id, task })),
				).graphs[0].controls[0];
				return view;
			};
			assert.equal((await launch("review")).criterion, undefined);
			changeDuringPlan = true;
			assert.equal((await launch("default")).criterion, undefined);
			changeDuringPlan = false;
			assert.equal((await launch("default")).criterion, card.criteria[0]);
			const offered = await launch("yolo");
			assert.equal(offered.criterion, card.criteria[0]);
			const cite = {
				...answer,
				workflow: current.id,
				basis: "technical",
				binding: offered.binding,
				text: offered.criterion,
			};
			await h.reload(ctx);
			await h.restart(ctx);
			await (await h.harness(ctx)).durable.waitForIdle(ctx);
			await ask(act({ ...cite, text: "A model suggestion." }));
			assert.equal(writes.length, 6);
			assert.match(await ask(act(cite)), /Home recorded/);
			assert.equal(writes[6]?.answer, `Current criterion (not a new permission): ${offered.criterion}`);
			assert.equal(writes.length, 7);
			assert.equal(launches, 4);

			// Only the already active, placed owner input supplies intent. A
			// sibling notification can wait behind it, never become its basis.
			const durable = (await h.harness(ctx)).durable;
			const root = await durable.root(ctx);
			const queue = async (kind: "notice" | "human" | "other") => {
				const author =
					kind === "human"
						? { kind: "person" as const, person: me.person, name: "Owner" }
						: { kind: "plugin" as const, plugin: mmPlugin.name, name: "Task Graph" };
				const draft = inputDraft(
					author,
					"Do something else",
					[],
					kind === "human" ? undefined : { kind: kind === "notice" ? DagEntry.kind : "test.other", data: {} },
				);
				h.respond([
					async () => {
						await root.submit({ ...draft, whenBusy: "followUp" }, ctx);
						return act({ ...answer, workflow: current.id, binding: offered.binding });
					},
					fauxAssistantMessage("Done"),
					...(kind === "notice"
						? [act({ ...answer, workflow: current.id, binding: offered.binding, evidence: "Do something else" })]
						: []),
					fauxAssistantMessage("Follow-up handled"),
				]);
				assert.equal((await h.ask(input, ctx)).status, "done");
				await durable.waitForIdle(ctx);
			};
			await queue("human");
			await queue("other");
			assert.equal(writes.length, 7);
			await queue("notice");
			assert.equal(writes.length, 8);
			assert.equal(writes[7]?.answer, answer.text);

			// A steer entered while tools are running is later placed alongside
			// the first input. It is then the only source of current intent.
			const later = "Use the configured service. Answer the SDK question.";
			const reference = `https://github.com/example/renderer/tree/main/modules/imaging ${"ab".repeat(20)}`;
			const steered = act({
				...answer,
				text: reference,
				workflow: current.id,
				binding: offered.binding,
				evidence: later,
			});
			const lookup = (evidence: string) => call("micromanager_status", { evidence, workflow: current.id, task });
			const start = h.results().length;
			h.respond([
				async () => {
					const author = { kind: "person" as const, person: me.person, name: "Owner" };
					await root.submit({ ...inputDraft(author, later, []), whenBusy: "steer" }, ctx);
					return lookup(input);
				},
				async () => {
					const run = (await durable.snapshot(LiveDoc, conversationId(ROOT_CONVERSATION), ctx))?.run;
					assert.equal(run?.inputs.length, 2);
					return lookup(input);
				},
				act({ ...answer, workflow: current.id, binding: offered.binding }),
				lookup(later),
				steered,
				steered,
				fauxAssistantMessage("Done"),
			]);
			assert.equal((await h.ask(input, ctx)).status, "done");
			await durable.waitForIdle(ctx);
			const results = h
				.results()
				.slice(start)
				.map((r) => r.text);
			assert.equal(results.length, 6);
			assert.match(results[3]!, /"graphs"/);
			assert.match(results[1]!, /status.*evidence/i);
			assert.match(results[2]!, /No matching active owner instruction/);
			assert.match(results[4]!, /Home recorded/);
			assert.match(results[5]!, /Already attempted/);
			assert.equal(writes.length, 9);
			assert.equal(writes[8]?.answer, reference);
			assert.equal(launches, 4);

			// A Home rejection is not a worker identity failure. Never echo an
			// untrusted reason or let a second call through for the same entry.
			const replyOnce = act({ ...answer, workflow: current.id, binding: offered.binding });
			withheld = "sensitive";
			assert.match(await ask(replyOnce), /Home withheld.*sensitive.*Do not repeat/);
			withheld = "length";
			assert.match(await ask(replyOnce), /Home withheld.*length.*Do not repeat/);
			withheld = "format";
			assert.match(await ask(replyOnce), /Home withheld.*format.*Do not repeat/);
			withheld = "untrusted text";
			assert.equal(await ask(replyOnce), "Withheld. Check length or sensitive content; do not repeat.");
			assert.match(await ask(replyOnce, replyOnce), /Already attempted/);
			assert.equal(writes.length, 14);
			withheld = "";
			current = exhausted;
			home = { ...retryFrame, localControl: "yolo" };
			input = "Allow a fresh review seat, then resume eligible work.";
			const options = JSON.parse(await ask(status())).graphs[0].controls;
			assert.deepEqual(
				options.map((o: { choice: string }) => o.choice),
				retry.options.map((o) => o.id),
			);
			const picked = options[1];
			home = retryFrame;
			assert.match(await ask(act(picked)), /No verified/);
			home = { ...retryFrame, localControl: "yolo" };
			assert.match(await ask(act({ ...picked, choice: "continue" })), /No verified/);
			assert.match(await ask(act(picked), act(picked)), /Already attempted/);
			assert.deepEqual(writes.slice(14), [{ ...scope, choice: "reset-qc", id: retry.id }]);
			current = mixed;
			home = shared;
			const mixedStart = JSON.parse(await ask(call("micromanager_status", { workflow, evidence: input }))).graphs[0]
				.controls[0];
			assert.match(await ask(act(mixedStart)), /Resume acknowledged/);
			assert.deepEqual(writes.slice(15), [{ ...scope, instance: snap.instance, action: "resume" }]);

			// A later live question for the same step is not a resubmission.
			// Rotate Home's post as a real report would, without changing the step.
			input = "Resolve the live SDK and fixture questions from my instructions.";
			const local: HomeCards = { ...frame, localControl: "yolo" };
			const next = { ...card, id: "3".repeat(64), key: "4".repeat(64), question: "Which fixture?" };
			const follow = { ...local, cards: [next] };
			const live = (view: HomeCards) => ({ ...flow, revision: view.revision, generation: view.generation });
			const replies = (view: HomeCards) =>
				act({
					...answer,
					binding: controls(snap, live(view), view, task).find((c) => c.view.action === "answer")!.view.binding,
					text: "Use the approved test fixture.",
				});
			const pair = async (a: HomeCards, b: HomeCards, lost = false, rejected = false) => {
				current = flow;
				home = a;
				lose = lost;
				withheld = rejected ? "format" : "";
				const start = writes.length;
				onAnswer = () => {
					current = live(b);
					home = b;
				};
				await ask(status(), replies(a), status(), replies(b), replies(b));
				return writes.slice(start).map((w) => w.id);
			};
			assert.deepEqual(await pair(local, follow), [card.id, next.id]);
			assert.deepEqual(await pair(local, { ...follow, generation: 3 }), [card.id]);
			assert.deepEqual(await pair(local, { ...follow, revision: 8 }), [card.id, next.id]);
			assert.deepEqual(await pair(local, { ...follow, cards: [{ ...next, key: card.key }] }), [card.id]);
			assert.deepEqual(await pair(local, { ...follow, cards: [{ ...next, id: card.id }] }), [card.id]);
			assert.deepEqual(await pair(frame, follow), [card.id]);
			assert.deepEqual(await pair(local, { ...follow, localControl: undefined }), [card.id]);
			assert.deepEqual(await pair(local, follow, true), [card.id]);
			assert.deepEqual(await pair(local, follow, false, true), [card.id]);
			onAnswer = undefined;
			assert.deepEqual(h.errors, []);
			assert.deepEqual(app.errors, []);
		} finally {
			await h.close(ctx);
		}
	} finally {
		server.close();
		await app.close(ctx);
	}
});
