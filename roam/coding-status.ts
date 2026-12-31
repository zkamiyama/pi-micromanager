import type { Ctx, PersonId, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { callerKeyOf } from "@earendil-works/pi-roam/v1";
import { OwnerAccess } from "@earendil-works/pi-roam/v1/server";
import { pullLaunches, snapshot, work } from "./bridge.ts";
import { ControlIndex, delegationKey } from "./control-server.ts";
import { controls } from "./control-targets.ts";
import { retryOffer } from "./dag-event.ts";
import type { LaunchReport } from "./launch-report.ts";
import { rebuildInProgress } from "./rebuild.ts";
import { Routes, visibleReceipts } from "./return-server.ts";
import type { WorkspaceApi } from "./workspace-api.ts";

type Query = { person: PersonId; conversation: string; requestId?: string; workflow?: string; task?: string };

export async function codingStatus(home: string, principal: PiRoamPrincipal, q: Query, ctx: Ctx<PiRoamPrincipal>) {
	const unavailable = "No verified graph available in this conversation. Do not infer that no work exists.";
	if (principal.kind !== "worker" || (!q.workflow && q.task) || (q.requestId && q.workflow)) return unavailable;
	const { person, conversation } = q;
	const owner = await ctx.get(OwnerAccess, { callerKey: callerKeyOf({ kind: "person", person }) });
	if (!owner.owner.value) return unavailable;
	const current = await snapshot(home, ctx.abortSignal);
	if (!current || current.mode !== "workspace") return unavailable;
	const routes = await ctx.get(Routes, {});
	const get = async <K extends "goal.status" | "home.cards" | "node.info">(
		op: K,
		input: WorkspaceApi[K][0],
	): Promise<WorkspaceApi[K][1]> => {
		const response = await work(
			home,
			{ instance: current.instance, op, payload: JSON.stringify(input) },
			ctx.abortSignal,
		);
		if (!response.ok) throw Error("Status unavailable");
		return JSON.parse(response.value);
	};
	const graphs: unknown[] = [];
	let more = current.truncated;
	const sameChat = async (receipt: string) => {
		const row = await routes.lookup({ receipt, person }, ctx);
		return (
			row &&
			row.origin.session === principal.session &&
			row.origin.workspace === principal.session &&
			row.origin.conversation === conversation
		);
	};
	const launches: LaunchReport[] = [];
	if (!q.workflow) {
		try {
			if (q.requestId && !(await sameChat(q.requestId))) return unavailable;
			const page = await pullLaunches(home, current.instance, q.requestId, ctx.abortSignal);
			for (const row of page.items) {
				if (!(await sameChat(row.requestId))) continue;
				if (launches.length === 4) {
					more = true;
					break;
				}
				launches.push(row);
			}
			more ||= page.partial;
		} catch {
			more = true;
		}
	}
	for (const [receipt, flows] of visibleReceipts(current)) {
		if (q.requestId && q.requestId !== receipt) continue;
		if (q.workflow && !flows.some((f) => f.id === q.workflow)) continue;
		if (!(await sameChat(receipt))) continue;
		try {
			const launch = await get("goal.status", { requestId: receipt });
			if (launch.phase !== "complete") continue;
			for (const f of flows) {
				const { project, id: workflowId } = f;
				if (q.workflow && q.workflow !== workflowId) continue;
				if (
					!launch.results.some(
						(r) => r.workflowId === workflowId && r.project === project && (r.started || r.existing),
					)
				)
					continue;
				if (graphs.length >= 6) {
					more = true;
					break;
				}
				const cards = await get("home.cards", { project, workflowId });
				if (cards.workflowId !== workflowId || cards.project !== project) continue;
				const scope = { project, workflowId, revision: cards.revision, generation: cards.generation };
				const tasks = f.steps.filter((t) => !q.task || q.task === t.id);
				if (!tasks.length) continue;
				const task = q.task ?? tasks.find((t) => t.status === "running")?.id;
				const info = task ? await get("node.info", { ...scope, taskId: task }).catch(() => undefined) : undefined;
				let delegated = false;
				if (q.workflow && cards.cards.some((c) => c.kind === "clarification" && (!q.task || c.taskId === q.task))) {
					try {
						const key = delegationKey(receipt, project, workflowId);
						delegated = await (await ctx.get(ControlIndex, {})).has({ key }, ctx);
					} catch {
						// Missing enrollment cannot confer authority or hide the read-only report.
						more = true;
					}
				}
				const actions = q.workflow
					? controls(current, f, cards, q.task, q.task ? info : undefined, delegated).map((t) => t.view)
					: [];
				const graph = {
					...(actions.length && { controls: actions.slice(0, 8) }),
					...(cards.localControl && { localControl: cards.localControl }),
					project,
					workflowId,
					title: f.title.slice(0, 140),
					scheduling: f.scheduling,
					complete: cards.complete,
					passed: cards.passed,
					total: cards.total,
					...(cards.cards.some((c) => c.kind === "exhausted") && { outcome: "exhausted" }),
					requests: cards.cards
						.filter(
							(c) =>
								(!q.task || c.taskId === q.task) &&
								c.kind !== "complete" &&
								c.kind !== "exhausted" &&
								!rebuildInProgress(f, cards, c),
						)
						.slice(0, 4)
						.map((c) => ({
							kind: c.kind,
							task: c.taskId,
							question: c.question.slice(0, 550),
							advice: c.advice.slice(0, 420),
							...(cards.localControl &&
								c.taskId === q.task &&
								c.kind === "intervention" && {
									criteria: c.criteria,
									requirements: c.requirements,
									report: c.report,
								}),
							...retryOffer(cards, c, f),
						})),
					steps: tasks.slice(0, 16).map((t) => ({
						id: t.id,
						role: t.role,
						title: t.title.slice(0, 95),
						status: t.status,
						attempts: t.attempts,
						qc: t.qc?.verdict,
					})),
					detail: info
						? {
								task,
								runs: info.runs.slice(0, 4).map((r) => ({
									seat: r.seat,
									model: r.model,
									phase: r.phase,
									verdict: r.verdict,
									summary: r.summary?.slice(0, 240),
								})),
								activity: info.activity
									.filter((a) => ["message_completed", "error", "agent_settled"].includes(a.kind))
									.slice(-4)
									.map((a) => ({ kind: a.kind, text: a.text.slice(0, 200) })),
							}
						: undefined,
				};
				if (actions.length > 8 || cards.truncated || tasks.length > 16 || cards.cards.length > 4) more = true;
				if (JSON.stringify({ launches, graphs: [...graphs, graph] }).length <= 11800) graphs.push(graph);
				else more = true;
			}
		} catch {
			more = true;
		}
	}
	if (!owner.owner.value || ctx.abortSignal?.aborted || (!graphs.length && !launches.length)) return unavailable;
	return JSON.stringify({ launches, graphs, partial: more });
}
