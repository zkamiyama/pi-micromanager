// Only unsent owner input belongs in device storage. Roam partitions the
// record by person and validates its shape before publishing it to the page.
import { arr, bool, int, nullable, obj, oneOf, type Static, str } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import { mmPlugin } from "./plugin.ts";

const web = plugin(mmPlugin.name);
const command = obj({
	target: str({ min: 1, max: 64 }),
	mode: oneOf("steer", "followUp"),
	text: str({ min: 1, max: 16000 }),
});
export const runDraft = web.pageSlot<Static<typeof command> | null>("unsent-instruction", {
	initial: null,
	stored: { version: 1, evict: "last", schema: nullable(command) },
});
export const investigationDraft = web.pageSlot<string>("unsent-investigation", {
	initial: "",
	stored: { version: 1, evict: "last", schema: str({ max: 4000 }) },
});

const id = str({ min: 1, max: 64 });
const version = int({ min: 0, max: Number.MAX_SAFE_INTEGER });
const delta = obj({
	revision: version,
	generation: version,
	reason: str({ max: 750 }),
	changes: arr(
		obj({
			id,
			removed: bool(),
			after: arr(id, { max: 512 }),
			addition: nullable(
				obj({
					title: str({ max: 150 }),
					requirements: str({ max: 750 }),
					constraints: str({ max: 350 }),
					nonGoals: str({ max: 350 }),
					criteria: str({ max: 2105 }),
				}),
			),
		}),
		{ max: 512 },
	),
});
export type GraphDelta = Static<typeof delta>;
export const graphDraft = web.pageSlot<GraphDelta | null>("unsent-graph", {
	initial: null,
	stored: { version: 1, evict: "last", schema: nullable(delta) },
});
