import type { Static } from "@earendil-works/pi-roam/v1";
import type { dispatchTool } from "./order.ts";

// Coding owns language interpretation. An exact excerpt ties its decision to
// this owner turn, but cannot establish the meaning of the quoted words.
export function dispatchGoal(words: string, decision: Static<typeof dispatchTool.parameters>) {
	if (decision.target !== "task_graph" || decision.intent !== "run_now") return;
	const request = words.trim();
	const excerpt = decision.evidence.trim();
	if (!excerpt || !request.includes(excerpt)) return;
	// Preserve all constraints. Resolved references supplement the request.
	const context = decision.context.trim();
	const goal = context ? `${request}\n\nReferenced work: ${context}` : request;
	return goal.length <= 3000 ? goal : undefined;
}
