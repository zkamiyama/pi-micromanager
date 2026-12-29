// Exercise the built plugin with Roam's actual owner admission and an isolated device home.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { once } from "node:events";
import { chmod, mkdir } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { checkValue, BACKGROUND_CONTEXT as context, type PiRoamPrincipal, until } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	owner,
	person,
	refused,
	TEST_MODEL_PROVIDER,
	testHarness,
	testPlugin,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Activity, Batch, ParticipantPage } from "../activity.ts";
import { Dashboard } from "../contract.ts";
import { Routes } from "../return-server.ts";
import { Command, Snapshot } from "../wire.ts";
import { installedPlugin } from "./installed.ts";

const graph = { instance: "live", project: "website", workflowId: "fix", revision: 3, generation: 1 };
const command: Command = {
	...graph,
	action: "pause",
};
const work = { instance: "live", op: "knowledge.list", payload: '{"project":"website"}' } as const;
const snapshot: Snapshot = {
	version: 1,
	mode: "workspace",
	instance: "live",
	truncated: false,
	flows: [
		{
			project: "website",
			id: "fix",
			title: "Layout",
			generation: 1,
			revision: 3,
			scheduling: "running",
			canPause: true,
			canResume: false,
			steps: [],
			approvals: [],
		},
	],
};

async function listen(t: TestContext, studio: Server, home: string) {
	const dir = join(home, ".config", "pi-micromanager");
	const file = join(dir, "roam.sock");
	await mkdir(dir, { recursive: true, mode: 0o700 });
	try {
		studio.listen(file);
		await once(studio, "listening");
	} catch (error) {
		if (!process.env.CI && (error as NodeJS.ErrnoException).code === "EPERM") {
			t.skip("Local environment blocks Unix sockets; CI requires this round trip.");
			return false;
		}
		throw error;
	}
	await chmod(file, 0o600);
	return true;
}

it("binds 発注して to one delivered proposal after long tool work and a cold worker restart", async (t) => {
	const plugin = await installedPlugin(t);
	const app = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
	const submitted: { project: string; text: string; codingMode: string; intentUnits: number }[] = [];
	const studio = createServer(async (req, res) => {
		res.setHeader("content-type", "application/json");
		if (req.url === "/v1/snapshot") return res.end(JSON.stringify({ ...snapshot, projects: ["website"], flows: [] }));
		if (req.url !== "/v1/workspace") return res.destroy();
		let body = "";
		for await (const chunk of req) body += chunk;
		const command = JSON.parse(body);
		const reply = (value: unknown) => res.end(JSON.stringify({ ok: true, value: JSON.stringify(value) }));
		if (command.op === "goal.diagnostics") return reply({ items: [], partial: false });
		if (command.op === "goal.context")
			return reply({ autoStart: true, autoFollow: false, version: "test", routing: "test" });
		if (command.op === "goal.submit") {
			submitted.push(JSON.parse(command.payload));
			return reply({ phase: "answer", message: "Fixture only, no work." });
		}
		return res.destroy();
	});
	try {
		if (!(await listen(t, studio, app.home))) return;
		const h = await testHarness(app, { plugins: [plugin] }, context);
		try {
			const contextQuote = "**website の修正と検証をYOLOで発注しますか？**";
			const proposal = `先行作業は完了。外部公開なし。\n\n${contextQuote}`;
			const idle = async () => (await h.harness(context)).durable.waitForIdle(context);
			const accept = () =>
				fauxAssistantMessage(
					fauxToolCall("micromanager_dispatch", {
						target: "task_graph",
						intent: "run_now",
						basis: "accept",
						project: "website",
						evidence: "発注して",
						context: contextQuote,
						mode: "yolo",
						modeEvidence: "YOLO",
					}),
					{ stopReason: "toolUse" },
				);
			const reply = async () => {
				h.respond([accept(), fauxAssistantMessage("完了")]);
				assert.equal((await h.ask("発注して", context)).status, "done");
				await idle();
			};
			await reply();
			assert.match(h.results().at(-1)?.text ?? "", /before Home: offer_witness_missing\./);
			assert.equal(submitted.length, 0);

			h.respond([
				...Array.from({ length: 17 }, () =>
					fauxAssistantMessage(fauxToolCall("micromanager_status", { evidence: "調査して" }), {
						stopReason: "toolUse",
					}),
				),
				fauxAssistantMessage(proposal, { timestamp: Date.now() - 40 * 60_000 }),
			]);
			const original = await h.ask("調査して", context);
			assert.ok(original.status === "done" && original.type === "input");
			await idle();
			const main = await (await h.harness(context)).durable.root(context);
			const history = (await main.entries({}, 32, undefined, context)).items;
			assert.equal(history[0]?.id, original.answer);
			assert.ok(!history.some((item) => item.id === original.entry));

			// Let the worker finish resuming before typing. A queued input is not approval.
			await h.reload(context);
			await h.restart(context);
			await idle();
			await reply();
			assert.equal(submitted.length, 1, h.results().at(-1)?.text);
			const expected = `発注して\n\nReferenced work: ${proposal}`;
			assert.equal(submitted[0]?.text, expected);
			assert.equal(submitted[0]?.intentUnits, expected.length);
			assert.equal(submitted[0]?.project, "website");
			assert.equal(submitted[0]?.codingMode, "yolo");
			await h.restart(context);
			await idle();
			await reply();
			assert.match(h.results().at(-1)?.text ?? "", /before Home: offer_quote\./);
			assert.equal(submitted.length, 1);

			h.respond([fauxAssistantMessage(proposal, { timestamp: Date.now() - 61 * 60_000 })]);
			assert.equal((await h.ask("調査して", context)).status, "done");
			await idle();
			await reply();
			assert.match(h.results().at(-1)?.text ?? "", /before Home: offer_expired\./);
			assert.equal(submitted.length, 1);
			assert.deepEqual(h.errors, []);
			assert.deepEqual(app.errors, []);
		} finally {
			await h.close(context);
		}
	} finally {
		if (studio.listening) studio.close();
		await app.close(context);
	}
});

