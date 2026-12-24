// Reserve once before the Studio call, even across competing owner pages.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids, owner, person, testPlugin, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { Routes, routeGoal } from "../return-server.ts";
import { installedPlugin } from "./installed.ts";

it("pins an immutable source across retries, ignores unbound goals and strips the address before Studio", async (t) => {
	const app = await testPlugin(await installedPlugin(t), { kind: "server" }, context);
	t.after(() => app.close(context));
	const me = await owner(app, context);
	const other = await person(app, { name: "Other" }, context);
	const store = await thingsStore(app.host, context);
	await store.setOwner({ person: other.person, owner: true }, context);
	const session = ids.session("chat");
	const from = { workspace: session, session, conversation: ids.conversation("1") };
	const goal = { project: "app", text: "Build a report", requestId: randomUUID() };
	const reserve = (replyTo?: unknown, principal = me, requestId = goal.requestId, project = goal.project) =>
		app.host.root(
			(ctx) =>
				routeGoal(
					{
						op: "goal.submit",
						instance: "host",
						payload: JSON.stringify({ ...goal, project, requestId, replyTo }),
					},
					principal.person,
					ctx,
				),
			context,
			{ principal },
		);
	assert.deepEqual(JSON.parse((await reserve()).payload), goal);
	await assert.rejects(reserve({ ...from, workspace: "other" }), /Invalid origin/);
	await assert.rejects(reserve({ ...from, conversation: "" }), /Invalid origin/);
	await assert.rejects(reserve(from, me, randomUUID(), ""), /Choose a project/);
	const first = await reserve(from);
	assert.deepEqual(JSON.parse(first.payload), { ...goal, chat: true });
	assert.deepEqual(await reserve(from), first);
	await assert.rejects(reserve({ ...from, conversation: ids.conversation("2") }), /Origin changed/);
	await assert.rejects(reserve(from, other), /Origin changed/);
	await reserve({ workspace: "pi", session: "", conversation: "" }, me, randomUUID());
	await app.host.root(async (ctx) => {
		const db = await ctx.get(Routes, {});
		const k = { key: goal.requestId };
		assert.equal(await db.delivered(k, ctx), false);
		await db.confirm(k, ctx);
		await db.confirm(k, ctx);
		assert.equal(await db.delivered(k, ctx), true);
		assert.equal(await db.delivered({ key: randomUUID() }, ctx), false);
		assert.deepEqual((await db.recipient({ receipt: goal.requestId }, ctx))?.origin, from);
	}, context);
	assert.deepEqual(app.errors, []);
});
