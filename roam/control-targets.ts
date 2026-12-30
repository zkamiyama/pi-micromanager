// A binding is a compare-and-set witness, not authority. Recompute it
// from the owner's current Studio instance on the server before each write.
import { createHash } from "node:crypto";
import type { ControlRequest } from "./control.ts";
import type { HomeCard, HomeCards } from "./home-api.ts";
import type { NodeInfo } from "./node-api.ts";
import type { Flow, Snapshot } from "./wire.ts";

export const fingerprint = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

type Target = {
	action: ControlRequest["action"];
	binding: string;
	task?: string;
	criterion?: string;
	run?: string;
	seat?: string;
};
export type BoundControl = { view: Target; card?: HomeCard; target?: string };

const digest = /^[0-9a-f]{64}$/;

// Resume sends the Task Graph scheduler command, not a Home decision.
// Home can omit every button for a private title. Its posts still veto a
// conflicting decision; neither their text nor their buttons grant access.
function plainPause(flow: Flow, cards: HomeCards) {
	if (
		flow.scheduling !== "paused" ||
		flow.canResume !== true ||
		flow.canPause ||
		cards.enabled !== false ||
		cards.running !== 0 ||
		flow.approvals.length ||
		cards.cards.length > 1
	)
		return false;
	if (
		flow.steps.some((s) => s.active || ["held", "needs_human", "waiting", "stopping", "exhausted"].includes(s.status))
	)
		return false;
	const [post] = cards.cards;
	if (!post) return true;
	return (
		post.kind === "paused" &&
		digest.test(post.id) &&
		!post.approval &&
		post.report === undefined &&
		(post.taskId === undefined || flow.steps.some((s) => s.id === post.taskId)) &&
		(post.options.length === 0 || (post.options.length === 1 && post.options[0]?.id === "resume"))
	);
}

export function controls(
	state: Snapshot,
	flow: Flow,
	cards: HomeCards,
	task?: string,
	info?: NodeInfo,
	delegated = false,
) {
	const items: BoundControl[] = [];
	if (
		state.mode !== "workspace" ||
		state.truncated ||
		!state.instance ||
		flow.archive ||
		flow.complete ||
		flow.generation === null ||
		cards.truncated !== false ||
		cards.complete !== false ||
		cards.workflowId !== flow.id ||
		cards.project !== flow.project ||
		cards.revision !== flow.revision ||
		cards.generation !== flow.generation
	)
		return items;
	const id = (...values: unknown[]) =>
		fingerprint(state.instance, flow.project, flow.id, cards.revision, cards.generation, ...values);
	if (!task && plainPause(flow, cards)) {
		items.push({
			view: {
				action: "resume",
				binding: id(
					"resume",
					cards.cards.map((c) => c.id),
				),
			},
		});
	}
	for (const c of cards.cards) {
		if (
			c.kind !== "clarification" ||
			!c.taskId ||
			(task && task !== c.taskId) ||
			!digest.test(c.id) ||
			!digest.test(c.key) ||
			c.approval ||
			!c.question.trim() ||
			c.question.includes("[withheld]") ||
			c.options.length !== 1 ||
			c.options[0]?.id !== "clarify" ||
			!flow.steps.some((s) => s.id === c.taskId && s.status === "waiting") ||
			cards.cards.filter((other) => other.taskId === c.taskId && other.kind === c.kind).length !== 1
		)
			continue;
		// Only the host's structured missing-fact category, never an access
		// or conflict request. The criterion belongs to this exact post.
		const fact = c.criteria?.length === 1 ? c.criteria[0] : undefined;
		const technical =
			delegated &&
			cards.enabled &&
			flow.scheduling === "running" &&
			c.status?.split(" · ")[0] === "missing" &&
			!c.report?.includes("[withheld]") &&
			fact?.trim() &&
			fact.length < 350 &&
			!fact.includes("[withheld]");
		items.push({
			view: {
				action: "answer",
				task: c.taskId,
				binding: id("answer", c.taskId, c.id, c.key, c.question, c.status, c.criteria),
				...(technical && { criterion: fact }),
			},
			card: c,
		});
	}
	if (
		!task ||
		!info ||
		!cards.enabled ||
		flow.scheduling !== "running" ||
		!flow.steps.some((s) => s.id === task && (s.status === "running" || s.status === "awaiting_qc"))
	)
		return items;
	for (const run of info.runs) {
		if (run.phase !== "running" || !run.target || !digest.test(run.target)) continue;
		for (const action of ["steer", "followUp"] as const) {
			if (info.actions.includes(action))
				items.push({
					view: {
						action,
						task,
						run: run.runId,
						seat: run.seat,
						binding: id(action, task, run.runId, run.seat, run.target),
					},
					target: run.target,
				});
		}
	}
	return items;
}