it("accepts only the versioned projection and the four bounded operations", () => {
	assert.equal(checkValue(Snapshot, snapshot), undefined);
	const usage = { running: 4, uncertain: 1, limit: 32 };
	assert.equal(checkValue(Snapshot, { ...snapshot, runUsage: usage }), undefined);
	for (const invalid of [{ limit: 33 }, { limit: 0 }, { running: -1 }, { uncertain: 0.5 }, { names: [] }])
		assert.ok(checkValue(Snapshot, { ...snapshot, runUsage: { ...usage, ...invalid } }));
	assert.equal(checkValue(Snapshot, { ...snapshot, flows: [{ ...snapshot.flows[0], complete: true }] }), undefined);
	assert.ok(checkValue(Snapshot, { ...snapshot, flows: [{ ...snapshot.flows[0], complete: "yes" }] }));
	assert.ok(checkValue(Snapshot, { ...snapshot, version: 2 }));
	assert.ok(checkValue(Snapshot, { ...snapshot, flows: [{ ...snapshot.flows[0], history: [] }] }));
	for (const action of ["pause", "resume", "approve", "decline"]) {
		assert.equal(checkValue(Command, { ...command, action }), undefined);
	}
	assert.ok(checkValue(Command, { ...command, action: "agents.command" }));
	assert.ok(checkValue(Command, { ...command, revision: -1 }));
	assert.ok(checkValue(Command, { ...command, project: "a".repeat(513) }));
	assert.ok(checkValue(Command, { ...command, url: "external" }));
});

it("refuses other people, agents and server calls, withdraws revoked access and blocks offline sends", async (t) => {
	const app = await testPlugin(await installedPlugin(t), { kind: "server" }, context);
	try {
		const host = app.host;
		const guest = await person(app, { name: "Guest" }, context);
		const hold = (principal: PiRoamPrincipal) =>
			host.root(
				async (ctx) => {
					const ref = await ctx.get(Dashboard, {});
					await until(ref.feed, (value) => value.status === "offline", within("offline Studio", ctx));
					assert.equal(await ref.send(command, ctx), "denied");
					assert.equal((await ref.work(work, ctx)).ok, false);
				},
				context,
				{ principal },
			);
		await refused(hold(guest));
		await refused(hold({ kind: "worker", session: ids.session("review") }));
		await refused(hold({ kind: "server" }));
		const activity = (principal: PiRoamPrincipal) =>
			host.root(
				async (ctx) => {
					const ref = await ctx.get(Activity, graph);
					assert.equal(ref.latest.value, null);
				},
				context,
				{ principal },
			);
		await refused(activity(guest));
		await refused(activity({ kind: "worker", session: ids.session("review") }));
		await refused(activity({ kind: "server" }));
		await activity(await owner(app, context));
		await hold(await owner(app, context));
		const store = await thingsStore(host, context);
		await store.setOwner({ person: guest.person, owner: true }, context);
		await host.root(
			async (ctx) => {
				const ref = await ctx.get(Dashboard, {});
				await store.setOwner({ person: guest.person, owner: false }, context);
				await refused(ref.send(command, ctx));
				await refused(ref.work(work, ctx));
			},
			context,
			{ principal: guest },
		);
		await refused(hold(guest));
		await refused(activity(guest));
		assert.deepEqual(app.errors, []);
	} finally {
		await app.close(context);
	}
});

