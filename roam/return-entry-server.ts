import { type Context, checkValue } from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { EntryRoute, ReturnEntry } from "./return-entry.ts";

// Never retry a stale route against the current main conversation.
export async function placeReturnEntry(runtime: ServerRuntime, route: EntryRoute, context: Context): Promise<boolean> {
	if (checkValue(EntryRoute, route)) return false;
	const { session, conversation, receipt, result } = route;
	return runtime.host.root(async (ctx) => {
		const worker = await ctx.get(ReturnEntry, { session });
		return worker.place({ conversation, receipt, ...(result && { result }) }, ctx);
	}, context);
}
