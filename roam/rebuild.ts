// A Home intervention locates the decision. Only node.info supplies the proposal;
// neither the prompt text nor a transcript entry can turn into a permission.
import type { HomeCard, HomeCards } from "./home-api.ts";
import type { NodeInfo, NodeScope } from "./node-api.ts";
import type { Flow, Step } from "./wire.ts";

export type Plan = NonNullable<NodeInfo["rebuild"]>;
export type Request = HomeCard & { taskId: string };

export function isRebuild(card: HomeCard): card is Request {
	return (
		card.kind === "intervention" &&
		card.status === "Rebuild decision required" &&
		!!card.taskId &&
		!card.approval &&
		card.options.length === 0
	);
}

export function pendingRebuild(frame: HomeCards) {
	if (frame.enabled !== false || frame.truncated !== false || frame.complete !== false || frame.running !== 0) return;
	const proposals = frame.cards.filter(isRebuild);
	return proposals.length === 1 ? proposals[0] : undefined;
}

// A held parent is still visible in Task Graph while the scheduler runs its
// reserved Supervisor investigation. Only the empty, informational hold is
// progress. Never suppress a real choice, a paused workflow or a different hold.
export function rebuildInProgress(flow: Flow, frame: HomeCards, card: HomeCard) {
	if (
		flow.scheduling !== "running" ||
		frame.enabled !== true ||
		frame.truncated ||
		frame.complete ||
		frame.workflowId !== flow.id ||
		frame.project !== flow.project ||
		frame.revision !== flow.revision ||
		frame.generation !== flow.generation ||
		card.kind !== "intervention" ||
		card.question !== "This step is on hold." ||
		card.options.length ||
		card.report ||
		card.status ||
		card.approval ||
		!flow.steps.some((s) => s.id === card.taskId && s.status === "held")
	)
		return false;
	const synthesis = flow.steps.find((s) => s.id === "synthesis-supervisor-rebuild");
	if (
		!synthesis ||
		!["blocked", "ready", "running"].includes(synthesis.status) ||
		![1, 2].includes(synthesis.dependsOn.length)
	)
		return false;
	return synthesis.dependsOn.every(
		(id, i) =>
			id === `diag-supervisor-rebuild-review-${i}` &&
			flow.steps.some(
				(s) =>
					s.id === id &&
					s.dependsOn.length === 1 &&
					s.dependsOn[0] === card.taskId &&
					["ready", "running", "done"].includes(s.status),
			),
	);
}

function readable(s: unknown, limit: number) {
	return (
		typeof s === "string" &&
		!!s.trim() &&
		s.length <= limit &&
		!s.includes("[withheld]") &&
		!/[\u202a-\u202e\u2066-\u2069]/u.test(s)
	);
}

export function readablePlan(plan: Plan | undefined): plan is Plan {
	// The profile projection can truncate a joined string at 200 characters.
	return (
		!!plan &&
		readable(plan.direction, 1200) &&
		readable(plan.profile, 199) &&
		Array.isArray(plan.investigations) &&
		plan.investigations.length >= 1 &&
		plan.investigations.length <= 2 &&
		plan.investigations.every((title) => readable(title, 200))
	);
}

export function samePlan(a: Plan, b: Plan | undefined) {
	return (
		readablePlan(b) &&
		a.direction === b.direction &&
		a.profile === b.profile &&
		a.investigations.length === b.investigations.length &&
		a.investigations.every((v, i) => v === b.investigations[i])
	);
}

export function sameRequest(frame: HomeCards, scope: NodeScope, card: Request) {
	const live = pendingRebuild(frame);
	return (
		frame.project === scope.project &&
		frame.workflowId === scope.workflowId &&
		frame.revision === scope.revision &&
		frame.generation === scope.generation &&
		!!live &&
		live.id === card.id &&
		live.key === card.key &&
		live.taskId === scope.taskId &&
		live.title === card.title &&
		live.requirements === card.requirements &&
		JSON.stringify(live.criteria) === JSON.stringify(card.criteria)
	);
}

// A redacted background description is not the decision. Check the complete
// proposal, task title, acceptance criteria and the exact sealed failing QC.
export function reviewed(info: NodeInfo, step: Step, card: Request) {
	const qc = step.qc;
	return (
		step.id === card.taskId &&
		step.title === card.title &&
		readable(card.title, 200) &&
		step.status === "needs_human" &&
		!step.active &&
		qc?.verdict === "fail" &&
		!!qc.runId &&
		!!qc.headSha &&
		info.runs.some(
			(r) =>
				r.runId === qc.runId &&
				r.headSha === qc.headSha &&
				r.phase === "sealed" &&
				r.seat === "qc" &&
				r.verdict === qc.verdict,
		) &&
		info.qcBudget > step.qcRounds &&
		(step.qcBudget === undefined || step.qcBudget === info.qcBudget) &&
		info.criteria.every((s) => readable(s, 500)) &&
		JSON.stringify(info.criteria) === JSON.stringify(card.criteria ?? []) &&
		readablePlan(info.rebuild)
	);
}
