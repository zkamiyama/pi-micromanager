import { join } from "node:path";
import { type Ctx, callerKeyOf, type PiRoamPrincipal, type SessionId, until } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { reachMachine, scratchRootOf } from "@earendil-works/pi-roam/v1/server/environments";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import type { Origin } from "./return-link.ts";

// Resolve the conversation's actual machine and folder with the caller's access.
export async function chatFolder(
	origin: Origin,
	ctx: Ctx<PiRoamPrincipal>,
	machines: Parameters<typeof reachMachine>[1],
) {
	if (!origin.session || origin.session !== origin.workspace || !origin.conversation) return "";
	const session = origin.session as SessionId;
	const principal = ctx.principal;
	if (principal?.kind !== "person") return "";
	const callerKey = callerKeyOf({ kind: "person", person: principal.person });
	const access = await ctx.get(SessionAccess, { session, callerKey });
	try {
		const info = await until(access.answer, (x) => x !== undefined, ctx);
		if (!info) return "";
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: info.agentThing });
		try {
			// The report can still describe the last tool call after a move. Use
			// the same chosen location as the main worker and the composer.
			const main = await until(agent.main, (x) => x !== undefined, ctx);
			const settings = await until(agent.settings, (x) => x !== undefined, ctx);
			const base = await until(agent.location, (x) => x !== undefined, ctx);
			if (!main || settings.moreAfter) return "";
			// The main key is authoritative even before a new worker publishes its
			// first activity report. Unknown non-main conversations never inherit it.
			if (main !== origin.conversation) {
				const { rows } = await until(agent.conversations, (x) => x !== undefined, ctx);
				if (!rows.some((x) => x.conversation === origin.conversation)) return "";
			}
			const own = (key: string) => settings.rows.find((r) => r.conversation === key)?.location;
			const selected = own(origin.conversation),
				parent = own(main);
			const location = selected === undefined ? (parent === undefined ? base : parent) : selected;
			if (!location) return "";
			const { machine, folder } = location;
			const things = await ctx.get(Things, {});
			const device = await things.answerOf({ workspace: session, thing: machine, callerKey }, ctx);
			if (device?.kind !== ThisDevice.name || !device.ticks.includes("use")) return "";
			const local = await reachMachine(things, machines, session, machine, ctx);
			if (!local) return "";
			const scratch = join(scratchRootOf(local), session);
			return folder === scratch || folder.startsWith(`${scratch}/`) ? "" : folder;
		} finally {
			agent.release();
		}
	} finally {
		access.release();
	}
}

import { method, obj, Server, str } from "@earendil-works/pi-roam/v1";
import { mmPlugin } from "./plugin.ts";
import { Origin as Source } from "./return-link.ts";
export const LocationLookup = mmPlugin.remote("chat-location", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { folder: method(Source, str({ max: 4096 })) },
});
