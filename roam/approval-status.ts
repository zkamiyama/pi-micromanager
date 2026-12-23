import type { Row } from "./activity.ts";
import type { Approval, Step } from "./wire.ts";

export type StepApproval = Pick<Approval, "taskId"> & Partial<Approval>;

export function integrationTarget(approval: StepApproval): string[] | undefined {
	if (approval.action !== "git.integrate" || !approval.target) return;
	try {
		const parts = JSON.parse(approval.target);
		if (Array.isArray(parts) && parts.length === 4 && parts.every((x) => typeof x === "string" && x)) return parts;
	} catch {
		// The raw subject stays readable, and a decision requires Studio.
	}
}

// The request belongs to the reviewed source. Only its named destination
// waits for this approval, even when other steps share the same dependency.
export function integrationWaits(
	steps: readonly Step[],
	approvals: readonly StepApproval[],
	activity: readonly Pick<Row, "taskId" | "live">[] = [],
) {
	const waits = new Map<string, string[]>();
	if (!approvals.length) return waits;
	const byId = new Map(steps.map((step) => [step.id, step]));
	const direct = new Set(approvals.map((a) => a.taskId));
	for (const approval of approvals) {
		const id = integrationTarget(approval)?.[0];
		if (!id || direct.has(id)) continue;
		const source = byId.get(approval.taskId);
		const target = byId.get(id);
		if (
			!source ||
			!["passed", "integrated"].includes(source.status) ||
			(source.qc &&
				(source.qc.verdict !== "pass" ||
					source.qc.runId !== approval.runId ||
					source.qc.headSha !== approval.headSha)) ||
			!target ||
			!target.dependsOn.includes(source.id) ||
			!["ready", "blocked"].includes(target.status) ||
			target.attempts ||
			target.active ||
			activity.some((row) => row.taskId === id && row.live)
		)
			continue;
		const sources = waits.get(id) ?? [];
		if (!sources.includes(source.id)) sources.push(source.id);
		waits.set(id, sources);
	}
	return waits;
}
