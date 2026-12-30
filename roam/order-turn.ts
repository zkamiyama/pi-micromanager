// Read committed events, never rendered sender text, generated tool arguments,
// chat digests, mention expansions or the model's private reasoning.
import { AssistantEntry, SystemEntry, ToolResultEntry } from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, inputAuthor, inputChat, inputMentions, saidParts } from "@earendil-works/pi-roam/v1/harness";
import type { SubmissionId, SubmissionRecord } from "@earendil-works/pi-roam/v1/worker";

type Entry = NonNullable<Parameters<typeof AssistantEntry.is>[0]>;

export const MAX_ANSWER_INPUTS = 32;
const MAX_ANSWER_AGE_MS = 60 * 60_000;
const MAX_REPLY_AGE_MS = 30 * 60_000;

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
// Keep only a single run's opaque input IDs in the worker store. They are NOT proof
// until Durable reports the exact committed answer for each submission.
export type AnswerRun = {
	conversation: Entry["conversationId"];
	task: NonNullable<Entry["byTaskId"]>;
	inputs: readonly SubmissionId[];
};

type Receipt = Pick<AnswerRun, "conversation" | "task"> & {
	answer: Entry["id"];
	person: string;
	entries: readonly Entry["id"][];
};

// Resolve only existing-graph controls. A run can have several placed
// submissions after steering. Durable hands the run between tasks: the task
// which placed a steer need not be the task now running the tool.
export async function placedControlEntry(
	run: Pick<AnswerRun, "conversation" | "inputs"> & { first: Entry["id"] | undefined },
	status: (id: SubmissionId) => Promise<SubmissionRecord | undefined>,
	read: (id: Entry["id"]) => Promise<Entry | undefined>,
) {
	const { inputs, conversation } = run;
	if (!inputs.length || inputs.length > MAX_ANSWER_INPUTS || new Set(inputs).size !== inputs.length)
		return { reason: "input_set" } as const;
	let latest: Entry | undefined;
	let person: NonNullable<ReturnType<typeof ownerInput>>["person"] | undefined;
	for (const id of inputs) {
		const row = await status(id);
		if (
			row?.id !== id ||
			row.type !== "input" ||
			row.status !== "placed" ||
			row.conversationId !== conversation ||
			(latest && row.entry <= latest.id)
		)
			return { reason: "input_placement" } as const;
		const entry = await read(row.entry);
		if (!entry || entry.id !== row.entry || entry.conversationId !== conversation)
			return { reason: "input_entry" } as const;
		if (inputs.length > 1) {
			// Only a direct first input followed by committed plain steers from
			// that person. Never skip an intervening entry or concatenate text.
			const owner = ownerInput(entry);
			if (
				!owner ||
				entry.head !== undefined ||
				entry.edits !== undefined ||
				inputChat(entry) ||
				inputMentions(entry).length ||
				(person !== undefined
					? entry.byTaskId === undefined || person !== owner.person
					: entry.byTaskId !== undefined || entry.id !== run.first)
			)
				return { reason: "input_origin" } as const;
			person = owner.person;
		}
		latest = entry;
	}
	return { entry: latest! } as const;
}

export async function deliveredAnswer(
	run: AnswerRun,
	status: (id: SubmissionId) => Promise<SubmissionRecord | undefined>,
	read: (id: Entry["id"]) => Promise<Entry | undefined>,
): Promise<Receipt | undefined> {
	if (!run.inputs.length || run.inputs.length > MAX_ANSWER_INPUTS || new Set(run.inputs).size !== run.inputs.length)
		return;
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
		recipient = {
			conversation: run.conversation,
			task: run.task,
			answer: row.answer,
			person: author.person,
			entries,
		};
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
	const refused = (offerIssue: string) => ({ ...current, prior, offer: undefined, offerIssue });
	if (!delivered) return refused("offer_witness_missing");
	if (delivered.person !== current.person) return refused("offer_recipient");
	if (
		delivered.conversation !== conversation ||
		answer?.kind !== AssistantEntry.kind ||
		answer.byTaskId === undefined ||
		delivered.answer !== answer.id ||
		delivered.task !== answer.byTaskId ||
		(previous >= 0 && !delivered.entries.includes(tail[previous]!.id))
	)
		return refused("offer_interrupted");
	if (entry.byTaskId !== undefined) return refused("reply_queued");
	if (inputChat(entry) || inputMentions(entry).length) return refused("reply_context");
	if (
		answer.model?.length !== 1 ||
		m?.role !== "assistant" ||
		m.stopReason !== "stop" ||
		m.endTurn === false ||
		m.content.some((p) => p.type === "toolCall")
	)
		return refused("offer_turn");

	// Review only the visible part of the witnessed run. A compaction before
	// the answer can shorten this window, but cannot bridge a later boundary.
	const during = tail.slice(i + 2, previous < 0 ? undefined : previous).filter((e) => e.id >= delivered.entries[0]!);
	for (const e of during) {
		if (e.kind === ToolResultEntry.kind) continue;
		if (
			e.kind === AssistantEntry.kind &&
			e.model?.length === 1 &&
			e.model[0]?.role === "assistant" &&
			e.model[0].stopReason === "toolUse"
		)
			continue;
		if (e.kind === INPUT_ENTRY && delivered.entries.includes(e.id)) continue;
		return refused("offer_interrupted");
	}

	// A fresh acceptance can follow an idle worker restart. Bound the age of
	// both the verified answer and the owner's actual reply at dispatch.
	if (
		!Number.isSafeInteger(now) ||
		!Number.isSafeInteger(current.timestamp) ||
		!Number.isSafeInteger(m.timestamp) ||
		now < current.timestamp ||
		current.timestamp < m.timestamp
	)
		return refused("offer_clock");
	if (now - m.timestamp > MAX_ANSWER_AGE_MS) return refused("offer_expired");
	if (now - current.timestamp > MAX_REPLY_AGE_MS) return refused("reply_expired");
	const offer = visibleAnswer(m.content);
	return offer ? { ...current, prior, offer, offerIssue: undefined } : refused("offer_turn");
}
