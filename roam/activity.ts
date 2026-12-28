// A read-only Roam hold for one graph. Dashboard snapshots never contain transcripts.
import {
	arr,
	bool,
	int,
	method,
	nullable,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { mmPlugin } from "./plugin.ts";

const count = int({ min: 0, max: Number.MAX_SAFE_INTEGER });
const id = str({ min: 1, max: 512 });
const params = { instance: id, project: id, workflowId: id, revision: count, generation: nullable(count) };
export const Scope = obj(params);
export type Scope = Static<typeof Scope>;
const entry = obj({
	kind: oneOf("message_delta", "message_completed", "tool_started", "tool_finished", "error"),
	text: str({ max: 512 }),
	// A safe integer can still be outside the range of JavaScript Date.
	at: int({ min: 0, max: 8_640_000_000_000_000 }),
});
const row = obj({
	taskId: id,
	runId: id,
	seat: id,
	model: str({ max: 512 }),
	live: bool(),
	entries: arr(entry, { max: 8 }),
	errors: opt(arr(obj({ id: count, at: count }), { max: 32 })),
});
export type Row = Static<typeof row>;
export const Batch = obj({ rows: arr(row, { max: 32 }), speech: opt(arr(row, { max: 32 })) });
export type Batch = Static<typeof Batch>;
export const NoticeQuery = obj({ errors: count, requests: count, check: str({ max: 512 }) });
export type NoticeQuery = Static<typeof NoticeQuery>;
const state = oneOf("pending", "approved", "rejected", "stale");
export const NoticePage = obj({
	origin: id,
	start: opt(obj({ errors: count, requests: count })),
	pending: bool(),
	errors: arr(obj({ seq: count, taskId: id, runId: id, seat: id, at: count }), { max: 64 }),
	approvals: arr(obj({ seq: count, id, taskId: id, runId: id, action: id, state, event: state }), { max: 64 }),
});
export type NoticePage = Static<typeof NoticePage>;
export type Pull = (query: NoticeQuery) => Promise<NoticePage>;
export const ParticipantQuery = obj({ offset: count, previous: str({ max: 64 }) });
export type ParticipantQuery = Static<typeof ParticipantQuery>;
const participant = obj({
	key: str({ min: 64, max: 64 }),
	sequence: int({ min: 1, max: Number.MAX_SAFE_INTEGER }),
	task: nullable(str({ min: 1, max: 64 })),
	seat: oneOf("implementer", "qc", "planner", "architect", "supervisor"),
	kind: oneOf("implementation", "qc", "recheck", "planning", "diagnosis", "synthesis", "consultation", "run"),
	status: oneOf(
		"reserved",
		"created",
		"connected",
		"configured",
		"running",
		"settled",
		"sealed",
		"failed",
		"blocked",
		"uncertain",
		"waiting",
		"queued",
		"stopping",
		"stopped",
		"pass",
		"fail",
		"inconclusive",
		"tested",
		"testFailed",
		"unverified",
		"missingQc",
		"unconfirmed",
		"replied",
		"advise",
		"pause",
		"wait",
		"stale",
	),
	at: int({ min: 0, max: 8_640_000_000_000_000 }),
	model: str({ max: 330 }),
});
export type Participant = Static<typeof participant>;
export const ParticipantPage = obj({ items: arr(participant, { max: 128 }), more: bool(), partial: bool() });
export type ParticipantPage = Static<typeof ParticipantPage>;
export const Activity = mmPlugin.remote(
	"activity",
	{
		version: 5,
		// Chord keys are scalar. Reserve -1 for workflows with scheduling off.
		params: { ...params, generation: int({ min: -1, max: Number.MAX_SAFE_INTEGER }) },
		hostAddress: () => Server(),
		admission: obj({}),
		state: { latest: nullable(Batch) },
		methods: { notices: method(NoticeQuery, NoticePage), participants: method(ParticipantQuery, ParticipantPage) },
	},
	{ linger: false },
);
