import type { Static } from "@earendil-works/pi-roam/v1";
import type { dispatchTool, repositoryTool } from "./order.ts";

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

// Verify identifiers, not linguistic intent. A project slug must be a complete
// identifier in an owner turn, never a prefix of another slug or model output.
export function namedProject(id: string, words: string) {
	const part = (c: string | undefined) => !!c && "abcdefghijklmnopqrstuvwxyz0123456789_-".includes(c);
	const text = words.toLowerCase();
	if (!id || ![...id].every(part)) return false;
	for (let i = text.indexOf(id); i >= 0; i = text.indexOf(id, i + 1))
		if (!part(text[i - 1]) && !part(text[i + id.length])) return true;
	return false;
}

export function orderScope(words: string, prior: string[], args: Static<typeof dispatchTool.parameters>) {
	const project = args.project?.trim().toLowerCase();
	if (
		args.project !== undefined &&
		(!project ||
			!(namedProject(project, words) || (args.context.trim() && prior.some((t) => namedProject(project, t)))))
	)
		return;
	const quote = args.modeEvidence?.trim();
	if (args.mode && (!quote || !words.includes(quote))) return;
	if (args.mode === "yolo" && !namedProject("yolo", quote!)) return;
	return { ...(project ? { project } : {}), ...(args.mode ? { mode: args.mode } : {}) };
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
