import {
	arr,
	type Context,
	contribute,
	type FacetHost,
	int,
	json,
	type PiRoamPrincipal,
	str,
} from "@earendil-works/pi-roam/v1";
import {
	conversationKey,
	drawnInput,
	inputAuthor,
	inputChat,
	inputMentions,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
import {
	type AfterToolsDecision,
	type ConversationId,
	defineTask,
	GenerationTask,
	type Harness,
	hook,
	hookTask,
	InboxDoc,
	type InboxItem,
	LiveDoc,
	ToolTask,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { CodingControl, controlTool } from "./control.ts";
import { DagEntry } from "./dag-event.ts";
import { permitTool, terminate } from "./notify-policy.ts";
import { CodingOrder, dispatchInstructions, dispatchTool, lessonTool, repositoryTool, statusTool } from "./order.ts";
import { checkOrder, repositoryOrder } from "./order-intent.ts";
import {
	type AnswerRun,
	deliveredAnswer,
	MAX_ANSWER_INPUTS,
	orderTurn,
	placedControlEntry,
	visibleAnswer,
} from "./order-turn.ts";
import { mmPlugin } from "./plugin.ts";

// One slot in the session worker's store, not in the browser or workspace.
// The pre-commit hook can only contribute lookup keys, never an approval.
const LatestAnswer = mmPlugin.table("latest-answer", {
	version: 1,
	columns: {
		slot: str(),
		conversation: int<AnswerRun["conversation"]>(),
		task: int<AnswerRun["task"]>(),
		inputs: json(arr(int<AnswerRun["inputs"][number]>(), { max: MAX_ANSWER_INPUTS }), { version: 1 }),
	},
	key: ["slot"],
});

const stopNotice = defineTask<null, { phase: "done" }, AfterToolsDecision>({
	name: mmPlugin.id("stop-notice"),
	version: 1,
	initial: () => ({ phase: "done" }),
	phases: {
		done: (_t, r, c) =>
			r.commit(() => ({ status: "terminal", outcome: { status: "completed", result: { terminate: true } } }), c),
	},
	abort: (_t, r, c) => r.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), c),
});
function stopped(reason: string) {
	return {
		isError: true,
		output: [
			{
				type: "text" as const,
				text: `This call stopped before Home: ${reason}. Report the failed check; never require a formula or retry this turn.`,
			},
		],
	};
}

function isEvent(entry: Parameters<typeof inputAuthor>[0]) {
	const a = inputAuthor(entry);
	return entry?.kind === DagEntry.kind && a?.kind === "plugin" && a.plugin === mmPlugin.name;
}
// A retained follow-up from our notifier is data for a later run. It
// neither supersedes the current human nor contributes any intent here.
// This exception is local to existing-graph controls, never dispatch.
function blocksControl(item: InboxItem) {
	if (item.mode === "write") return item.entry.head !== undefined;
	return (
		item.mode !== "followUp" ||
		item.onAbort !== "keep" ||
		!item.entry ||
		Object.hasOwn(item.entry, "head") ||
		!isEvent(item.entry)
	);
}

// Resolve the actual placed input IDs, not recent tool output or a message
// recovered from the transcript tail. Recheck the whole run after the reads.
async function liveOwner(durable: Harness, conversation: ConversationId, ctx: Context, write = false) {
	const run = (await durable.snapshot(LiveDoc, conversation, ctx))?.run;
	if (!run) return { reason: "no_live_run" } as const;
	const target = await durable.conversation(conversation, ctx);
	if (!target) return { reason: "conversation" } as const;
	const inputs = [...run.inputs];
	const source = await placedControlEntry(
		{ inputs, conversation, first: run.first },
		async (id) => (await durable.submission(id, ctx))?.status(ctx),
		async (id) => (await target.entries({ minEntryId: id, maxEntryId: id }, 1, undefined, ctx)).items[0],
	);
	if (source.reason) return { reason: source.reason } as const;
	const { entry } = source;
	if (write) {
		if ((inputs.length === 1 && entry.byTaskId !== undefined) || inputChat(entry) || inputMentions(entry).length)
			return { reason: "input_context" } as const;
		const inbox = await durable.snapshot(InboxDoc, conversation, ctx);
		if (inbox?.items.some(blocksControl)) return { reason: "pending_input" } as const;
	}
	const current = (await durable.snapshot(LiveDoc, conversation, ctx))?.run;
	if (
		current?.taskId !== run.taskId ||
		current.first !== run.first ||
		current.inputs.length !== inputs.length ||
		inputs.some((id, i) => current.inputs[i] !== id)
	)
		return { reason: "run_changed" } as const;
	if (!write) {
		const author = inputAuthor(entry),
			message = entry.model?.find((m) => m.role === "user");
		if (author?.kind !== "person" || !message || typeof message.content === "string")
			return { reason: "input_author" } as const;
		const words = saidParts(message.content, entry)
			.map((p) => (p.type === "text" ? p.text : ""))
			.join(" ");
		return { words, person: author.person, entry: String(entry.id) };
	}
	const now = Date.now(),
		owner = orderTurn([entry], conversation, now);
	if (!owner) return { reason: "input_author" } as const;
	if (!Number.isSafeInteger(owner.timestamp) || owner.timestamp > now || now - owner.timestamp > 60 * 60_000)
		return { reason: "input_age" } as const;
	return { words: owner.words, person: owner.person, entry: owner.entry };
}

