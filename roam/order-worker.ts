import { contribute, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { conversationKey, drawnInput, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import {
	type AfterToolsDecision,
	defineTask,
	GenerationTask,
	hook,
	hookTask,
	ToolTask,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { DagEntry } from "./dag-event.ts";
import { permitTool, terminate } from "./notify-policy.ts";
import { CodingOrder, dispatchInstructions, dispatchTool, lessonTool, repositoryTool, statusTool } from "./order.ts";
import { dispatchGoal, orderScope, repositoryOrder } from "./order-intent.ts";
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
								(args.task && !args.workflow)
							)
								return fail;
							const text = await runtime.value.host.root(
								async (c) =>
									(await c.get(CodingOrder, {})).status(
										{
											person: author.person,
											conversation,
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
							const entry = entries.items.find((e) => inputAuthor(e) || e.model?.some((m) => m.role === "user"));
							const author = inputAuthor(entry);
							const message = entry?.model?.find((m) => m.role === "user");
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
							const goal = dispatchGoal(words, args);
							if (!goal) return fail;
							const prior = entries.items
								.flatMap((e) => {
									const a = inputAuthor(e);
									if (
										e === entry ||
										e.conversationId !== api.conversationId ||
										a?.kind !== "person" ||
										a.person !== author.person
									)
										return [];
									const m = e.model?.find((m) => m.role === "user");
									if (!m || typeof m.content === "string") return [];
									return [
										saidParts(m.content, e)
											.map((p) => (p.type === "text" ? p.text : ""))
											.join(" "),
									];
								})
								.slice(0, 6);
							const scope = orderScope(words, prior, args);
							if (!scope)
								return {
									output: [
										{
											type: "text" as const,
											text: "Nothing launched. Ask the owner in chat to name the project and mode explicitly, e.g. <project> でこの DAG を YOLO で実行して. Do not guess a destination.",
										},
									],
									isError: true,
								};
							const override = session.conversations.get(conversation)?.location;
							const location = override === undefined ? session.location : override;

							const text = await runtime.value.host.root(
								async (c) =>
									(await c.get(CodingOrder, {})).submit(
										{
											person: author.person,
											conversation,
											...scope,
											...(location ? { machine: location.machine } : {}),
											folder: location?.folder ?? "",
											entry: String(entry.id),
											text: goal,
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