it("reads privately, pins the instance, refreshes after one command and never replays a lost reply", async (t) => {
	const app = await testPlugin(await installedPlugin(t), { kind: "server" }, context);
	const sent: Command[] = [];
	let current: unknown = snapshot;
	const studio = createServer(async (req, res) => {
		assert.equal(req.headers.authorization, undefined);
		res.setHeader("content-type", "application/json");
		if (req.method === "GET" && req.url === "/v1/snapshot") return res.end(JSON.stringify(current));
		assert.equal(req.method, "POST");
		assert.equal(req.url, "/v1/command");
		assert.equal(req.headers["content-type"], "application/json");
		let body = "";
		for await (const chunk of req) body += chunk;
		sent.push(JSON.parse(body));
		if (sent.length === 1) {
			current = { ...snapshot, flows: [] };
			return res.end(JSON.stringify({ outcome: "ok" }));
		}
		current = { ...snapshot, history: ["must never appear"] };
		res.destroy();
	});
	try {
		const home = (await app.host.registry(ServerRuntime, context)).value.home;
		if (!(await listen(t, studio, home))) return;
		await app.host.root(
			async (ctx) => {
				const ref = await ctx.get(Dashboard, {});
				await until(ref.feed, (value) => value.status === "ready", within("first snapshot", ctx));
				assert.deepEqual(ref.feed.value, { status: "ready", snapshot });
				assert.equal(await ref.send({ ...command, instance: "old" }, ctx), "stale");
				assert.equal((await ref.work({ ...work, instance: "old" }, ctx)).ok, false);
				assert.equal(await ref.send(command, ctx), "ok");
				assert.deepEqual(sent, [command]);
				await until(ref.feed, (v) => v.status === "ready" && v.snapshot.flows.length === 0, within("refresh", ctx));
				assert.equal(await ref.send(command, ctx), "unknown");
				await until(ref.feed, (v) => v.status === "offline", within("withdraw malformed snapshot", ctx));
				assert.equal(await ref.send(command, ctx), "denied");
				assert.deepEqual(sent, [command, command]);
			},
			context,
			{ principal: await owner(app, context) },
		);
		assert.deepEqual(app.errors, []);
	} finally {
		if (studio.listening) await new Promise<void>((resolve) => studio.close(() => resolve()));
		await app.close(context);
	}
});

