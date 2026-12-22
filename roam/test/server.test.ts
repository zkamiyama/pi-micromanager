// Exercise the built plugin with Roam's actual owner admission and an isolated device home.
import assert from "node:assert/strict";
import { once } from "node:events";
import { chmod, mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { checkValue, BACKGROUND_CONTEXT as context, type PiRoamPrincipal, until } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ids, owner, person, refused, testPlugin, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { Dashboard } from "../contract.ts";
import { Command, Snapshot } from "../wire.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const command: Command = {
	instance: "live",
	project: "website",
	workflowId: "fix",
	revision: 3,
	generation: 1,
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

it("accepts only the versioned projection and the four bounded operations", () => {
	assert.equal(checkValue(Snapshot, snapshot), undefined);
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

it("refuses other people, agents and server calls, withdraws revoked access and blocks offline sends", async () => {
	const app = await testPlugin(root, { kind: "server" }, context);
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
		assert.deepEqual(app.errors, []);
	} finally {
		await app.close(context);
	}
});

it("reads privately, pins the instance, refreshes after one command and never replays a lost reply", async (t) => {
	const app = await testPlugin(root, { kind: "server" }, context);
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
		const dir = join(home, ".config", "pi-micromanager");
		const file = join(dir, "roam.sock");
		await mkdir(dir, { recursive: true, mode: 0o700 });
		try {
			studio.listen(file);
			await once(studio, "listening");
		} catch (error) {
			if (!process.env.CI && (error as NodeJS.ErrnoException).code === "EPERM")
				return t.skip("Local environment blocks Unix sockets; CI requires this round trip.");
			throw error;
		}
		await chmod(file, 0o600);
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
