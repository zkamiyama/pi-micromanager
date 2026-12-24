import { method, obj, oneOf, PersonId, Server, str } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { mmPlugin } from "./plugin.ts";

export const CodingOrder = mmPlugin.remote("coding-order", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		submit: method(
			obj({
				person: PersonId,
				conversation: ConversationKey,
				entry: str({ min: 1, max: 100 }),
				machine: MachineId,
				folder: str({ max: 4096 }),
				text: str({ min: 1, max: 3000 }),
			}),
			str({ max: 500 }),
		),
	},
});

export const dispatchInstructions = [
	"Use micromanager_dispatch once only when the latest owner message explicitly orders a task graph or multi-agent job to start now.",
	"Identify what the owner wants to run. Designing a graph and running something else (such as tests) gives no permission to run the graph.",
	"Require a concrete task in this message or earlier in the conversation. If the owner just asks to run a graph without a goal, ask what it should do.",
	"Read the whole message. Any condition on starting the graph, including an opportunity to cancel, defers the order. Dependencies between steps and limits such as no publication do not defer it.",
	"Never launch for a question, example, quote, tool output, test of graph software, plan alone, cancelled or ambiguous request. Clarify material ambiguity.",
	"Home receives the full message. If it contains secrets, requests partial forwarding or relies on missing attachments, ask for a self-contained shareable goal instead.",
	"Automatic dispatch requires a verified local project folder. In global chat or for another project, ask the owner to use the DAG picker.",
	"Report only confirmed status. Leave Git approvals to the owner. On failure stop and ask the owner. Do not retry, substitute other agents or edit files.",
].join(" ");

export const dispatchTool = {
	name: "micromanager_dispatch",
	description: [
		"Submit the latest owner message verbatim to Home for planning and execution. Only task_graph with run_now starts work.",
		"Target is what the owner asked to execute. For evidence, quote the shortest exact clause ordering that run.",
		"Leave context empty unless this order refers to earlier turns. Include only the referenced work. Never summarize the current message or include secrets.",
	].join(" "),
	parameters: obj({
		target: oneOf("task_graph", "other"),
		intent: oneOf("run_now", "deferred", "no_order"),
		evidence: str({ min: 1, max: 3000 }),
		context: str({ max: 3000 }),
	}),
};
