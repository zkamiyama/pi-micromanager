// Read committed events, never rendered sender text, generated tool arguments,
// chat digests, mention expansions or the model's private reasoning.
import { AssistantEntry, SystemEntry, ToolResultEntry } from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, inputAuthor, inputChat, inputMentions, saidParts } from "@earendil-works/pi-roam/v1/harness";
import type { SubmissionId, SubmissionRecord } from "@earendil-works/pi-roam/v1/worker";

type Entry = NonNullable<Parameters<typeof AssistantEntry.is>[0]>;

// Match the public transcript's text-block boundaries. Leading spaces
// can mark an indented code block and are not decorative here.
export function visibleAnswer(parts: readonly { type: string; text?: string }[]) {
	return parts
		.flatMap((p) => (p.type === "text" && typeof p.text === "string" ? [p.text] : []))
		.join("\n\n")
		.trimEnd();
}

function ownerInput(entry: Entry) {
	if (entry.kind !== INPUT_ENTRY || entry.model?.length !== 1) return;
	const author = inputAuthor(entry),
		message = entry.model[0];
	if (author?.kind !== "person" || message?.role !== "user" || typeof message.content === "string") return;
	const parts = saidParts(message.content, entry);
	if (!parts.length || parts.some((p) => p.type !== "text")) return;
	const words = parts
		.map((p) => (p.type === "text" ? p.text : ""))
		.join(" ")
		.trim();
	if (!words) return;
	return { words, person: author.person, entry: String(entry.id), timestamp: message.timestamp };
}

// A long run can push its owner's message out of the small history window.
// Keep only a single run's opaque input IDs in the worker. They are NOT proof
// until Durable reports the exact committed answer for each submission.
export type AnswerRun = {
	conversation: Entry["conversationId"];
	task: NonNullable<Entry["byTaskId"]>;
	inputs: readonly SubmissionId[];
};

type Receipt = { task: AnswerRun["task"]; answer: Entry["id"]; person: string; entries: readonly Entry["id"][] };
export async function deliveredAnswer(
	run: AnswerRun,
	status: (id: SubmissionId) => Promise<SubmissionRecord | undefined>,
	read: (id: Entry["id"]) => Promise<Entry | undefined>,
): Promise<Receipt | undefined> {
	if (!run.inputs.length || run.inputs.length > 32 || new Set(run.inputs).size !== run.inputs.length) return;
	let recipient: Receipt | undefined;
	const entries: Entry["id"][] = [];
	for (const id of run.inputs) {
		const row = await status(id);
		if (
			!row ||
			row.id !== id ||
			row.conversationId !== run.conversation ||
			row.type !== "input" ||
			row.status !== "done" ||
			row.entry >= row.answer ||
			(entries.length > 0 && row.entry <= entries[entries.length - 1]!) ||
			(recipient && recipient.answer !== row.answer)
		)
			return;
		const source = await read(row.entry);
		if (
			!source ||
			source.id !== row.entry ||
			source.conversationId !== run.conversation ||
			source.kind !== INPUT_ENTRY ||
			source.head !== undefined ||
			source.edits !== undefined
		)
			return;
		entries.push(source.id);
		const author = inputAuthor(source);
		// Reports can be co-delivered *inside* the person's run. Their text is
		// never evidence, a recipient, or a project hint. A report-only run fails.
		if (author?.kind === "subagent" || (author?.kind === "conversation" && !author.main)) {
			if (!recipient) return;
			continue;
		}
		if (author?.kind !== "person" || (recipient && recipient.person !== author.person)) return;
		recipient = { task: run.task, answer: row.answer, person: author.person, entries };
	}
	return recipient;
}

// Entries are newest first. Never step through a fork, handoff, replacement,
// plugin update or another person's input to find a convenient earlier turn.
export function orderTurn(
	items: readonly Entry[],
	conversation: Entry["conversationId"],
	now: number,
	delivered?: Receipt,
) {
	const tail: Entry[] = [];
	for (const e of items) {
		if (e.conversationId !== conversation || e.head !== undefined || e.edits !== undefined) break;
		if (e.kind !== SystemEntry.kind) tail.push(e);
	}
	const i = tail.findIndex((e) => inputAuthor(e) || e.model?.some((m) => m.role === "user"));
	if (i < 0) return;
	const entry = tail[i]!;
	const current = ownerInput(entry);
	if (!current) return;
	const prior: string[] = [];
	let previous = -1;
	for (let n = i + 1; n < tail.length && prior.length < 6; n++) {
		const e = tail[n]!;
		if (e.kind === AssistantEntry.kind || e.kind === ToolResultEntry.kind) continue;
		const turn = ownerInput(e);
		if (!turn || turn.person !== current.person) break;
		if (previous < 0) previous = n;
		prior.push(turn.words);
	}
	const answer = tail[i + 1],
		m = answer?.model?.[0];
	// Validate the visible part of the originating run too. A compaction
	// before a fresh answer may shorten it, never extend it to an old offer.
	const during = tail
		.slice(i + 2, previous < 0 ? undefined : previous)
		.filter((e) => !delivered || e.id >= delivered.entries[0]!);
	let offer: string | undefined;
	if (
		(delivered
			? delivered.person === current.person &&
				delivered.answer === answer?.id &&
				delivered.task === answer?.byTaskId &&
				(previous < 0 || delivered.entries.includes(tail[previous]!.id))
			: previous > i + 1) &&
		entry.byTaskId === undefined &&
		now >= current.timestamp &&
		answer?.kind === AssistantEntry.kind &&
		answer.byTaskId !== undefined &&
		answer.model?.length === 1 &&
		m?.role === "assistant" &&
		m.stopReason === "stop" &&
		m.endTurn !== false &&
		!m.content.some((p) => p.type === "toolCall") &&
		current.timestamp >= m.timestamp &&
		now - m.timestamp <= 30 * 60_000 &&
		!inputChat(entry) &&
		!inputMentions(entry).length &&
		during.every(
			(e) =>
				e.kind === ToolResultEntry.kind ||
				(e.kind === AssistantEntry.kind &&
					e.model?.length === 1 &&
					e.model[0]?.role === "assistant" &&
					e.model[0].stopReason === "toolUse") ||
				(e.kind === INPUT_ENTRY && delivered?.entries.includes(e.id)),
		)
	) {
		offer = visibleAnswer(m.content);
	}
	return { ...current, prior, offer };
}
