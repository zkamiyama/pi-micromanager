// A binding is a compare-and-set witness, not authority. Recompute it
// from the owner's current Studio instance on the server before each write.
import { createHash } from "node:crypto";
import type { ControlRequest } from "./control.ts";
import { retryOffer } from "./dag-event.ts";
import type { HomeCard, HomeCards } from "./home-api.ts";
import type { NodeInfo } from "./node-api.ts";
import { pendingRebuild, reviewed } from "./rebuild.ts";
import type { Flow, Snapshot } from "./wire.ts";

export const fingerprint = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

type Target = {
	action: ControlRequest["action"];
	binding: string;
	task?: string;
	criterion?: string;
	choice?: ControlRequest["choice"];
	proposal?: NodeInfo["rebuild"];
	run?: string;
	seat?: string;
};
export type BoundControl = { view: Target; card?: HomeCard; target?: string; amendmentId?: string };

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
		flow.steps.some(
			(s) =>
				s.active ||
				["held", "needs_human", "waiting", "stopping", "failed", "uncertain", "exhausted"].includes(s.status),
		)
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

// A shared Start is not consent to any sibling decision. The host proves
// the durable stop and queued/authorized work; cross-check the two views.
function siblingPause(flow: Flow, cards: HomeCards) {
	if (
		cards.localControl !== "siblings" ||
		flow.scheduling !== "paused" ||
		!flow.canResume ||
		flow.canPause ||
		cards.enabled !== false ||
		cards.running !== 0 ||
		flow.approvals.length ||
		flow.steps.some((s) => s.active || ["stopping", "uncertain", "held", "failed", "exhausted"].includes(s.status))
	)
		return false;
	const stopped = flow.steps.filter((s) => s.status === "needs_human");
	const pause = cards.cards.filter((c) => c.kind === "paused");
	if (
		!stopped.length ||
		pause.length !== 1 ||
		cards.cards.length !== stopped.length + 1 ||
		!flow.steps.some((s) => s.id === pause[0]?.taskId && ["queued", "ready"].includes(s.status))
	)
		return false;
	return (
		cards.cards.every(
			(c) =>
				digest.test(c.id) &&
				digest.test(c.key) &&
				!c.approval &&
				(c.kind === "paused"
					? !c.report && (c.options.length === 0 || (c.options.length === 1 && c.options[0]?.id === "resume"))
					: c.kind === "intervention" &&
						c.status !== "Rebuild decision required" &&
						(!c.options.length || !!retryOffer(cards, c, flow))),
		) && stopped.every((s) => cards.cards.filter((c) => c.kind === "intervention" && c.taskId === s.id).length === 1)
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
	const local = cards.localControl === "yolo" || cards.localControl === "siblings";
	const clear =
		flow.approvals.length === 0 &&
		!flow.steps.some((s) => ["stopping", "uncertain"].includes(s.status)) &&
		cards.cards.every(
			(c) =>
				digest.test(c.id) &&
				digest.test(c.key) &&
				!c.approval &&
				c.kind !== "permission" &&
				cards.cards.filter((other) => other.id === c.id || other.key === c.key).length === 1,
		);
	if (local && !task && flow.scheduling === "running" && cards.enabled && flow.canPause && !flow.canResume)
		items.push({ view: { action: "pause", binding: id("pause", flow.steps) } });
	if (!task && clear && siblingPause(flow, cards)) {
		items.push({ view: { action: "resume", binding: id("siblings", flow.steps, cards.cards) } });
	} else if (!task && plainPause(flow, cards)) {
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
	if (
		local &&
		clear &&
		!cards.enabled &&
		flow.scheduling === "paused" &&
		!flow.canPause &&
		cards.running === 0 &&
		!flow.steps.some((s) => s.active)
	) {
		const proposal = pendingRebuild(cards);
		for (const c of cards.cards) {
			if (task && c.taskId !== task) continue;
			const step = flow.steps.find((s) => s.id === c.taskId);
			if (proposal === c && task && info && step && flow.canResume && reviewed(info, step, proposal)) {
				for (const choice of ["approveAndResume", "decline"] as const)
					items.push({
						view: {
							action: "rebuild",
							choice,
							task,
							proposal: info.rebuild,
							binding: id("rebuild", choice, step, c, info.rebuild, info.criteria),
						},
						card: c,
					});
				continue;
			}
			const retry = retryOffer(cards, c, flow);
			for (const choice of [
				"continue",
				"reset-qc",
				"reset-all",
				"rethink",
				"resume",
				"accept_pass",
				"close_failed",
				"rework",
			] as const) {
				if (
					c.options.filter((o) => o.id === choice && o.label.trim() && !o.label.includes("[withheld]")).length !==
					1
				)
					continue;
				const eligible =
					choice === "resume"
						? c.kind === "recovery" &&
							cards.cards.length === 1 &&
							flow.canResume &&
							!flow.steps.some((s) => ["waiting", "held", "needs_human", "exhausted"].includes(s.status))
						: choice === "accept_pass" || choice === "rework" || choice === "close_failed"
							? c.kind === "intervention" && !!step && !!c.report && !!info?.actions.includes(choice)
							: !!retry;
				if (eligible)
					items.push({
						view: {
							action: "choose",
							choice,
							...(c.taskId && { task: c.taskId }),
							binding: id("choose", choice, c, step),
						},
						card: c,
					});
			}
		}
	}
	if (local && clear && task && info) {
		if (info.actions.includes("investigate"))
			items.push({ view: { action: "investigate", task, binding: id("investigate", task, info.criteria) } });
		if (info.actions.includes("cancel") && info.amendment && ["planning", "armed"].includes(info.amendment.status))
			items.push({
				view: { action: "cancel", task, binding: id("cancel", task, info.amendment) },
				amendmentId: info.amendment.id,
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
			(delegated || local) &&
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
		for (const action of ["steer", "followUp", "abort"] as const) {
			if (action === "abort" && (!local || !clear)) continue;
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
