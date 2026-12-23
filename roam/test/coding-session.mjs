import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { testModelProvider } from "@earendil-works/pi-roam/v1/testing";

// A real conversation already exists when the owner opens the goal sheet.
// This session needs no model or paid turn to receive its passive reply.
export async function codingSession(page, name, script) {
	return page.server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const provider = await testModelProvider(page.server, { workspace: pi, by: page.as, script }, ctx);
		const { workspace } = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace: pi,
				name,
				input: { model: { provider, model: "faux-1", thinking: "off" }, location: null },
				by: { kind: "person", person: page.as.person },
			},
			ctx,
		);
		return `/w/${pi}/${workspace}?app=pi.coding.app`;
	}, context);
}
