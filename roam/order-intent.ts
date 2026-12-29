import type { Static } from "@earendil-works/pi-roam/v1";
import type { dispatchTool, repositoryTool } from "./order.ts";

type Decision = Static<typeof dispatchTool.parameters>;
type Order = { text: string; project?: string; mode?: "yolo" | "review"; confirmed?: true; requireFolder?: true };

// Coding decides what the person meant. This module can check where the
// words came from, not whether they were a command, an example or assent.
function decisionError(words: string, decision: Decision) {
	if (decision.target !== "task_graph" || decision.intent !== "run_now") return "not_run_now";
	const excerpt = decision.evidence.trim();
	if (!excerpt || !words.trim().includes(excerpt)) return "owner_quote";
}

function goal(request: string, context: string) {
	const text = context ? `${request}\n\nReferenced work: ${context}` : request;
	return text.length <= 3000 ? text : undefined;
}

export function dispatchGoal(words: string, decision: Decision) {
	return resolveOrder(words, [], decision)?.text;
}

// Verify identifiers, not linguistic intent. A project slug must be a complete
// identifier in an owner turn, never a prefix of another slug or model output.
function identifierPart(c: string | undefined) {
	return !!c && "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-".includes(c);
}

export function namedProject(id: string, words: string, start = 0, end = words.length) {
	// Fold only ASCII: lowercasing unrelated Unicode can shift quote offsets.
	const text = words.replace(/[A-Z]/g, (c) => c.toLowerCase());
	if (!id || ![...id].every(identifierPart)) return false;
	for (let i = text.indexOf(id, start); i >= 0 && i + id.length <= end; i = text.indexOf(id, i + 1))
		if (!identifierPart(words[i - 1]) && !identifierPart(words[i + id.length])) return true;
	return false;
}

// A quoted range may cut through an ID. Check both edges in the original
// text, including when a mode quote is nested in an offer quote.
function quotedRange(
	source: string,
	quote: string,
	test: (start: number, end: number) => boolean,
	from = 0,
	to = source.length,
) {
	if (!quote) return false;
	for (let i = source.indexOf(quote, from); i >= 0 && i + quote.length <= to; i = source.indexOf(quote, i + 1))
		if (test(i, i + quote.length)) return true;
	return false;
}

export function repositoryOrder(words: string, args: Static<typeof repositoryTool.parameters>) {
	const { source, evidence } = args,
		project = args.project.toLowerCase();
	if (args.intent !== "set_now" || words.trim() !== evidence.trim()) return;
	const i = words.indexOf(source),
		j = i + source.length;
	if (i < 0 || words.lastIndexOf(source) !== i) return;
	const before = words.slice(0, i),
		after = words.slice(j);
	if (!namedProject(project, `${before} ${after}`)) return;
	const pairs = ["「」", "『』", "【】", "“”", "''", '""', "``"];
	if (
		!pairs.some((p) => before.at(-1) === p[0] && after[0] === p[1]) &&
		!(
			(!before || " \n\t　をに".includes(before.at(-1)!)) &&
			(!after.trim() || "。、\n".includes(after[0]) || after.startsWith("を") || after.startsWith("に"))
		)
	)
		return;
	return { project, source };
}

// Resolve a visible offer against the *current* registry. Neither a model hint
// nor a single-entry project list can supply a missing address.
export function confirmedProject(offer: string, projects: readonly string[], hint?: string) {
	const matches = projects.filter((id) => namedProject(id, offer));
	if (matches.length === 1 && (!hint || hint === matches[0])) return matches[0];
}

// A reference to an earlier project, or a folder hint, must not overrule
// an explicit current destination. Only owner words, never resolved context.
export function consistentDestination(words: string, projects: readonly string[], project: string) {
	return namedProject(project, words) || !projects.some((id) => namedProject(id, words));
}

const slug = /^[a-z][a-z0-9-]{0,38}$/u;

// A mode is a structured choice. Never infer it from a word elsewhere in
// the transcript. An explicit YOLO override still needs its literal ID.
function modeMatches(source: string, args: Decision, from = 0, to = source.length) {
	if (args.mode === "default") return args.modeEvidence === undefined;
	const quote = args.modeEvidence?.trim();
	return (
		!!quote &&
		quotedRange(
			source,
			quote,
			(start, end) => args.mode === "review" || (args.mode === "yolo" && namedProject("yolo", source, start, end)),
			from,
			to,
		)
	);
}

export function checkOrder(words: string, prior: string[], args: Decision, offer?: string) {
	const refused = decisionError(words, args);
	if (refused) return { reason: refused } as const;
	const project = args.project?.trim().toLowerCase();
	if (args.project !== undefined && (!project || !slug.test(project))) return { reason: "project_id" } as const;
	const context = args.context.trim();
	const mode = args.mode === "default" ? {} : { mode: args.mode };
	if (args.basis === "accept") {
		// A quote pins the decision to the immediately preceding, independently
		// witnessed answer. Forward the whole answer, never a generated substitute.
		if (!offer?.trim()) return { reason: "missing_offer" } as const;
		if (args.evidence.trim() !== words.trim()) return { reason: "incomplete_reply" } as const;
		if (!context || !offer.includes(context)) return { reason: "offer_quote" } as const;
		const text = goal(words.trim(), offer.trimEnd());
		if (!text) return { reason: "goal_too_long" } as const;
		if (!project) return { reason: "offer_project" } as const;
		const hasProject = (start: number, end: number) => namedProject(project, offer, start, end);
		if (!quotedRange(offer, context, hasProject)) return { reason: "offer_project" } as const;
		if (!quotedRange(offer, context, (start, end) => hasProject(start, end) && modeMatches(offer, args, start, end)))
			return { reason: "offer_mode" } as const;
		return { order: { text, confirmed: true, project, ...mode } satisfies Order } as const;
	}
	// Never guess a basis for a missing or old client decision. A failed
	// acceptance cannot borrow the current folder as a new direct order.
	if (args.basis !== "direct") return { reason: "order_basis" } as const;
	const text = goal(words.trim(), context);
	if (!text) return { reason: "goal_too_long" } as const;
	if (!modeMatches(words, args)) return { reason: "owner_mode" } as const;
	const order: Order = { text, ...mode };
	if (project) {
		order.project = project;
		if (!namedProject(project, words) && !(context && prior.some((t) => namedProject(project, t))))
			order.requireFolder = true;
	}
	return { order } as const;
}

export function resolveOrder(words: string, prior: string[], args: Decision, offer?: string): Order | undefined {
	return checkOrder(words, prior, args, offer).order;
}
