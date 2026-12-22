// Real page hooks, sheets and owner remote. No credentials, local Studio or model required.
import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { CommandScope } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { Dashboard as Desk } from "../app.tsx";
import { ReturnBar } from "../chat-cards.tsx";
import { ComposerGoal, Foot, NewGoal } from "../chat-goal.tsx";
import { Dashboard, type Feed } from "../contract.ts";
import { useDashboard } from "../hook.ts";
import web from "../web.tsx";
import type { GoalInput } from "../workspace-api.ts";

function chatPage(requests: GoalInput[]) {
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
	return pageStandIns(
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
}

function Answer({ text }: { text: string }) {
	return (
		<Foot
			answer={{ key: text, markdown: text }}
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
	);
}

it("opens a goal over chat, keeps the draft on Back, and sends the chosen answer once without leaving chat", async () => {
	const requests: GoalInput[] = [];
	const page = await chatPage(requests);
	try {
		const { screen, user } = page;
		const chat = page.history.url;
		page.render(
			<>
				<NewGoal />
				<Answer text="Add tests" />
			</>,
		);
		await user.click(await screen.findByRole("button", { name: "New goal" }));
		await user.type(await screen.findByRole("textbox"), "Fix increment");
		await screen.findByText(/Luna for updates/);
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
		await screen.findByRole("button", { name: "Open Task Graph" }, { timeout: 4000 });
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
		await user.click(screen.getByRole("button", { name: "Open Task Graph" }));
		await waitFor(() => assert.notEqual(page.history.url, chat));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

const where = (id: string): ComposerButtonProps => {
	const session = ids.session("home");
	return {
		where: { session, workspace: session, conversation: ids.conversation(id) },
		focus: () => {},
		insert: () => {},
	};
};

const follow = "Follow progress and respond to requests in this conversation.";
it("routes answers through the clicked pane on a phone, never through a parent or ambiguous composer", async () => {
	const requests: GoalInput[] = [];
	const page = await chatPage(requests);
	try {
		const { screen, user } = page;
		page.behavior.setViewport(PHONE);
		page.render(
			<CommandScope>
				<ReturnBar {...where("1")} />
				<CommandScope>
					<Answer text="No composer" />
				</CommandScope>
				<CommandScope>
					<Answer text="Two composers" />
					<ReturnBar {...where("2")} />
					<ReturnBar {...where("3")} />
				</CommandScope>
				<CommandScope>
					<Answer text="Target" />
					<ReturnBar {...where("4")} />
				</CommandScope>
				<CommandScope>
					<ReturnBar {...where("5")} />
				</CommandScope>
			</CommandScope>,
		);
		const buttons = await screen.findAllByRole("button", { name: "Use answer as goal" });
		assert.equal(buttons.length, 3);
		for (const button of buttons.slice(0, 2)) {
			await user.click(button);
			await screen.findByRole("textbox");
			assert.equal(screen.queryByText(follow), null);
			page.back();
			await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
		}
		await user.click(buttons[2]);
		await screen.findByText(follow);
		await user.click(await screen.findByRole("button", { name: "Use as goal" }));
		const submit = await screen.findByRole("button", { name: "Plan and run" });
		await waitFor(() => assert.equal((submit as HTMLButtonElement).disabled, false), { timeout: 4000 });
		await user.click(submit);
		await waitFor(() => assert.equal(requests.length, 1));
		assert.deepEqual(requests[0].replyTo, where("4").where);
		assert.equal(requests[0].text, "Target");
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

function TransferScene() {
	const route = useRoute();
	const dashboard = useDashboard();
	return route.kind === "home" && route.app ? <Desk {...dashboard} /> : <ComposerGoal {...where("7")} />;
}

it("retains the origin when transferring to the workspace and drops it after leaving the draft", async () => {
	const page = await chatPage([]);
	try {
		const { screen, user } = page;
		page.render(<TransferScene />);
		await user.click(await screen.findByRole("button", { name: "New goal" }));
		await screen.findByText(follow);
		await user.click(await screen.findByRole("button", { name: "Open Micromanager" }));
		await screen.findByRole("tab", { name: /^(Task Graph|Graph)$/ });
		await screen.findByText(follow);
		await user.click(screen.getByRole("tab", { name: /^(Task Graph|Graph)$/ }));
		await user.click(screen.getByRole("tab", { name: "New goal" }));
		await screen.findByRole("textbox");
		assert.equal(screen.queryByText(follow), null);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("keeps DAG drafts in their own conversation and submits directly without a sheet", async () => {
	const requests: GoalInput[] = [];
	const page = await chatPage(requests);
	try {
		const { screen, user } = page;
		const chat = page.history.url;
		page.render(
			<CommandScope>
				<ReturnBar {...where("4")} />
			</CommandScope>,
		);
		await user.click(await screen.findByRole("button", { name: "DAG" }));
		await user.click(await screen.findByText("DAG project"));
		await user.click(await screen.findByText("app"));
		await user.type(await screen.findByRole("textbox"), "Build an invoice");
		const send = await screen.findByRole("button", { name: "Plan and run" });
		await waitFor(() => assert.equal((send as HTMLButtonElement).disabled, false), { timeout: 4000 });
		assert.equal(requests.length, 0);
		assert.equal(screen.queryByRole("dialog"), null);
		await user.click(send);
		await waitFor(() => assert.equal(requests.length, 1));
		assert.equal(requests[0].project, "app");
		assert.equal(requests[0].autoStart, true);
		assert.deepEqual(requests[0].replyTo, where("4").where);
		assert.equal(page.history.url, chat);
	} finally {
		await page.close(context);
	}
});
