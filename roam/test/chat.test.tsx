// Real page hooks, sheets and owner remote. No credentials, local Studio or model required.
import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor } from "@testing-library/dom";
import { Foot, NewGoal } from "../chat-goal.tsx";
import { Dashboard, type Feed } from "../contract.ts";
import web from "../web.tsx";
import type { GoalInput } from "../workspace-api.ts";

it("opens a goal over chat, keeps the draft on Back, and sends the chosen answer once without leaving chat", async () => {
	const requests: GoalInput[] = [];
	const viewer = { person: ids.person("lea"), name: "Lea", owner: true };
	const feed = standInValue<Feed>({
		status: "ready",
		snapshot: {
			version: 1,
			mode: "workspace",
			instance: "desk",
			projects: ["app", "web"],
			truncated: false,
			flows: [],
		},
	});
	const page = await pageStandIns(
		{
			as: viewer,
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "micromanager.studio", facet: web }],
			serve: [
				{
					serve: (host) =>
						host.serve(
							Dashboard,
							(_params, _principal, _admitted, self) => ({
								feed: feed.watch(self),
								send: async () => "denied" as const,
								work: async ({ op, payload }) => {
									const ok = (response: unknown) => ({ ok: true as const, value: JSON.stringify(response) });
									switch (op) {
										case "goal.context":
											return ok({
												routing: "r",
												version: "v",
												autoStart: true,
												autoFollow: true,
												home: "Luna",
												planner: "Sol",
											});
										case "knowledge.list":
											return ok({ revision: "a" });
										case "knowledge.preview":
											return ok({ hints: [], memoryDigest: "preview" });
										case "goal.submit":
											requests.push(JSON.parse(payload));
											return ok({ phase: "planning" });
										case "goal.status":
											assert.equal(JSON.parse(payload).requestId, requests[0].requestId);
											return ok({
												phase: "complete",
												results: [{ project: "app", workflowId: "report", started: true, existing: false }],
											});
										default:
											throw Error(op);
									}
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
		const chat = page.history.url;
		page.render(
			<>
				<NewGoal />
				<Foot
					answer={{ key: "answer", markdown: "Add tests" }}
					arrived={true}
					time={null}
					quote={null}
					copy="Copy"
					quoteButton="Quote"
					timeNode={null}
					BuiltIn={({ copy, quoteButton }) => (
						<div>
							{copy} {quoteButton}
						</div>
					)}
				/>
			</>,
		);
		await user.click(await screen.findByRole("button", { name: "New goal" }));
		await user.type(await screen.findByRole("textbox"), "Fix increment");
		await screen.findByText(/Luna for updates.*Additional charges/);
		await user.click(screen.getByText("Home updates in Studio"));
		assert.equal(page.history.url, chat);
		page.back();
		await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
		assert.equal(requests.length, 0);
		page.behavior.setViewport(PHONE);
		await user.click(await screen.findByRole("button", { name: "Use answer as goal" }));
		await screen.findByText("Add tests");
		assert.equal((screen.getByRole("textbox") as HTMLTextAreaElement).value, "Fix increment");
		await user.click(screen.getByRole("button", { name: "Append" }));
		const send = await screen.findByRole("button", { name: "Plan and run" });
		await waitFor(() => assert.equal((send as HTMLButtonElement).disabled, false), { timeout: 4000 });
		await user.click(send);
		await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
		await screen.findByRole("button", { name: "Open DAG" }, { timeout: 4000 });
		assert.equal(page.history.url, chat);
		assert.equal(requests.length, 1);
		assert.deepEqual(requests[0], {
			requestId: requests[0].requestId,
			project: "app",
			text: "Fix increment\nAdd tests",
			memoryDigest: "preview",
			routing: "r",
			version: "v",
			autoStart: true,
			homeUpdates: false,
		});
		await user.click(screen.getByRole("button", { name: "Open DAG" }));
		await waitFor(() => assert.notEqual(page.history.url, chat));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});
