// Worker only. Use the live card, run and scheduling APIs, not a second queue.
import {
	allow,
	bool,
	type Ctx,
	callerKeyOf,
	constant,
	deny,
	type FacetHost,
	method,
	obj,
	type PiRoamPrincipal,
	str,
} from "@earendil-works/pi-roam/v1";
import { OwnerAccess, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { send, snapshot, work } from "./bridge.ts";
import { CodingControl, type ControlRequest } from "./control.ts";
import { controls, fingerprint } from "./control-targets.ts";
import { mmPlugin } from "./plugin.ts";
import { approveAndResume } from "./rebuild-server.ts";
import { Routes, visibleReceipts } from "./return-server.ts";
import type { WorkspaceApi } from "./workspace-api.ts";

type Caller = Ctx<PiRoamPrincipal>;
const Digest = str({ min: 64, max: 64 });
const Key = obj({ key: Digest });
const Answer = obj({ key: Digest, chain: Digest, post: Digest, question: Digest });
// Distinct domains for new YOLO launches and attempted owner operations.
// Never store a message, question, model output or credential in this index.
const Entries = mmPlugin.table("control-index", { version: 1, columns: { key: str() }, key: ["key"] });
export const ControlIndex = mmPlugin.local("control-index-store", {
	version: 2,
	params: {},
	members: {
		has: method(Key, bool()),
		claim: method(Key, bool()),
		beginAnswer: method(Answer, bool()),
		confirmAnswer: method(Answer, bool()),
	},
});
export const delegationKey = (receipt: string, project: string, workflow: string) =>
	fingerprint("coding-yolo-v1", receipt, project, workflow);

function commandId(key: string) {
	return [key.slice(0, 8), key.slice(8, 12), `4${key.slice(13, 16)}`, `8${key.slice(17, 20)}`, key.slice(20, 32)].join(
		"-",
	);
}

const denied = "No verified current control for this request. Do not resubmit.";
const unknown = "Delivery unconfirmed. Check status; do not repeat the action.";

async function apply(home: string, principal: PiRoamPrincipal, q: ControlRequest, ctx: Caller) {
	if (principal.kind !== "worker") return denied;
	const { person, conversation, workflow: workflowId, task, action, basis } = q;
	const schedule = action === "resume" || action === "pause";
	const decision = action === "choose" || action === "rebuild";
	const message = action === "answer" || action === "steer" || action === "followUp" || action === "investigate";
	if (
		(schedule ? !!task : action !== "choose" && !task) ||
		(message ? !q.text?.trim() : q.text !== undefined) ||
		decision !== (q.choice !== undefined)
	)
		return denied;
	if (basis === "technical" && action !== "answer") return denied;
	const owner = await ctx.get(OwnerAccess, { callerKey: callerKeyOf({ kind: "person", person }) });
	if (!owner.owner.value) return denied;
	const state = await snapshot(home, ctx.abortSignal);
	if (!state || state.mode !== "workspace" || state.truncated) return denied;
	const matched = [...visibleReceipts(state)].flatMap(([receipt, flows]) =>
		flows.filter((f) => f.id === workflowId).map((flow) => ({ receipt, flow })),
	);
	if (matched.length !== 1) return denied;
	const { receipt, flow } = matched[0]!;
	const project = flow.project;
	const routes = await ctx.get(Routes, {});
	const route = await routes.lookup({ receipt, person }, ctx);
	if (
		!route ||
		route.origin.session !== principal.session ||
		route.origin.workspace !== principal.session ||
		route.origin.conversation !== conversation
	)
		return denied;
	const index = await ctx.get(ControlIndex, {});
	const key = fingerprint(
		"control-v1",
		person,
		principal.session,
		conversation,
		q.entry,
		workflowId,
		task ?? "schedule",
	);
	const get = async <K extends "goal.status" | "home.cards" | "node.info">(
		op: K,
		input: WorkspaceApi[K][0],
	): Promise<WorkspaceApi[K][1]> => {
		const res = await work(home, { instance: state.instance, op, payload: JSON.stringify(input) }, ctx.abortSignal);
		if (!res.ok) throw Error("Read failed");
		return JSON.parse(res.value);
	};
	const launch = await get("goal.status", { requestId: receipt });
	if (
		launch.phase !== "complete" ||
		!launch.results.some((r) => r.workflowId === workflowId && r.project === project && (r.started || r.existing))
	)
		return denied;
	const cards = await get("home.cards", { project, workflowId });
	const scope = { project, workflowId, revision: cards.revision, generation: cards.generation };
	const delegated =
		basis === "technical" && (await index.has({ key: delegationKey(receipt, project, workflowId) }, ctx));
	const node =
		task && !schedule && action !== "answer" ? await get("node.info", { ...scope, taskId: task }) : undefined;
	const matches = controls(state, flow, cards, task, node, delegated).filter(
		({ view }) =>
			view.action === action && view.choice === q.choice && view.task === task && view.binding === q.binding,
	);
	if (matches.length !== 1) return denied;
	const { view, card, target, amendmentId } = matches[0]!;
	if (basis === "technical" && (!view.criterion || view.criterion !== q.text)) return denied;
	const text = basis === "technical" ? `Current criterion (not a new permission): ${view.criterion}` : q.text?.trim();
	if (text && (text.length > 700 || text.includes("[withheld]"))) return denied;
	// Owner answers are private. Keep the separate live-instruction policy.
	if (text && Array.from(text).some((c) => c.charCodeAt(0) < 32 && c !== "\t" && c !== "\n")) return denied;
	if (
		text &&
		action !== "answer" &&
		/password|passwd|bearer|credential|api[_ -]?key|private[ _-]?key|authorization|\.env\b|auth\.json|github_pat_|gh[pousr]_|(?<![a-z])sk-[\w-]{8}|[\w+/=-]{32,}|[\w.+-]+@[\w.-]+\.|token|secret/i.test(
			text,
		)
	)
		return denied;
	if (!owner.owner.value || ctx.abortSignal?.aborted) return denied;
	// Only a confirmed local answer can make room for a different question.
	// Keep the original entry/step claim for all other operations and old clients.
	const step = flow.steps.find((s) => s.id === task);
	const answer =
		action === "answer" &&
		card &&
		step &&
		cards.localControl === "yolo" &&
		cards.enabled &&
		flow.scheduling === "running" &&
		!flow.approvals.length &&
		!flow.steps.some((s) => s.status === "uncertain" || s.status === "stopping") &&
		!cards.cards.some((c) => c.approval || c.kind === "permission")
			? {
					key,
					chain: fingerprint(
						"answer-chain-v1",
						key,
						receipt,
						project,
						state.instance,
						flow.generation,
						step.attempts,
						step.qcRounds,
					),
					post: fingerprint("answer-post-v1", key, card.id),
					question: fingerprint("answer-input-v1", key, card.key),
				}
			: undefined;
	const claimed = answer ? await index.beginAnswer(answer, ctx) : await index.claim({ key }, ctx);
	if (!claimed) return "Already attempted in this turn. Check status; do not repeat.";
	if (!owner.owner.value || ctx.abortSignal?.aborted) return denied;
	try {
		if (schedule) {
			const result = await send(home, { ...scope, instance: state.instance, action }, ctx.abortSignal);
			if (!owner.owner.value || ctx.abortSignal?.aborted) return unknown;
			return result === "ok"
				? action === "pause"
					? "Pause acknowledged. Check scheduling."
					: "Resume acknowledged. Check scheduling."
				: result === "unknown"
					? unknown
					: denied;
		}
		if (action === "rebuild" && q.choice === "approveAndResume") {
			const receipt = await approveAndResume(
				home,
				{
					instance: state.instance,
					op: "node.approveAndResume",
					payload: JSON.stringify({ ...scope, taskId: task }),
				},
				ctx.abortSignal,
			);
			if (!receipt.ok || !owner.owner.value || ctx.abortSignal?.aborted) return unknown;
			const result = JSON.parse(receipt.value);
			if (result?.approved !== true) return unknown;
			return result.resume === "ok"
				? "Rebuild and Start acknowledged. Check scheduling."
				: "Rebuild recorded. Start unconfirmed. Check status; do not resubmit.";
		}
		const requestId = commandId(key);
		const homeReply = action === "answer" || action === "choose";
		const body =
			action === "rebuild"
				? { ...scope, taskId: task, approve: false }
				: homeReply
					? { ...scope, id: card!.id, choice: action === "answer" ? "clarify" : q.choice, answer: text }
					: { ...scope, taskId: task, action, requestId, target, text, amendmentId };
		const res = await work(
			home,
			{
				instance: state.instance,
				op: action === "rebuild" ? "node.rebuild" : homeReply ? "home.reply" : "node.act",
				payload: JSON.stringify(body),
			},
			ctx.abortSignal,
		);
		if (!res.ok || !owner.owner.value || ctx.abortSignal?.aborted) return unknown;
		const reply = JSON.parse(res.value);
		if (action === "rebuild")
			return reply?.approved === false ? "Supervisor decision recorded. Check scheduling separately." : unknown;
		if (!homeReply && reply?.requestId !== requestId) return unknown;
		if (action === "choose" && reply?.status === "accepted")
			return "Decision acknowledged. Recheck the current graph; a retry permit is not Start.";
		if (reply?.status === "accepted" && answer && !(await index.confirmAnswer(answer, ctx))) return unknown;
		if (reply?.status === "accepted")
			return action === "answer"
				? "Home recorded this answer. Check step status."
				: "Instruction acknowledged. Check the run.";
		if (reply?.status === "withheld") {
			if (action === "answer" && (reply.reason === "length" || reply.reason === "format"))
				return `Home withheld the answer: ${reply.reason}. Do not repeat.`;
			if (action === "answer" && reply.reason === "sensitive")
				return "Home withheld the answer: sensitive content or a long identifier. Do not repeat.";
			return "Withheld. Check length or sensitive content; do not repeat.";
		}
		if (reply?.status === "failed" && action !== "answer")
			return "Instruction delivery failed. Check the run; do not repeat.";
		return reply?.status === "stale" ? denied : unknown;
	} catch {
		return unknown;
	}
}

export function serveControls(host: FacetHost<PiRoamPrincipal>) {
	host.serve(ControlIndex, (_params, self) => {
		const table = self.table(Entries);
		return {
			has: (row, ctx) => self.tx(async (tx) => !!(await tx.get(table, row)), ctx),
			beginAnswer: ({ key, chain, post, question }, ctx) =>
				self.tx(async (tx) => {
					const claimed = !!(await tx.get(table, { key }));
					const ready = !!(await tx.get(table, { key: chain }));
					// Legacy, busy and uncertain entries have no confirmed handoff.
					if (
						claimed !== ready ||
						(await tx.get(table, { key: post })) ||
						(await tx.get(table, { key: question }))
					)
						return false;
					if (ready) tx.delete(table, { key: chain });
					else tx.put(table, { key });
					tx.put(table, { key: post });
					tx.put(table, { key: question });
					tx.put(table, { key: fingerprint("answer-flight-v1", chain, post, question) });
					return true;
				}, ctx),
			confirmAnswer: ({ chain, post, question }, ctx) =>
				self.tx(async (tx) => {
					const flight = { key: fingerprint("answer-flight-v1", chain, post, question) };
					if (!(await tx.get(table, flight))) return false;
					tx.delete(table, flight);
					tx.put(table, { key: chain });
					return true;
				}, ctx),
			claim: (row, ctx) =>
				self.tx(async (tx) => {
					if (await tx.get(table, row)) return false;
					tx.put(table, row);
					return true;
				}, ctx),
		};
	});
	host.serve(
		CodingControl,
		(_params, principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return { apply: (q, ctx) => apply(runtime.value.home, principal, q, ctx).catch(() => unknown) };
		},
		{ admit: (_p, p) => constant(p.kind === "worker" ? allow({}) : deny("Session worker required")), untraced: true },
	);
}
