// Real Inbox, including native dismissal and overlapping deliveries.
import assert from "node:assert/strict";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	PI_WORKSPACE,
	Request,
	RequestInbox,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { owner, person, testPlugin, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { Reminder } from "../inbox.ts";
import { Receipts, syncInbox } from "../inbox-server.ts";
import { installedPlugin } from "./installed.ts";

it("reconciles only the owner's opaque reminders and never replays a dismissal", async (t) => {
	const server = await testPlugin(await installedPlugin(t), { kind: "server" }, context);
	t.after(() => server.close(context));
	const me = await owner(server, context);
	const guest = await person(server, { name: "Guest" }, context);
	const binding = "a".repeat(64);
	const other = "b".repeat(64);
	const permission = { id: "c".repeat(64), kind: "permission", token: "private" };
	const question = { id: "d".repeat(64), kind: "clarification", text: "private" };
	const sync = (route: string, cards: { id: string; kind: string }[], principal = me, target = principal.person) =>
		server.host.root((ctx) => syncInbox(ctx, target, route, cards), context, { principal });
	const count = (principal = me) =>
		server.host.root(async (ctx) => (await ctx.get(RequestInbox, {})).count({}, ctx), context, { principal });
	const page = (principal = me, closed = false) =>
		server.host.root(
			async (ctx) => (await (await ctx.get(RequestInbox, {})).page({ closed, limit: 100 }, ctx)).rows,
			context,
			{ principal },
		);
	await sync(binding, [permission], guest);
	await sync(binding, [permission], guest, me.person);
	await sync(binding, [permission], me, guest.person);
	await sync(binding, [{ id: "secret text", kind: "permission" }]);
	assert.deepEqual(await page(), []);
	assert.deepEqual(await page(guest), []);
	await Promise.all([sync(binding, [permission, permission]), sync(binding, [permission])]);
	await sync(binding, [{ id: "missing identifier", kind: "permission" }]);
	const inbox = await page();
	assert.equal(inbox.length, 1);
	const [notice] = inbox;
	assert.equal(notice.type, Reminder.name);
	assert.deepEqual(notice.input, { binding, decision: permission.id, kind: "permission" });
	assert.equal(notice.canAnswer, true);
	assert.equal(notice.canWithdraw, true);
	assert.deepEqual(await page(guest), []);
	const store = await thingsStore(server.host, context);
	await store.setOwner({ person: guest.person, owner: true }, context);
	assert.deepEqual(await page(guest), []);
	await sync(other, [question], guest);
	assert.equal(await count(guest), 1);
	assert.equal(await count(), 1);
	await store.setOwner({ person: guest.person, owner: false }, context);
	await sync(binding, [permission], guest);
	assert.equal(await count(guest), 0);
	assert.ok((await page(guest)).every((row) => !row.canAnswer));
	await sync(other, [question]);
	await sync(binding, [permission]);
	assert.equal((await page()).length, 2);
	assert.equal(await count(), 2);
	await server.host.root(
		async (ctx) => {
			const request = await ctx.get(Request, { request: notice.request });
			await withTicks(request, "respond")!.decline({}, ctx);
		},
		context,
		{ principal: me },
	);
	await sync(binding, [permission]);
	const open = await page();
	assert.deepEqual(
		open.map((row) => row.input),
		[{ binding: other, decision: question.id, kind: "clarification" }],
	);
	const target = { person: me.person, binding: other, decision: question.id };
	const mark = (answered: boolean) =>
		server.host.root(async (ctx) => (await ctx.get(Receipts, {})).mark({ ...target, answered }, ctx), context, {
			principal: me,
		});
	assert.deepEqual(await mark(false), { seen: true, answered: false });
	await sync(other, [question]);
	assert.equal(await count(), 1);
	await sync(other, []);
	assert.equal((await page(me, true)).find((r) => r.request === open[0].request)?.youAnswered, false);
	await sync(other, [
		{ id: question.id, kind: "paused" },
		{ id: permission.id, kind: "error" },
	]);
	assert.equal(await count(), 0);
	await sync(other, [question]);
	assert.deepEqual(await mark(true), { seen: true, answered: true });
	assert.deepEqual(await mark(false), { seen: true, answered: true });
	await sync(other, []);
	assert.deepEqual(await page(), []);
	assert.equal((await page(me, true)).length, 3);
	assert.ok((await page(me, true)).some((r) => r.youAnswered && r.outcome?.kind === "resolved"));
	assert.deepEqual(server.errors, []);
});

it("renews an expired notification only while the original decision still needs a reply", async (t) => {
	const server = await testPlugin(await installedPlugin(t), { kind: "server" }, context);
	t.after(() => server.close(context));
	const principal = await owner(server, context);
	const binding = "a".repeat(64);
	const decision = "b".repeat(64);
	const kind = "intervention";
	await server.host.root(
		async (ctx) => {
			const workspace = await ctx.get(Workspace, { workspace: PI_WORKSPACE });
			const { request } = await withTicks(workspace, "request")!.raise(
				{
					type: Reminder.name,
					input: { binding, decision, kind },
					why: "Micromanager",
					key: `${binding}:${decision}`,
					to: [principal.person],
					lasts: 1,
				},
				ctx,
			);
			const inbox = await ctx.get(RequestInbox, {});
			const initial = inbox.revision.value;
			const recent = async () => (await inbox.page({ closed: true, limit: 1 }, ctx)).rows[0];
			if (!(await recent())) await until(inbox.revision, (value) => value !== initial, within("expiry", ctx));
			assert.equal((await recent()).outcome?.kind, "expired");
			const card = { id: decision, kind };
			await syncInbox(ctx, principal.person, binding, [card]);
			await syncInbox(ctx, principal.person, binding, [card]);
			const { rows } = await inbox.page({ closed: false, limit: 2 }, ctx);
			assert.equal(rows.length, 1);
			assert.notEqual(rows[0].request, request);
			await syncInbox(ctx, principal.person, binding, []);
			assert.equal(await inbox.count({}, ctx), 0);
			await syncInbox(ctx, principal.person, binding, [card]);
			const reopened = (await inbox.page({ closed: false, limit: 1 }, ctx)).rows[0];
			assert.notEqual(reopened.request, rows[0].request);
			const reminder = await ctx.get(Request, { request: reopened.request });
			await withTicks(reminder, "respond")!.decline({}, ctx);
			await syncInbox(ctx, principal.person, binding, [card]);
			assert.equal(await inbox.count({}, ctx), 0);
		},
		context,
		{ principal },
	);
	assert.deepEqual(server.errors, []);
});
