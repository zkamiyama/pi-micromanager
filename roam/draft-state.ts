// The SDK already partitions stored slots by signed-in person. Use tuples so
// a separator in a project or conversation cannot turn it into another key.

import type { HomeReceipt } from "./home-api.ts";
import type { Origin } from "./return-link.ts";
import type { Progress } from "./workspace-api.ts";

export function goalPart(instance: string, project: string, origin?: Origin, temporary = false) {
	return JSON.stringify([
		temporary ? "unbound-goal" : "goal",
		instance,
		project,
		...(origin ? [origin.workspace, origin.session, origin.conversation] : []),
	]);
}

// In-flight calls own their receipt until they settle. After a reload only
// the ID remains, so an undefined phase permits a read but never a replay.
export type Launch = Progress | { phase: "submitting" | "dispatching" };
export function launchState(phase: Launch["phase"] | undefined) {
	const polling = phase === undefined || phase === "planning" || phase === "starting";
	return {
		pending: polling || phase === "submitting" || phase === "dispatching",
		polling,
		review: phase === "review" || phase === "answer",
		keepSource: phase !== "complete",
	};
}

// A revision may inherit restrictions but never grants new permission.
export function revisionChoices(autoStart: boolean, homeUpdates: boolean, declinedInReview: boolean) {
	return { manual: !autoStart, declined: !homeUpdates || declinedInReview };
}

// A receipt alone is not a reason to reopen a review. The server must still
// offer the same one-use ticket for the exact ordered destinations.
export function reviewForRetry<T extends { ticket: string; part: string }>(
	last: T | undefined,
	ticket: string,
	part: string,
) {
	return last?.ticket === ticket && last.part === part ? last : undefined;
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

// The host rejects stale or withheld answers before home.decide. Keep these
// only on the open page. An uncertain write may already have been accepted.
export type ReplyAttempt =
	| { phase: "sending"; id: string }
	| { phase: "rejected"; text: string }
	| { phase: "withheld"; text: string; reason: HomeReceipt["reason"] };
export function settleReply(
	current: ReplyAttempt | undefined,
	id: string,
	answer: string,
	receipt: HomeReceipt,
	fresh: string,
): ReplyAttempt | undefined {
	if (current?.phase !== "sending" || current.id !== id) return current;
	if (!fresh && receipt.status === "withheld") return { phase: "withheld", text: answer, reason: receipt.reason };
	if (!fresh && receipt.status === "stale") return { phase: "rejected", text: answer };
	return undefined;
}

export function claimReply(slot: Words, attempt: ReplyAttempt | undefined, reviewed: string) {
	if (!reviewed.trim() || attempt?.phase === "sending") return false;
	if (slot.read()) return retireWords(slot, reviewed);
	// Refreshing a stale question can help. A refused answer needs an edit.
	return attempt?.phase === "rejected" && attempt.text === reviewed;
}

// A missing attachment and an editor that never had one require different
// decisions. Reading a reminder does not restore authorization to share data.
export function evidenceState(
	expected: boolean,
	evidence: { project: string; routing: string } | undefined,
	project: string,
	routing: string | undefined,
) {
	if (!evidence) return expected ? "detached" : "none";
	if (!routing) return "checking";
	return evidence.project === project && evidence.routing === routing ? "attached" : "mismatch";
}