it("publishes whole activity frames, withdraws malformed data and closes an idle hold", async (t) => {
	const app = await testPlugin(await installedPlugin(t), { kind: "server" }, context);
	const batch: Batch = {
		rows: [
			{
				taskId: "step-1",
				runId: "impl-1",
				seat: "implementer",
				model: "local/model",
				live: true,
				entries: [{ kind: "message_delta", text: "請求書を確認", at: 1234 }],
			},
		],
	};
	const frame = Buffer.from(`${JSON.stringify(batch)}\n`);
	assert.ok(
		checkValue(Batch, {
			rows: [{ ...batch.rows[0], entries: [{ kind: "tool_started", text: "read", at: Number.MAX_SAFE_INTEGER }] }],
		}),
	);
	const split = frame.indexOf("請") + 1;
	assert.ok(split > 0);
	const streams: ServerResponse[] = [];
	const scopes: unknown[] = [];
	const studio = createServer(async (req, res) => {
		assert.equal(req.method, "POST");
		assert.equal(req.url, "/v1/activity");
		assert.equal(req.headers.authorization, undefined);
		assert.equal(req.headers["content-type"], "application/json");
		let body = "";
		for await (const chunk of req) body += chunk;
		scopes.push(JSON.parse(body));
		streams.push(res);
		res.setHeader("content-type", "application/x-ndjson");
		// One complete batch, a heartbeat, and a partial UTF-8 character.
		res.write(Buffer.concat([Buffer.from('{"rows":[]}\n\n'), frame.subarray(0, split)]));
	});
	try {
		const home = (await app.host.registry(ServerRuntime, context)).value.home;
		if (!(await listen(t, studio, home))) return;
		const extra = JSON.stringify({ rows: [{ ...batch.rows[0], sessionId: "private" }] });
		const principal = await owner(app, context);
		for (const [index, invalid] of [extra, "{broken", null].entries()) {
			const params = { ...graph, revision: graph.revision + index, generation: index === 2 ? -1 : graph.generation };
			let closed: Promise<unknown> | undefined;
			await app.host.root(
				async (ctx) => {
					const ref = await ctx.get(Activity, params);
					await until(ref.latest, (v) => v !== null, within("first batch", ctx));
					assert.deepEqual(ref.latest.value, { rows: [] });
					assert.deepEqual(scopes[index], {
						...params,
						generation: params.generation === -1 ? null : params.generation,
					});
					const stream = streams[index];
					closed = once(stream, "close", { signal: t.signal });
					stream.write(frame.subarray(split));
					await until(ref.latest, (v) => !!v?.rows.length, within("whole UTF-8 frame", ctx));
					assert.deepEqual(ref.latest.value, batch);
					if (invalid !== null) {
						// A valid trailing frame cannot recover the now untrusted stream.
						stream.write(`${invalid}\n{"rows":[]}\n`);
						const next = await until(
							ref.latest,
							(v) => !v?.rows.length,
							within("withdraw invalid activity", ctx),
						);
						assert.equal(next, null);
					}
				},
				context,
				{ principal },
			);
			await closed;
		}
		assert.equal(streams.length, 3);
		assert.deepEqual(app.errors, []);
	} finally {
		studio.closeAllConnections();
		if (studio.listening) await new Promise<void>((resolve) => studio.close(() => resolve()));
		await app.close(context);
	}
});

it("rejects extra participant fields, invented verdicts and oversized history pages", () => {
	const item = {
		key: "1".repeat(64),
		sequence: 1,
		task: "one",
		seat: "qc",
		kind: "qc",
		status: "fail",
		model: "example",
		at: 1,
	};
	const page = { items: [item], partial: false, more: false };
	assert.equal(checkValue(ParticipantPage, page), undefined);
	for (const change of [
		{ sessionId: "hidden" },
		{ prompt: "private" },
		{ status: "approved" },
		{ sequence: 0 },
		{ at: -1 },
	])
		assert.ok(checkValue(ParticipantPage, { ...page, items: [{ ...item, ...change }] }));
	assert.ok(checkValue(ParticipantPage, { ...page, items: Array(129).fill(item) }));
});

