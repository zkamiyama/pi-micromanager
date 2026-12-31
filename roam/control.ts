// An intervention always names an existing target. It cannot create a graph.
import { method, obj, oneOf, opt, PersonId, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { mmPlugin } from "./plugin.ts";

const slug = str({ min: 1, max: 64, pattern: "^[a-z][a-z0-9-]*$" });
const fields = {
	action: oneOf(
		"answer",
		"steer",
		"followUp",
		"resume",
		"pause",
		"choose",
		"rebuild",
		"abort",
		"investigate",
		"cancel",
	),
	choice: opt(
		oneOf(
			"continue",
			"reset-qc",
			"reset-all",
			"rethink",
			"approveAndResume",
			"decline",
			"resume",
			"accept_pass",
			"close_failed",
			"rework",
		),
	),
	basis: oneOf("owner", "technical"),
	workflow: slug,
	task: opt(slug),
	binding: str({ min: 64, max: 64, pattern: "^[a-f0-9]{64}$" }),
	text: opt(str({ min: 1, max: 700 })),
};
const Request = obj({
	...fields,
	person: PersonId,
	conversation: ConversationKey,
	entry: str({ min: 1, max: 24, pattern: "^[0-9]+$" }),
});
export type ControlRequest = Static<typeof Request>;

export const CodingControl = mmPlugin.remote("coding-control", {
	version: 2,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { apply: method(Request, str({ max: 256 })) },
});

export const controlTool = {
	name: "micromanager_intervene",
	description:
		"Act once on a current control from micromanager_status in this owner turn. Quote the entire latest owner message in evidence. Use the exact workflow, task and binding; omit task and text for scheduler resume or pause. For a local YOLO decision use the exact offered action and choice, not a displayed number. Supply non-sensitive text for one clarification (answer) or live run instruction (steer now / followUp next). Use owner for the owner's direction; technical only to cite the exact offered criterion verbatim as text in a delegated YOLO clarification. Only use the offered local YOLO controls. No extra budget, permission grant or publication.",
	parameters: obj({ ...fields, evidence: str({ min: 1, max: 3000 }) }),
};

export const controlInstructions = [
	"On a human turn, handle delegated work on an existing graph with micromanager_status then micromanager_intervene, not a new dispatch. Read fresh controls for each action, including between steps. Match the exact current question or run to the owner's intent; never guess from position.",
	"For owner answers, convey the owner's decision and relevant constraints faithfully. When asked to handle questions in YOLO, resolve technical questions from existing instructions or cite the complete offered criterion verbatim (technical) if it answers the question. Ask only for missing facts, ambiguous scope or new authority. Do not invent paths or permissions. Keep secrets out of answers. Owner replies go to the worker and private history without a content filter.",
	"Use explicit owner direction for live instructions (exact words), abort, investigation, cancellation, pause and Start. In local YOLO use only the offered controls. Choose the exact retry strategy or recovery decision, or use rebuild with a reviewed Supervisor proposal (approveAndResume includes Start; decline leaves paused). Check the current task terms first. A permit is not Start. No new authority, QC override, budget increase or shutdown attestation. No intervention on plugin or agent turns. Check status after acting; a receipt is not completion. After stale or unconfirmed delivery do not repeat the action.",
].join(" ");
