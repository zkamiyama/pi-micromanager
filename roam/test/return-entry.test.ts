// Real Roam worker admission and Durable history, with an isolated in-memory session.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import {
	checkValue,
	constant,
	BACKGROUND_CONTEXT as context,
	defineFacet,
	epochNow,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ids, ROOT_CONVERSATION, refused, testPlugin } from "@earendil-works/pi-roam/v1/testing";
import { createModels, createRegistry, Harness, MemoryStorage } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { EntryRoute, HomeEntry, ReturnEntry } from "../return-entry.ts";
import { installedPlugin } from "./installed.ts";

it("places one opaque passive card in the original conversation even on redelivery", async (t) => {
	const durable = await Harness.open(
		new MemoryStorage(),
		{ models: createModels(), registry: createRegistry() },
		context,
	);
	t.after(() => durable.close(context));
	const main = await durable.root(context);
	const target = await durable.createConversation({ ownership: { kind: "ownerless" } }, context);
	const conversation = conversationKey(target.id);
	const conversations = new Map<ConversationKey, { archived?: true }>();
	const facet = defineFacet((host, self) => {
		host.serve(SessionHarness, { compose: (table) => table[0]?.value });
		host.serve(SessionSettings, { compose: (table) => table[0]?.value ?? null });
		self.contribute(SessionHarness, {
			durable,
			ready: async () => {},
			closing: false,
			deadline: constant({ wakeAt: epochNow() }),
			active: constant(false),
			locations: constant({}),
			objects: undefined,
			location: async () => undefined,
			env: async () => undefined,
			submit: async () => assert.fail("a passive write must not submit a prompt"),
		});
		self.contribute(SessionSettings, {
			known: true,
			ended: false,
			main: ROOT_CONVERSATION,
			model: null,
			location: null,
			conversations,
		});
	});
	const session = ids.session("home");
	const plugin = await installedPlugin(t);
	const app = await testPlugin(plugin, { kind: "worker", session, stubs: [{ name: "pi.harness", facet }] }, context);
	t.after(() => app.close(context));
	const receipt = randomUUID();
	const route = { session, conversation, receipt };
	const deliver = (target: EntryRoute, principal: PiRoamPrincipal = { kind: "server" }) =>
		app.host.root(
			async (ctx) => {
				const worker = await ctx.get(ReturnEntry, { session: target.session });
				return worker.place({ conversation: target.conversation, receipt: target.receipt }, ctx);
			},
			context,
			{ principal },
		);
	assert.ok(checkValue(EntryRoute, { ...route, text: "private" }));
	await refused(deliver(route, { kind: "person", person: ids.person("owner"), name: "Owner" }));
	await refused(deliver(route, { kind: "worker", session }));
	assert.equal(await deliver({ ...route, conversation: ids.conversation("99999999999999999999") }), false);
	assert.equal(await deliver({ ...route, conversation: ids.conversation("42") }), false);
	conversations.set(conversation, { archived: true });
	assert.equal(await deliver(route), false);
	conversations.delete(conversation);
	assert.deepEqual(await Promise.all([deliver(route), deliver(route)]), [true, true]);
	assert.equal(await deliver(route), true);
	assert.deepEqual((await main.entries({}, 10, undefined, context)).items, []);
	const { items } = await target.entries({}, 10, undefined, context);
	assert.deepEqual(
		items.map((e) => [e.kind, e.data]),
		[[HomeEntry.kind, { receipt }]],
	);
	assert.equal(items[0].model, undefined);
	assert.deepEqual((await target.context(context)).messages, []);
});
