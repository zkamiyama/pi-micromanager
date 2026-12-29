import { contribute, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { conversationKey, drawnInput, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import {
	type AfterToolsDecision,
	defineTask,
	GenerationTask,
	hook,
	hookTask,
	InboxDoc,
	LiveDoc,
	ToolTask,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { DagEntry } from "./dag-event.ts";
import { permitTool, terminate } from "./notify-policy.ts";
import { CodingOrder, dispatchInstructions, dispatchTool, lessonTool, repositoryTool, statusTool } from "./order.ts";
import { proposal, repositoryOrder, resolveOrder } from "./order-intent.ts";
import { type AnswerRun, deliveredAnswer, orderTurn, visibleAnswer } from "./order-turn.ts";
import { mmPlugin } from "./plugin.ts";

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
function isEvent(entry: Parameters<typeof inputAuthor>[0]) {
	const a = inputAuthor(entry);
	return entry?.kind === DagEntry.kind && a?.kind === "plugin" && a.plugin === mmPlugin.name;
}
export function codingTools(host: FacetHost<PiRoamPrincipal>) {
	contribute(host, "micromanager.studio.orders", (self) => {
		const runtime = self.registry(WorkerRuntime),
			harness = self.registry(SessionHarness),
			settings = self.registry(SessionSettings);
		let offered: AnswerRun | undefined;
		const fallback = "No launch confirmed. Ask for clarification or use the DAG control. Do not retry automatically.";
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
							offered = undefined;
							if (answer.stopReason !== "stop" || !proposal(visibleAnswer(answer.content))) return;
							const run = (await api.snapshot(LiveDoc, api.conversationId, ctx))?.run;
							if (run?.taskId === api.taskId)
								offered = {
									conversation: api.conversationId,
									task: api.taskId,
									inputs: run.inputs.length <= 32 ? [...run.inputs] : [],
								};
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
						...statusTool,
						direct: true,
						scope: "main",
						async execute(args, api, ctx) {
							const fail = {
								isError: true,
								output: [
									{ type: "text" as const, text: "Unable to verify this status request. No changes made." },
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
							if (
								!args.evidence.trim() ||
								!words.includes(args.evidence.trim()) ||
								(args.task && !args.workflow) ||
								(args.requestId && args.workflow)
							)
								return fail;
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
							const fail = { output: [{ type: "text" as const, text: fallback }], isError: true };
							const session = settings.value,
								open = harness.value,
								conversation = conversationKey(api.conversationId);
							if (!session?.known || session.ended || session.main !== conversation || !open || open.closing)
								return fail;
							const target = await open.durable.conversation(api.conversationId, ctx);
							if (!target) return fail;
							const entries = await target.entries({}, 32, undefined, ctx);
							const observed = offered;
							let delivery: Awaited<ReturnType<typeof deliveredAnswer>>;
							if (
								observed?.conversation === api.conversationId &&
								entries.items.some((e) => e.byTaskId === observed.task)
							) {
								delivery = await deliveredAnswer(
									observed,
									async (id) => (await open.durable.submission(id, ctx))?.status(ctx),
									async (id) =>
										(await target.entries({ minEntryId: id, maxEntryId: id }, 1, undefined, ctx)).items[0],
								);
								if (!delivery) return fail;
							}
							const turn = orderTurn(entries.items, api.conversationId, api.now(), delivery);
							if (!turn) return fail;
							const order = resolveOrder(turn.words, turn.prior, args, turn.offer);
							if (!order)
								return {
									isError: true,
									output: [
										{
											type: "text" as const,
											text: `Nothing launched. Stopped before Home: ${turn.offer ? (proposal(turn.offer) ? "order or approval did not match the offer" : "previous answer was not a single verifiable offer") : "order or prior turn not verified"}. End a proposal with one plain launch question. Never require a formula or retry this turn.`,
										},
									],
								};
							// Reject replays from a continue, a newer queued input, or a
							// different submission which merely inherited the same history.
							const live = await open.durable.snapshot(LiveDoc, api.conversationId, ctx);
							if (live?.run?.inputs.length !== 1) return fail;
							const submission = await open.durable.submission(live.run.inputs[0]!, ctx);
							const placed = await submission?.status(ctx);
							if (
								placed?.type !== "input" ||
								placed.status !== "placed" ||
								placed.conversationId !== api.conversationId ||
								String(placed.entry) !== turn.entry
							)
								return fail;
							const inbox = await open.durable.snapshot(InboxDoc, api.conversationId, ctx);
							if (inbox?.items.some((item) => item.mode !== "write" || item.entry.head !== undefined))
								return fail;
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
