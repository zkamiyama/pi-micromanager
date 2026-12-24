import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { testModelProvider } from "@earendil-works/pi-roam/v1/testing";

// A real conversation already exists when the owner opens the goal sheet.
// This session needs no model or paid turn to receive its passive reply.
export async function codingSession(page, name, script, folder) {
	return page.server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const provider = await testModelProvider(page.server, { workspace: pi, by: page.as, script }, ctx);
		let parent = pi,
			location = null;
		if (folder) {
			const device = await ctx.get(OneThing, { kind: ThisDevice.name });
			const machine = await until(device.thing, (x) => x !== "", ctx);
			const project = await makeWorkspace(
				things,
				Project,
				{ workspace: pi, name, input: { folder }, by: { kind: "person", person: page.as.person } },
				ctx,
			);
			parent = project.workspace;
			location = { kind: "folder", location: { machine, folder } };
		}
		const { workspace } = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace: parent,
				name,
				input: { model: { provider, model: "faux-1", thinking: "off" }, location },
				by: { kind: "person", person: page.as.person },
			},
			ctx,
		);
		return `/w/${pi}${folder ? `/${parent}` : ""}/${workspace}?app=pi.coding.app`;
	}, context);
}
