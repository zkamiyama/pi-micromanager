// A read-only Roam hold for one graph. Dashboard snapshots never contain transcripts.
import { arr, bool, int, nullable, obj, oneOf, opt, Server, type Static, str } from "@earendil-works/pi-roam/v1";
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
});
export type Row = Static<typeof row>;
export const Batch = obj({ rows: arr(row, { max: 32 }), speech: opt(arr(row, { max: 32 })) });
export type Batch = Static<typeof Batch>;
export const Activity = mmPlugin.remote(
	"activity",
	{
		version: 1,
		// Chord keys are scalar. Reserve -1 for workflows with scheduling off.
		params: { ...params, generation: int({ min: -1, max: Number.MAX_SAFE_INTEGER }) },
		hostAddress: () => Server(),
		admission: obj({}),
		state: { latest: nullable(Batch) },
		methods: {},
	},
	{ linger: false },
);