it("binds archive writes and pages to the original owner, not a browser-supplied channel or another chat", async (t) => {
	const app = await testPlugin(await installedPlugin(t), { kind: "server" }, context);
	const receipt = crypto.randomUUID(),
		project = "site",
		workflowId = `wk-b${receipt}-0`;
	const rejected = crypto.randomUUID(),
		foreign = crypto.randomUUID();
	const session = ids.session("archive"),
		origin = { workspace: session, session, conversation: ids.conversation("1") };
	const frame = {
		project,
		workflowId,
		title: "Check invoices",
		revision: 2,
		generation: 3,
		enabled: false,
		running: 0,
		passed: 0,
		total: 1,
		complete: false,
		truncated: false,
		cards: [{ kind: "exhausted", id: "a".repeat(64), key: "last", options: [] }],
	};
	const sent: { op: string; payload: string }[] = [];
	const studio = createServer(async (req, res) => {
		res.setHeader("content-type", "application/json");
		if (req.method === "GET")
			return res.end(
				JSON.stringify({
					...snapshot,
					flows: [
						{ ...snapshot.flows[0], project, id: workflowId, revision: 2, generation: 3, scheduling: "paused" },
					],
				}),
			);
		let body = "";
		for await (const chunk of req) body += chunk;
		const command = JSON.parse(body);
		const reply = (value: unknown) => res.end(JSON.stringify({ ok: true, value: JSON.stringify(value) }));
		if (command.op === "goal.status")
			return reply({ phase: "complete", results: [{ project, workflowId, started: true }] });
		if (command.op === "home.cards") return reply(frame);
		sent.push(command);
		const entry = {
			project,
			workflowId,
			title: "Check invoices",
			revision: 2,
			generation: 3,
			disposition: "retired",
			archivedAt: 1,
			steps: [],
		};
		if (command.op === "goal.diagnostics") {
			const rejection = {
				claimed: true,
				phase: "failed",
				batch: false,
				launch: "not_recorded",
				stage: "steps",
				failedAt: "steps",
				timeline: ["claimed", "steps"],
				reason: { code: "invalid_dependencies", task: 1, step: 3 },
				updatedAt: 42,
			};
			return reply({ items: [foreign, rejected].map((requestId) => ({ ...rejection, requestId })), partial: true });
		}
		if (command.op === "archive.page") return reply({ entries: [entry], next: null });
		return reply({ workflowId, disposition: "retired", archivedAt: 1 });
	});
	try {
		const me = await owner(app, context);
		const home = (await app.host.registry(ServerRuntime, context)).value.home;
		if (!(await listen(t, studio, home))) return;
		await app.host.root(
			async (ctx) => {
				const routes = await ctx.get(Routes, {});
				await routes.reserve({ person: me.person, receipt, origin }, ctx);
				await routes.placed({ person: me.person, receipt, origin }, ctx);
				const ref = await ctx.get(Dashboard, {});
				await until(ref.feed, (v) => v.status === "ready" && !!v.links?.length, within("archive link", ctx));
				const live = ref.feed.value;
				assert.ok(live.status === "ready" && live.links?.[0]);
				const invoke = (op: "archive.save" | "archive.page" | "archive.failures", payload: object) =>
					ref.work({ instance: "live", op, payload: JSON.stringify(payload) }, ctx);
				const decision = {
					binding: live.links[0].binding,
					project,
					workflowId,
					revision: 2,
					generation: 3,
					id: "a".repeat(64),
					disposition: "retired",
				};
				for (const change of [
					{ binding: "unknown" },
					{ project: "other" },
					{ disposition: "completed" },
					{ channel: "forged" },
				])
					assert.equal((await invoke("archive.save", { ...decision, ...change })).ok, false);
				assert.equal(sent.length, 0);
				assert.equal((await invoke("archive.save", decision)).ok, true);
				assert.equal((await invoke("archive.page", { origin, cursor: null })).ok, true);
				assert.equal(
					(
						await invoke("archive.page", {
							origin: { ...origin, conversation: ids.conversation("other") },
							cursor: null,
						})
					).ok,
					false,
				);
				assert.deepEqual(
					sent.map((s) => s.op),
					["archive.save", "archive.page", "archive.page"],
				);
				const channels = sent.map((s) => JSON.parse(s.payload).channel);
				assert.match(channels[0], /^[0-9a-f]{64}$/);
				assert.equal(channels[0], channels[1]);
				assert.notEqual(channels[1], channels[2]);
				await routes.reserve({ person: me.person, receipt: rejected, origin }, ctx);
				assert.equal((await invoke("archive.failures", { origin, requestId: rejected })).ok, false);
				assert.equal((await invoke("archive.failures", { origin: { ...origin, workspace: "other" } })).ok, false);
				const failures = await invoke("archive.failures", { origin });
				assert.ok(failures.ok);
				assert.deepEqual(JSON.parse(failures.value), [
					{
						requestId: rejected,
						stage: "steps",
						reason: { code: "invalid_dependencies", task: 1, step: 3 },
						updatedAt: 42,
					},
				]);
				const cross = await invoke("archive.failures", {
					origin: { ...origin, conversation: ids.conversation("other") },
				});
				assert.ok(cross.ok);
				assert.deepEqual(JSON.parse(cross.value), []);
				assert.deepEqual(
					sent.slice(3).map((s) => [s.op, s.payload]),
					[
						["goal.diagnostics", "{}"],
						["goal.diagnostics", "{}"],
					],
				);
				assert.doesNotMatch(JSON.stringify(sent), /binding|session|conversation|person/);
			},
			context,
			{ principal: me },
		);
		assert.deepEqual(app.errors, []);
	} finally {
		if (studio.listening) await new Promise<void>((resolve) => studio.close(() => resolve()));
		await app.close(context);
	}
});
