// Read committed events, never rendered sender text, generated tool arguments,
// chat digests, mention expansions or the model's private reasoning.
import { AssistantEntry, SystemEntry, ToolResultEntry } from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, inputAuthor, inputChat, inputMentions, saidParts } from "@earendil-works/pi-roam/v1/harness";

type Entry = NonNullable<Parameters<typeof AssistantEntry.is>[0]>;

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

// Entries are newest first. Never step through a fork, handoff, replacement,
// plugin update or another person's input to find a convenient earlier turn.
export function orderTurn(items: readonly Entry[], conversation: Entry["conversationId"], now: number) {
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
	let offer: string | undefined;
	if (
		previous > i + 1 &&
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
		!tail
			.slice(i + 2, previous)
			.some((e) => e.model?.some((p) => p.role === "assistant" && p.stopReason !== "toolUse"))
	) {
		// Match the public transcript's text-block boundaries. Leading spaces
		// can mark an indented code block and are not decorative here.
		offer = m.content
			.flatMap((p) => (p.type === "text" ? [p.text] : []))
			.join("\n\n")
			.trimEnd();
	}
	return { ...current, prior, offer };
}
