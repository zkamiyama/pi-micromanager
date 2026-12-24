import { contribute, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { conversationKey, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { CodingOrder, dispatchInstructions, dispatchTool, repositoryTool, statusTool } from "./order.ts";
import { dispatchGoal, orderScope, repositoryOrder } from "./order-intent.ts";

export function codingTools(host: FacetHost<PiRoamPrincipal>) {
	contribute(host, "micromanager.studio.orders", (self) => {
		const runtime = self.registry(WorkerRuntime),
			harness = self.registry(SessionHarness),
			settings = self.registry(SessionSettings);
		const fallback = "No launch confirmed. Ask for clarification or use the DAG control. Do not retry automatically.";
		self.contribute(HarnessPlugins, [
			{
				name: "micromanager.studio.orders",
				sections: [
					{
						key: "micromanager",
						render: () => dispatchInstructions,
					},
				],
				tools: [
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
