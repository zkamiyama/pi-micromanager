import assert from "node:assert/strict";
import { it } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { AssistantEntry, CompactionEntry, ResetEntry, ToolResultEntry } from "@earendil-works/pi-roam/v1";
import { conversationId, type InputAuthor, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { ids, ROOT_CONVERSATION } from "@earendil-works/pi-roam/v1/testing";
import { orderTurn } from "../order-turn.ts";
import { mmPlugin } from "../plugin.ts";

type Entry = Parameters<typeof orderTurn>[0][number];
const here = conversationId(ROOT_CONVERSATION);
const owner = { kind: "person", person: ids.person("lea"), name: "Lea" } as const;
const alternative: InputAuthor[] = [
	{ ...owner, person: ids.person("someone") },
	{ kind: "agent", session: ids.session("peer"), name: "peer" },
	{ kind: "plugin", plugin: mmPlugin.name, name: "Task Graph" },
	{ kind: "subagent", conversation: ids.conversation("99"), name: "peer", outcome: "answered" },
];
const now = Date.now();
function input(id: number, words: string, author: InputAuthor = owner, drawn = false, chat = false): Entry {
	const draft = inputDraft(
		author,
		words,
		[],
		drawn ? { kind: "test.event", data: {} } : undefined,
		chat ? { messages: 1, text: "invoices DAG YOLO" } : undefined,
	);
	return {
		...draft.entry,
		id: id as Entry["id"],
		conversationId: here,
		model: [{ role: "user", content: [...draft.content], timestamp: now }],
	};
}
const last = input(3, "OK"),
	prev = input(1, "What is left to do?");
const offer = "Shall I run the invoices parser DAG now?";
const answer = fauxAssistantMessage(
	[
		{ type: "thinking", thinking: "hidden YOLO" },
		{ type: "text", text: offer },
	],
	{ timestamp: now - 100 },
);
const entry: Entry = {
	id: 2 as Entry["id"],
	conversationId: here,
	byTaskId: 1 as Entry["byTaskId"],
	kind: AssistantEntry.kind,
	model: [answer],
};
const pick = (...rows: Entry[]) => orderTurn(rows, here, now)?.offer;

it("requires a committed answer to the same person, never a digest, report, drawn input or fork", () => {
	assert.equal(pick(last, entry, prev), offer);
	assert.equal(pick(last, entry), undefined);
	assert.equal(pick({ ...last, byTaskId: entry.byTaskId! }, entry, prev), undefined);
	assert.equal(orderTurn([last, entry, prev], here, now + 1800001)?.offer, undefined);
	for (const sender of alternative) {
		if (sender.kind !== "person")
			assert.equal(orderTurn([input(3, "OK", sender), entry, prev], here, now), undefined);
		assert.equal(pick(input(3, "OK", sender), entry, prev), undefined);
		assert.equal(pick(last, entry, input(1, "OK", sender)), undefined);
	}
	for (const invalid of [
		input(3, "OK", owner, true),
		input(3, "OK", owner, false, true),
		{ ...last, conversationId: conversationId(ids.conversation("10")) },
	])
		assert.equal(pick(invalid, entry, prev), undefined);
	for (const invalid of [
		{ ...entry, conversationId: conversationId(ids.conversation("10")) },
		{ ...entry, head: entry.id },
		{ ...entry, edits: [] },
		{ ...entry, kind: CompactionEntry.kind },
		{ ...entry, kind: ResetEntry.kind },
		{ ...entry, kind: ToolResultEntry.kind },
		input(2, "OK"),
	]) {
		assert.equal(pick(last, invalid, entry, prev), undefined);
		assert.equal(pick(last, invalid, prev), undefined);
	}
});

it("does not consume a cut, expired or intervening answer as an offer", () => {
	for (const changed of [
		{ ...answer, stopReason: "aborted" as const },
		{ ...answer, endTurn: false },
		{ ...answer, timestamp: now - 1800001 },
		{ ...answer, timestamp: now + 1 },
		{ ...answer, stopReason: "toolUse" as const },
	])
		assert.equal(pick(last, { ...entry, model: [changed] }, prev), undefined);
	assert.equal(pick(last, entry, entry, prev), undefined);
	assert.equal(pick(last, entry, input(2, "OK"), entry, prev), offer);
	assert.equal(pick(last, input(2, "OK"), entry, prev), undefined);
});
it("keeps visible text block boundaries and indentation; never synthesizes an identifier", () => {
	const parts = fauxAssistantMessage(
		[
			{ type: "text", text: "    Shall I run the invo" },
			{ type: "text", text: "ices parser DAG now?" },
		],
		{ timestamp: now - 100 },
	);
	assert.equal(pick(last, { ...entry, model: [parts] }, prev), "    Shall I run the invo\n\nices parser DAG now?");
});
