import type { Step } from "./wire.ts";

// Scheduling permits new work. Only the host's live run count tells us
// whether existing work is still in flight (including QC after a pause).
export function workSummary(steps: readonly Pick<Step, "status" | "active">[]) {
	let running = 0;
	let attention = false;
	for (const step of steps) {
		running += step.active ?? Number(step.status === "running");
		if (["held", "needs_human", "waiting"].includes(step.status)) attention = true;
	}
	return { running, attention };
}

export function listState(count: number, truncated: boolean) {
	if (count) return truncated ? "partial" : "listed";
	return truncated ? "unavailable" : "empty";
}

// There can be one outstanding write for a resource in a project.
// A late callback cannot free a different visit's claim.
export function writeState(owner: string | undefined, visit: string) {
	return owner === undefined ? "idle" : owner === visit ? "writing" : "waiting";
}

export function afterWrite(owner: string | undefined, visit: string) {
	return owner === visit ? undefined : owner;
}
