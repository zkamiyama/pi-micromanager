import assert from "node:assert/strict";
import { it } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { AssistantEntry, CompactionEntry, ResetEntry, ToolResultEntry } from "@earendil-works/pi-roam/v1";
import { conversationId, type InputAuthor, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { ids, ROOT_CONVERSATION } from "@earendil-works/pi-roam/v1/testing";
import type { SubmissionId, SubmissionRecord } from "@earendil-works/pi-roam/v1/worker";
import { deliveredAnswer, orderTurn, placedControlEntry } from "../order-turn.ts";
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
// Even a short exchange needs settled input records, not transcript proximity.
async function pick(...rows: Entry[]) {
	const source = rows.find((e) => e.id === prev.id);
	const proof = source && (await checkDelivery([source], [completed(1, source, entry.id)]));
	return orderTurn(rows, here, now, proof)?.offer;
}

it("requires a committed answer to the same person, never a digest, report, drawn input or fork", async () => {
	assert.equal(await pick(last, entry, prev), offer);
	assert.equal(await pick(last, entry), undefined);
	assert.equal(await pick({ ...last, byTaskId: entry.byTaskId! }, entry, prev), undefined);
	assert.equal(orderTurn([last, entry, prev], here, now)?.offerIssue, "offer_witness_missing");
	for (const sender of alternative) {
		if (sender.kind !== "person")
			assert.equal(orderTurn([input(3, "OK", sender), entry, prev], here, now), undefined);
		assert.equal(await pick(input(3, "OK", sender), entry, prev), undefined);
		assert.equal(await pick(last, entry, input(1, "OK", sender)), undefined);
	}
	for (const invalid of [
		input(3, "OK", owner, true),
		input(3, "OK", owner, false, true),
		{ ...last, conversationId: conversationId(ids.conversation("10")) },
	])
		assert.equal(await pick(invalid, entry, prev), undefined);
	for (const invalid of [
		{ ...entry, conversationId: conversationId(ids.conversation("10")) },
		{ ...entry, head: entry.id },
		{ ...entry, edits: [] },
		{ ...entry, kind: CompactionEntry.kind },
		{ ...entry, kind: ResetEntry.kind },
		{ ...entry, kind: ToolResultEntry.kind },
		input(2, "OK"),
	]) {
		assert.equal(await pick(last, invalid, entry, prev), undefined);
		assert.equal(await pick(last, invalid, prev), undefined);
	}
});

it("does not consume a cut, expired or intervening answer as an offer", async () => {
	for (const changed of [
		{ ...answer, stopReason: "aborted" as const },
		{ ...answer, endTurn: false },
		{ ...answer, timestamp: now - 3600001 },
		{ ...answer, timestamp: NaN },
		{ ...answer, content: [] },
		{ ...answer, timestamp: now + 1 },
		{ ...answer, stopReason: "toolUse" as const },
	])
		assert.equal(await pick(last, { ...entry, model: [changed] }, prev), undefined);
	assert.equal(await pick(last, entry, entry, prev), undefined);
	assert.equal(await pick(last, entry, input(2, "OK"), entry, prev), undefined);
	assert.equal(await pick(last, input(2, "OK"), entry, prev), undefined);
});
it("keeps visible text block boundaries and indentation; never synthesizes an identifier", async () => {
	const parts = fauxAssistantMessage(
		[
			{ type: "text", text: "    Shall I run the invo" },
			{ type: "text", text: "ices parser DAG now?" },
		],
		{ timestamp: now - 100 },
	);
	assert.equal(
		await pick(last, { ...entry, model: [parts] }, prev),
		"    Shall I run the invo\n\nices parser DAG now?",
	);
});

const deliveredEntry = { ...entry, id: ids.entry(75) };
const reply = input(76, "それでお願い");
const report = input(66, "another project with YOLO", alternative[3]);
const completed = (id: number, source: Entry, answerId = deliveredEntry.id): SubmissionRecord => ({
	id: id as SubmissionId,
	type: "input",
	status: "done",
	entry: source.id,
	answer: answerId,
	conversationId: here,
});
const checkDelivery = (sources: Entry[], records = sources.map((source, i) => completed(i + 1, source))) =>
	deliveredAnswer(
		{ conversation: here, task: entry.byTaskId!, inputs: records.map((s) => s.id) },
		async (id) => records.find((r) => r.id === id),
		async (id) => sources.find((e) => e.id === id),
	);

it("uses the last placed same-person steer only, without searching past invalid sources", async () => {
	const steer = (item: Entry): Entry => ({ ...item, byTaskId: entry.byTaskId! });
	const final = steer(input(77, "Now use the verified environment."));
	const placed = (source: Entry, id: number): SubmissionRecord => ({
		id: id as SubmissionId,
		type: "input",
		status: "placed",
		entry: source.id,
		conversationId: here,
	});
	const check = (sources: Entry[], rows = sources.map((source, i) => placed(source, i + 1)), first = prev.id) =>
		placedControlEntry(
			{ conversation: here, first, inputs: rows.map((r) => r.id) },
			async (id) => rows.find((r) => r.id === id),
			async (id) => sources.find((s) => s.id === id),
		);
	const entries = [prev, final];
	assert.equal((await check(entries)).entry, final);
	assert.equal((await check([prev, steer(reply), final])).entry, final);
	assert.equal((await check(entries, undefined, final.id)).reason, "input_origin");
	assert.equal((await check([steer(prev), final])).reason, "input_origin");
	assert.equal((await check([prev, reply])).reason, "input_origin");
	for (const mixed of [
		...alternative.map((a) => input(76, "Do something else", a)),
		input(76, "Drawn", owner, true),
		input(76, "Chat", owner, false, true),
		{ ...reply, head: reply.id },
		{ ...reply, edits: [] },
		{ ...reply, conversationId: conversationId(ids.conversation("10")) },
	]) {
		assert.ok((await check([prev, steer(mixed), final])).reason);
		assert.ok((await check([prev, steer(mixed)])).reason);
	}
	const a = placed(prev, 1),
		b = placed(final, 2);
	for (const rows of [
		[],
		[a, a],
		[b, a],
		[a, { ...b, entry: prev.id }],
		[a, { ...b, status: "queued", entry: undefined }],
		[a, completed(2, final)],
		[a, { ...b, type: "continue" }],
		[a, { ...b, conversationId: conversationId(ids.conversation("22")) }],
		[a, { ...b, entry: ids.entry(500) }],
	] as SubmissionRecord[][])
		assert.ok((await check(entries, rows)).reason);
	const many = Array.from({ length: 32 }, (_, i) => steer(input(100 + i, "More")));
	assert.equal((await check([prev, ...many])).reason, "input_set");
});

it("bounds the verified answer and the actual reply separately, including across idle restarts", async () => {
	const proof = await checkDelivery([prev]);
	assert.ok(proof);
	const check = (age: number, lag = 0) =>
		orderTurn([reply, { ...deliveredEntry, model: [{ ...answer, timestamp: now - age }] }], here, now + lag, proof);
	const minute = 60_000;
	assert.equal(check(40 * minute + 36_307, 938)?.offer, offer);
	assert.equal(check(60 * minute)?.offer, offer);
	assert.equal(check(30 * minute, 30 * minute)?.offer, offer);
	assert.equal(check(60 * minute, 1)?.offerIssue, "offer_expired");
	assert.equal(check(0, 30 * minute + 1)?.offerIssue, "reply_expired");
	assert.equal(check(-1)?.offerIssue, "offer_clock");
	assert.equal(check(1000, -1)?.offerIssue, "offer_clock");
	assert.equal(check(0, NaN)?.offerIssue, "offer_clock");
});

it("binds the preceding committed question to the same person after a long tool run", async () => {
	const proof = await checkDelivery([prev, report]);
	assert.ok(proof);
	const tool = { ...entry, id: ids.entry(68), model: [{ ...answer, stopReason: "toolUse" as const }] };
	const rows = [reply, deliveredEntry, tool, report];
	assert.equal(orderTurn(rows, here, now)?.offer, undefined);
	const result = orderTurn(rows, here, now, proof);
	assert.equal(result?.offer, offer);
	assert.deepEqual(result?.prior, []);
	assert.equal(orderTurn([reply, deliveredEntry], here, now, proof)?.offer, offer);
	assert.equal(
		orderTurn([reply, deliveredEntry, { ...tool, kind: CompactionEntry.kind, head: tool.id }], here, now, proof)
			?.offer,
		offer,
	);
	for (const changed of [
		{ ...proof, answer: ids.entry(70) },
		{ ...proof, person: "someone" },
		{ ...proof, task: 88 as typeof proof.task },
		{ ...proof, conversation: conversationId(ids.conversation("77")) },
	])
		assert.equal(orderTurn(rows, here, now, changed)?.offer, undefined);
	for (const row of [
		input(74, "different sender", alternative[0]),
		input(74, "peer", alternative[1]),
		input(74, "plugin", alternative[2]),
		input(74, "other report", alternative[3]),
		{ ...entry, id: ids.entry(72) },
	])
		assert.equal(orderTurn([reply, deliveredEntry, row, report], here, now, proof)?.offer, undefined);
	for (const row of [
		report,
		{ ...tool, kind: CompactionEntry.kind, head: tool.id },
		{ ...tool, kind: ResetEntry.kind },
		input(74, "another owner", alternative[0]),
	])
		assert.equal(orderTurn([reply, row, deliveredEntry], here, now, proof)?.offer, undefined);
	assert.equal(
		orderTurn([{ ...reply, byTaskId: entry.byTaskId! }, deliveredEntry], here, now, proof)?.offer,
		undefined,
	);
	assert.equal(orderTurn([reply, deliveredEntry], here, now + 1800001, proof)?.offer, undefined);
});

it("rejects missing, mismatched, mixed-owner or non-person delivery evidence", async () => {
	const first = completed(1, prev),
		second = completed(2, report);
	const other = await checkDelivery([input(1, "OK", alternative[0])]);
	assert.ok(other);
	assert.equal(orderTurn([reply, deliveredEntry], here, now, other)?.offer, undefined);
	for (const foreign of alternative.slice(1)) assert.equal(await checkDelivery([input(1, "OK", foreign)]), undefined);
	for (const foreign of alternative.slice(0, 3))
		assert.equal(await checkDelivery([prev, input(2, "OK", foreign)]), undefined);
	for (const records of [
		[],
		[first, first],
		[first, { ...second, answer: ids.entry(70) }],
		[first, { ...second, conversationId: conversationId(ids.conversation("77")) }],
		[second, first],
		[{ ...first, status: "placed", answer: undefined }],
		[{ ...first, status: "unanswered", reason: "abort", answer: undefined }],
		[{ ...first, type: "write", answer: undefined }],
		[{ ...first, entry: ids.entry(92) }],
	] as SubmissionRecord[][])
		assert.equal(await checkDelivery([prev, report], records), undefined);
	for (const source of [
		{ ...prev, edits: [] },
		{ ...prev, head: prev.id },
		{ ...prev, conversationId: conversationId(ids.conversation("88")) },
		input(1, "test", owner, true),
	])
		assert.equal(await checkDelivery([source]), undefined);
	assert.equal(await checkDelivery([], [first]), undefined);
	assert.equal(await checkDelivery(Array.from({ length: 33 }, (_, i) => input(i + 1, "test"))), undefined);
});