export function codingTools(host: FacetHost<PiRoamPrincipal>) {
	contribute(host, "micromanager.studio.orders", (self) => {
		const runtime = self.registry(WorkerRuntime),
			harness = self.registry(SessionHarness),
			settings = self.registry(SessionSettings);
		const latest = self.table(LatestAnswer);
		let writeFailed = false;
		self.contribute(HarnessPlugins, [
			{
				name: "micromanager.studio.orders",
				tasks: [stopNotice],
				hooks: [
					hook(ToolTask, {
						beforeTool: async (call, api, ctx) => {
							const { items } = await api.entries({}, 64, undefined, ctx);
							const i = items.findIndex((e) => inputAuthor(e) || e.model?.some((m) => m.role === "user"));
							if (i < 0 || !isEvent(items[i])) return;
							if (
								!permitTool(
									call.name === lessonTool.name,
									items.slice(0, i).some((e) => e.model?.some((m) => m.role === "toolResult")),
								)
							)
								return { block: "Report the DAG event in text only. No commands or further tool calls." };
							return;
						},
					}),
					hook(GenerationTask, {
						onYield: async (answer, api, ctx) => {
							const session = settings.value;
							if (!session?.known || session.ended || session.main !== conversationKey(api.conversationId))
								return;
							try {
								const run = (await api.snapshot(LiveDoc, api.conversationId, ctx))?.run;
								const inputs =
									answer.stopReason === "stop" &&
									visibleAnswer(answer.content) &&
									run?.taskId === api.taskId &&
									run.inputs.length <= MAX_ANSWER_INPUTS
										? [...run.inputs]
										: [];
								await self.tx((tx) => {
									tx.put(latest, { slot: "main", conversation: api.conversationId, task: api.taskId, inputs });
								}, ctx);
								writeFailed = false;
							} catch {
								// Storage trouble cannot turn an older answer into this one or break ordinary chat.
								ctx.abortSignal?.throwIfAborted();
								writeFailed = true;
							}
						},
						afterTools: async (_a, _r, api, ctx) => {
							const { items } = await api.entries({}, 64, undefined, ctx);
							const i = items.findIndex((e) => inputAuthor(e) || e.model?.some((m) => m.role === "user"));
							if (
								i >= 0 &&
								isEvent(items[i]) &&
								terminate(items.slice(0, i).filter((e) => e.model?.some((m) => m.role === "assistant")).length)
							)
								return { tasks: [hookTask(stopNotice, null)] };
							return;
						},
					}),
				],
				sections: [
					{
						key: "micromanager",
						render: () => dispatchInstructions,
					},
				],
				tools: [
					defineTool({
						...lessonTool,
						direct: true,
						scope: "main",
						async execute(args, api, ctx) {
							const fail = {
								isError: true,
								output: [{ type: "text" as const, text: "No lesson saved. Do not retry." }],
							};
							const conversation = conversationKey(api.conversationId),
								session = settings.value,
								open = harness.value;
							if (!session?.known || session.ended || session.main !== conversation || !open || open.closing)
								return fail;
							const target = await open.durable.conversation(api.conversationId, ctx);
							if (!target) return fail;
							const entry = (await target.entries({}, 48, undefined, ctx)).items.find(
								(e) => inputAuthor(e) || e.model?.some((m) => m.role === "user"),
							);
							if (!entry || !isEvent(entry) || entry.conversationId !== api.conversationId) return fail;
							const data = drawnInput(entry)?.data as
								| { kind: string; receipt: string; project: string; workflowId: string; event: string }
								| undefined;
							if (data?.kind !== "complete") return fail;
							const { receipt, project, workflowId, event } = data;
							const ok = await runtime.value.host.root(
								async (c) =>
									(await c.get(CodingOrder, {})).lesson(
										{ conversation, receipt, project, workflowId, event, ...args },
										c,
									),
								ctx,
							);
							return ok
								? { output: [{ type: "text" as const, text: "Lesson saved. Report the result." }] }
								: fail;
						},
					}),
					defineTool({
						...repositoryTool,
						direct: true,
						scope: "main",
						async execute(args, api, ctx) {
							const fail = {
								isError: true,
								output: [
									{
										type: "text" as const,
										text: "Unable to verify this repository request. No changes made.",
									},
								],
							};
							const session = settings.value,
								open = harness.value,
								conversation = conversationKey(api.conversationId);
							if (!session?.known || session.ended || session.main !== conversation || !open || open.closing)
								return fail;
							const target = await open.durable.conversation(api.conversationId, ctx);
							if (!target) return fail;
							const entries = await target.entries({}, 32, undefined, ctx);
							const entry = entries.items.find((e) => inputAuthor(e) || e.model?.some((m) => m.role === "user"));
							const author = inputAuthor(entry),
								message = entry?.model?.find((m) => m.role === "user");
							if (
								!entry ||
								entry.conversationId !== api.conversationId ||
								author?.kind !== "person" ||
								!message ||
								typeof message.content === "string"
							)
								return fail;
							const words = saidParts(message.content, entry)
								.map((p) => (p.type === "text" ? p.text : ""))
								.join(" ");
							const order = repositoryOrder(words, args);
							if (!order) return fail;
							const text = await runtime.value.host.root(
								async (c) =>
									(await c.get(CodingOrder, {})).setRepository({ person: author.person, ...order }, c),
								ctx,
							);
							return { output: [{ type: "text" as const, text }] };
						},
					}),
					defineTool({
						...controlTool,
						direct: true,
						scope: "main",
						async execute(args, api, ctx) {
							const fail = (message: string) => ({
								isError: true,
								output: [{ type: "text" as const, text: message }],
							});
							const session = settings.value,
								open = harness.value,
								conversation = conversationKey(api.conversationId);
							if (!session?.known || session.ended || session.main !== conversation || !open || open.closing)
								return fail("No current session binding. Do not repeat.");
							const owner = await liveOwner(open.durable, api.conversationId, ctx, true);
							const { evidence, ...action } = args;
							if (owner.reason !== undefined) {
								if (owner.reason === "pending_input")
									return fail(
										"Pending input before Home. Wait for the next owner instruction. Do not repeat.",
									);
								return fail(`Control stopped before Home: ${owner.reason}. Do not repeat.`);
							}
							if (
								owner.words !== evidence.trim() ||
								((action.action === "steer" || action.action === "followUp") &&
									(!action.text?.trim() || !owner.words.includes(action.text)))
							)
								return fail("No matching active owner instruction. Do not repeat.");
							if (open !== harness.value || open.closing || settings.value !== session)
								return fail("Session changed. Do not repeat.");
							try {
								const text = await runtime.value.host.root(
									async (c) =>
										(await c.get(CodingControl, {})).apply(
											{
												...action,
												person: owner.person,
												conversation,
												entry: owner.entry,
											},
											c,
										),
									ctx,
								);
								return { output: [{ type: "text" as const, text }] };
							} catch {
								return fail("Delivery unconfirmed. Check status; never retry automatically.");
							}
						},
					}),
					defineTool({
						...statusTool,
						direct: true,
						scope: "main",
						async execute(args, api, ctx) {
							const fail = (reason: string) => ({
								isError: true,
								output: [
									{ type: "text" as const, text: `Status stopped before Home: ${reason}. No changes made.` },
								],
							});
							const session = settings.value,
								open = harness.value,
								conversation = conversationKey(api.conversationId);
							if (!session?.known || session.ended || session.main !== conversation || !open || open.closing)
								return fail("session_binding");
							if ((args.task && !args.workflow) || (args.requestId && args.workflow)) return fail("target");
							const author = await liveOwner(open.durable, api.conversationId, ctx);
							if (author.reason !== undefined) return fail(author.reason);
							if (!args.evidence.trim() || !author.words.includes(args.evidence.trim())) return fail("evidence");
							if (open !== harness.value || open.closing || settings.value !== session)
								return fail("session_changed");
							const text = await runtime.value.host.root(
								async (c) =>
									(await c.get(CodingOrder, {})).status(
										{
											person: author.person,
											conversation,
											...(args.requestId ? { requestId: args.requestId } : {}),
											...(args.workflow ? { workflow: args.workflow } : {}),
											...(args.task ? { task: args.task } : {}),
										},
										c,
									),
								ctx,
							);
							return { output: [{ type: "text" as const, text }] };
						},
					}),
					defineTool({
						...dispatchTool,
						direct: true,
						scope: "main",
						async execute(args, api, ctx) {
							const session = settings.value,
								open = harness.value,
								conversation = conversationKey(api.conversationId);
							if (!session?.known || session.ended || session.main !== conversation || !open || open.closing)
								return stopped("session_binding");
							const target = await open.durable.conversation(api.conversationId, ctx);
							if (!target) return stopped("conversation");
							const entries = await target.entries({}, 32, undefined, ctx);
							let delivery: Awaited<ReturnType<typeof deliveredAnswer>>;
							if (args.basis === "accept") {
								if (writeFailed) return stopped("offer_store");
								try {
									const observed = await self.tx((tx) => tx.get(latest, { slot: "main" }), ctx);
									if (!observed || observed.conversation !== api.conversationId)
										return stopped("offer_witness_missing");
									if (!entries.items.some((e) => e.byTaskId === observed.task))
										return stopped("offer_interrupted");
									delivery = await deliveredAnswer(
										observed,
										async (id) => (await open.durable.submission(id, ctx))?.status(ctx),
										async (id) =>
											(await target.entries({ minEntryId: id, maxEntryId: id }, 1, undefined, ctx)).items[0],
									);
								} catch {
									ctx.abortSignal?.throwIfAborted();
									return stopped("offer_store");
								}
								if (!delivery) return stopped("offer_delivery");
							}
							const turn = orderTurn(entries.items, api.conversationId, api.now(), delivery);
							if (!turn) return stopped("owner_turn");
							if (args.basis === "accept" && turn.offerIssue) return stopped(turn.offerIssue);
							const result = checkOrder(turn.words, turn.prior, args, turn.offer);
							if (!result.order) return stopped(result.reason);
							const order = result.order;
							// Reject replays from a continue, a newer queued input, or a
							// different submission which merely inherited the same history.
							const live = await open.durable.snapshot(LiveDoc, api.conversationId, ctx);
							if (live?.run?.inputs.length !== 1) return stopped("live_input");
							const submission = await open.durable.submission(live.run.inputs[0]!, ctx);
							const placed = await submission?.status(ctx);
							if (
								placed?.type !== "input" ||
								placed.status !== "placed" ||
								placed.conversationId !== api.conversationId ||
								String(placed.entry) !== turn.entry
							)
								return stopped("submission");
							const inbox = await open.durable.snapshot(InboxDoc, api.conversationId, ctx);
							if (inbox?.items.some((item) => item.mode !== "write" || item.entry.head !== undefined))
								return stopped("pending_input");
							const override = session.conversations.get(conversation)?.location;
							const location = override === undefined ? session.location : override;

							const text = await runtime.value.host.root(
								async (c) =>
									(await c.get(CodingOrder, {})).submit(
										{
											person: turn.person,
											conversation,
											...order,
											...(location ? { machine: location.machine } : {}),
											folder: location?.folder ?? "",
											entry: turn.entry,
											ownerUnits: turn.words.length,
										},
										c,
									),
								ctx,
							);
							return { output: [{ type: "text" as const, text }] };
						},
					}),
				],
			},
		]);
	});
}
