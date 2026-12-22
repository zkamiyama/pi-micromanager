// The same held state, account and action hooks as the app, over a real in-memory Roam page link.
import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { useState } from "react";
import { Dashboard, type Feed } from "../contract.ts";
import { useDashboard } from "../hook.ts";
import type { Command, Outcome } from "../wire.ts";

const command: Command = {
	instance: "studio-a",
	project: "website",
	workflowId: "layout",
	generation: 2,
	revision: 8,
	action: "pause",
};

function Reader() {
	const { snapshot, pending, send, status } = useDashboard();
	const [result, setResult] = useState<Outcome>();
	return (
		<>
			<span>{status}</span>
			<span>{snapshot?.instance}</span>
			<span>{result}</span>
			<button type="button" onClick={async () => setResult(await send(command))}>
				{pending ? "Sending" : "Pause"}
			</button>
		</>
	);
}

it("withdraws disconnected data, only sends as owner and surfaces an uncertain result", async () => {
	const viewer = { person: ids.person("lea"), name: "Lea", owner: true };
	const feed = standInValue<Feed>({ status: "loading" });
	const calls: Command[] = [];
	const reply = Promise.withResolvers<Outcome>();
	const page = await pageStandIns(
		{
			as: viewer,
			serve: [
				{
					serve: (host) =>
						host.serve(
							Dashboard,
							(_params, _principal, _admitted, self) => ({
								feed: feed.watch(self),
								work: async () => ({ ok: false as const, error: "offline" }),
								send: async (args) => {
									calls.push(args);
									return reply.promise;
								},
							}),
							{ admit: () => constant(allow({})) },
						),
				},
			],
		},
		context,
	);
	try {
		const { screen, user } = page;
		page.render(<Reader />);
		const ready = {
			status: "ready",
			snapshot: { version: 1, instance: command.instance, mode: "workspace", flows: [], truncated: false },
		} satisfies Feed;
		feed.set(ready);
		await screen.findByText(command.instance);
		feed.set({ status: "offline" });
		await screen.findByText("offline");
		assert.equal(screen.queryByText(command.instance), null);
		await user.click(screen.getByRole("button"));
		await screen.findByText("denied");
		assert.equal(calls.length, 0);
		feed.set(ready);
		await screen.findByText(command.instance);
		await user.click(screen.getByRole("button"));
		await screen.findByText("Sending");
		await user.click(screen.getByRole("button"));
		reply.resolve("unknown");
		await screen.findByText("unknown");
		assert.deepEqual(calls, [command]);
		page.behavior.setPiPeople([{ ...viewer, owner: false, machineOwner: false, firstRole: null, roleCount: 0 }]);
		await screen.findByText("denied");
		assert.equal(screen.queryByText(command.instance), null);
		await user.click(screen.getByRole("button"));
		assert.equal(calls.length, 1);
		assert.deepEqual(page.errors, []);
	} finally {
		reply.resolve("unknown");
		await page.close(context);
	}
});
