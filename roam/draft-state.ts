// The SDK already partitions stored slots by signed-in person. Use tuples so
// a separator in a project or conversation cannot turn it into another key.
import type { Origin } from "./return-link.ts";

export function goalPart(instance: string, project: string, origin?: Origin) {
	return JSON.stringify([
		"goal",
		instance,
		project,
		...(origin ? [origin.workspace, origin.session, origin.conversation] : []),
	]);
}

export function homePart(
	kind: "answer" | "discussion",
	instance: string,
	project: string,
	workflow: string,
	binding: string,
	question: string,
	recipient?: string,
) {
	return JSON.stringify([kind, instance, project, workflow, binding, question, recipient]);
}

type Words = { read(): string; remove(): void; set(text: string): boolean };

// Consume only what was on screen. No settlement callback may mutate an
// editor. A request with a lost acknowledgement is already a submission.
export function retireWords(slot: Words, reviewed: string) {
	if (!reviewed.trim() || slot.read() !== reviewed) return false;
	slot.remove();
	return true;
}

// Only an explicit revision of this request may re-open the original words.
// Preserve any fresh input even if the person returned to the same project.
export function reviseWords(slot: Words, requestId: string, current: string, text: string) {
	if (!requestId || current !== requestId || slot.read() !== "" || !text) return;
	return slot.set(text);
}
