// One explicit owner action, two independently acknowledged Studio commands.
// No polling, notification, reload or legacy approval can schedule work here.
import { checkValue, int, obj, type Static, str } from "@earendil-works/pi-roam/v1";
import { send, snapshot, work } from "./bridge.ts";
import type { NodeInfo } from "./node-api.ts";
import type { Outcome, Snapshot } from "./wire.ts";
import type { Work, WorkReply } from "./workspace-api.ts";

const id = str({ min: 1, max: 64, pattern: "^[a-z][a-z0-9-]*$" });
const version = int({ min: 0, max: Number.MAX_SAFE_INTEGER });
const Scope = obj({ project: id, workflowId: id, taskId: id, revision: version, generation: version });
const refused = { ok: false, error: "The Supervisor review is unavailable. Check the current graph." } as const;

function paused(state: Snapshot | null, instance: string, scope: Static<typeof Scope>) {
	if (!state || state.instance !== instance || state.mode !== "workspace" || state.truncated) return;
	const matches = state.flows.filter((f) => f.project === scope.project && f.id === scope.workflowId);
	const flow = matches[0];
	if (
		matches.length !== 1 ||
		flow.revision !== scope.revision ||
		flow.generation !== scope.generation ||
		flow.scheduling !== "paused" ||
		!flow.canResume ||
		flow.complete ||
		flow.approvals.length ||
		flow.steps.some((s) => s.active)
	)
		return;
	const steps = flow.steps.filter((s) => s.id === scope.taskId);
	if (steps.length === 1 && steps[0].qc?.verdict === "fail" && steps[0].qc.runId && steps[0].qc.headSha)
		return steps[0];
}

function confirmed(resume: Outcome): WorkReply {
	return { ok: true, value: JSON.stringify({ approved: true, resume }) };
}

export async function approveAndResume(
	home: string,
	command: Work,
	signal?: AbortSignal,
	studio = { snapshot, work, send },
): Promise<WorkReply> {
	const { instance } = command;
	if (command.op !== "node.approveAndResume" || signal?.aborted) return refused;
	try {
		const scope = JSON.parse(command.payload) as Static<typeof Scope>;
		if (checkValue(Scope, scope) || !Number.isSafeInteger(scope.revision + 1)) return refused;
		const before = paused(await studio.snapshot(home, signal), instance, scope);
		if (before?.status !== "needs_human" || signal?.aborted) return refused;
		const decision = await studio.work(
			home,
			{ instance, op: "node.rebuild", payload: JSON.stringify({ ...scope, approve: true }) },
			signal,
		);
		if (!decision.ok) return decision;
		const receipt = JSON.parse(decision.value);
		if (receipt?.approved !== true || Object.keys(receipt).length !== 1) return refused;

		// Do not rebase a start on a new generation: even a second operator
		// pause increments it. Studio also fences the entire Start preflight.
		const next = { ...scope, revision: scope.revision + 1 };
		try {
			if (signal?.aborted) return confirmed("stale");
			const after = paused(await studio.snapshot(home, signal), instance, next);
			if (
				after?.status !== "held" ||
				after.qc?.runId !== before.qc?.runId ||
				after.qc?.headSha !== before.qc?.headSha ||
				after.attempts !== before.attempts ||
				after.qcRounds !== before.qcRounds
			)
				return confirmed("stale");
			const check = await studio.work(home, { instance, op: "node.info", payload: JSON.stringify(next) }, signal);
			if (!check.ok) return confirmed("stale");
			const info = JSON.parse(check.value) as NodeInfo;
			if (
				info.rebuild ||
				info.amendment?.id !== "supervisor-rebuild" ||
				info.amendment.status !== "activated" ||
				signal?.aborted
			)
				return confirmed("stale");
			const { project, workflowId, revision, generation } = next;
			return confirmed(
				await studio.send(home, { instance, project, workflowId, revision, generation, action: "resume" }, signal),
			);
		} catch {
			return confirmed("unknown");
		}
	} catch {
		return refused;
	}
}
