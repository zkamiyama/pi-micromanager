// Real page hooks, sheets and owner remote. No credentials, local Studio or model required.
import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, type StandInValue, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { CommandScope, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { Composer, type ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { fireEvent, waitFor } from "@testing-library/dom";
import { Dashboard as Desk } from "../app.tsx";
import { ReturnBar } from "../chat-cards.tsx";
import { ComposerGoal, Foot, NewGoal, originOf } from "../chat-goal.tsx";
import { Dashboard, type Feed } from "../contract.ts";
import { goalPart } from "../draft-state.ts";
import { words } from "../drafts.ts";
import { useDashboard } from "../hook.ts";
import { attachment, expectsEvidence } from "../launch.tsx";
import type { Origin } from "../return-link.ts";
import web from "../web.tsx";
import type { GoalInput, LocalMode } from "../workspace-api.ts";

const viewer = { person: ids.person("lea"), name: "Lea", owner: true };
const folder = (name: string): Location => ({ machine: ids.thing("here", Machine), folder: ids.folder(`/${name}`) });

type ChatOptions = {
	noPlan?: boolean;
	feed?: StandInValue<Feed>;
	location?: StandInValue<Location>;
	destination?: (origin: Origin) => string | null | Promise<string | null>;
	yolo?: (request: LocalMode) => LocalMode | Promise<LocalMode>;
};

function chatPage(requests: GoalInput[], options: ChatOptions = {}) {
	const feed =
		options.feed ??
		standInValue<Feed>({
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
	const location = options.location ?? standInValue(folder("scratch"));
	const unused = async () => {
		throw Error("Unexpected session write");
	};
	return pageStandIns(
		{
			as: viewer,
			tree: {
				workspace: ids.session("home"),
				kind: SessionWorkspace.name,
				name: "Coding",
				things: [{ thing: ids.thing("agent", AgentKind), kind: AgentKind.name, name: "Agent", ticks: ["read"] }],
			},
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "micromanager.studio", facet: web }],
			serve: [
				standIn(AgentKind, ({ self }) => ({
					main: constant(ids.conversation("1")),
					location: location.watch(self),
					model: constant(null),
					conversations: constant({ rows: [], moreAfter: false }),
					settings: constant({ rows: [], moreAfter: false }),
					subagents: constant({ rows: [], moreAfter: false }),
					archivedSubagents: constant({ rows: [], moreAfter: false }),
					setModel: unused,
					setMain: unused,
					setCompaction: unused,
					moveLocation: unused,
					addAgent: unused,
					setTools: unused,
					archiveAgent: unused,
				})),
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
										case "goal.destination":
											return ok({ project: (await options.destination?.(JSON.parse(payload))) ?? null });
										case "goal.yolo":
											if (!options.yolo) throw Error(op);
											return ok(await options.yolo(JSON.parse(payload)));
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
											assert.equal(JSON.parse(payload).requestId, requests.at(-1)?.requestId);
											if (options.noPlan) return ok({ phase: "answer", message: "What should I build?" });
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

async function chooseApp(page: Awaited<ReturnType<typeof chatPage>>) {
	const { user, screen } = page;
	await user.click(await screen.findByText("Project"));
	await user.click(await screen.findByText("app"));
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
		await chooseApp(page);
		await user.type(await screen.findByRole("textbox"), "Fix increment");
		assert.equal(screen.queryByText("Automatic chat updates"), null);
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

const app = { project: "app", version: "v1", enabled: false };
const site = { project: "web", version: "v1", enabled: false };
const workspace = (...localModes: LocalMode[]): Feed => ({
	status: "ready",
	snapshot: {
		version: 1,
		mode: "workspace",
		instance: "desk",
		truncated: false,
		flows: [],
		projects: localModes.map((mode) => mode.project),
		localModes,
	},
});

function MainChat({ id = "1" }: { id?: string }) {
	return (
		<CommandScope>
			<Composer
				draft={`home/${id}`}
				where={where(id).where}
				slots={["below"]}
				send={async () => assert.fail("Unexpected chat send")}
			/>
		</CommandScope>
	);
}

it("keeps the verified project's YOLO switch beside DAG across desktop and phone chats, with no optimistic grants", async () => {
	const feed = standInValue<Feed>(workspace(app, site));
	const reads: Origin[] = [];
	const writes: LocalMode[] = [];
	const reply = Promise.withResolvers<LocalMode>();
	const page = await chatPage([], {
		feed,
		destination: (origin) => {
			reads.push(origin);
			return origin.conversation === "1" ? "app" : "web";
		},
		yolo: (request) => {
			writes.push(request);
			return writes.length === 1 ? reply.promise : { ...request, version: "v3" };
		},
	});
	const saved = { ...app, enabled: true, version: "v2" };
	try {
		const { screen, user } = page;
		page.render(<MainChat />);
		const button = await screen.findByRole("switch", {
			name: /^YOLO · app.*QC required.*No publishing/,
			checked: false,
		});
		const dag = screen.getByRole("button", { name: "DAG" });
		assert.ok(button.closest("[data-mm-chat=bar]")?.contains(dag));
		assert.deepEqual(reads, [where("1").where]);
		await user.click(button);
		await waitFor(() => assert.deepEqual(writes, [{ ...app, enabled: true }]));
		assert.equal(button.getAttribute("aria-checked"), "false");
		assert.ok(button.hasAttribute("disabled"));
		await user.click(button);
		reply.resolve(saved);
		await screen.findByRole("switch", { checked: true });
		feed.set(workspace(saved, site));
		await waitFor(() => assert.ok(!screen.getByRole("switch", { checked: true }).hasAttribute("disabled")));
		page.behavior.setViewport(PHONE);
		page.render(<MainChat />);
		assert.ok(screen.getByRole("switch").closest("[data-mm-chat=bar]")?.contains(screen.getByText("DAG")));
		assert.equal(reads.length, 2, "one read and one recheck, no lookup loop on snapshot or composer rerender");
		page.render(<MainChat id="2" />);
		await screen.findByRole("switch", { name: /^YOLO · web/, checked: false });
		page.render(<MainChat />);
		await user.click(await screen.findByRole("switch", { name: /^YOLO · app/, checked: true }));
		await screen.findByRole("switch", { checked: false });
		assert.deepEqual(writes, [
			{ ...app, enabled: true },
			{ ...saved, enabled: false },
		]);
		assert.deepEqual(page.errors, []);
	} finally {
		reply.resolve(saved);
		await page.close(context);
	}
});

it("opens a project choice when unbound and rechecks moves without borrowing the editor's remembered choice", async () => {
	const location = standInValue(folder("scratch"));
	const feed = standInValue<Feed>(workspace(site));
	const old = Promise.withResolvers<string>();
	const reads: string[] = [];
	const page = await chatPage([], {
		feed,
		location,
		destination: () => {
			const path = location.value.folder;
			reads.push(path);
			return path === "/first" ? old.promise : path === "/second" ? "app" : null;
		},
	});
	try {
		const { screen, user } = page;
		page.behavior.setViewport(PHONE);
		page.render(<MainChat />);
		const choose = () => screen.getByRole("button", { name: /YOLO · Choose project/ });
		await waitFor(() => assert.deepEqual(reads, ["/scratch"]));
		assert.equal(!!screen.queryByRole("switch"), false, "no singleton fallback");
		await user.click(choose());
		await user.click(await screen.findByText("DAG project"));
		await user.click(await screen.findByText("web"));
		await screen.findByRole("switch", { name: /^YOLO · web/ });
		await user.click(screen.getByRole("button", { name: /← Chat/ }));
		await waitFor(() => assert.ok(!choose().hasAttribute("disabled")));
		assert.equal(!!screen.queryByRole("switch"), false);
		feed.set(workspace(app, site));
		location.set(folder("first"));
		await waitFor(() => assert.equal(reads.at(-1), "/first"));
		location.set(folder("second"));
		await screen.findByRole("switch", { name: /^YOLO · app/ });
		old.resolve("web");
		await user.click(screen.getByRole("button", { name: "DAG" }));
		await screen.findByRole("switch", { name: /^YOLO · web/ });
		await user.click(screen.getByRole("button", { name: /← Chat/ }));
		await screen.findByRole("switch", { name: /^YOLO · app/ });
		location.set(folder("scratch"));
		await waitFor(() => assert.ok(!choose().hasAttribute("disabled")));
		assert.equal(!!screen.queryByRole("switch"), false);
		assert.deepEqual(page.errors, []);
	} finally {
		old.resolve("web");
		await page.close(context);
	}
});

it("rejects stale or mismatched YOLO acknowledgements and withdraws the live control offline or without ownership", async () => {
	const feed = standInValue<Feed>(workspace(app, site));
	const first = Promise.withResolvers<LocalMode>();
	const writes: LocalMode[] = [];
	const wrong = { ...app, enabled: true, version: "v2" };
	const page = await chatPage([], {
		feed,
		destination: (origin) => (origin.conversation === "1" ? "app" : "web"),
		yolo: (request) => {
			writes.push(request);
			return writes.length === 1 ? first.promise : wrong;
		},
	});
	try {
		const { screen, user } = page;
		page.render(<MainChat />);
		await user.click(await screen.findByRole("switch", { name: /^YOLO · app/ }));
		await waitFor(() => assert.equal(writes.length, 1));
		page.render(<MainChat id="2" />);
		const other = await screen.findByRole("switch", { name: /^YOLO · web/, checked: false });
		first.resolve(wrong);
		await user.click(other);
		await screen.findByRole("alert");
		assert.ok(screen.getByRole("switch", { name: /^YOLO · web/, checked: false }));
		assert.deepEqual(writes, [
			{ ...app, enabled: true },
			{ ...site, enabled: true },
		]);
		feed.set(workspace(app, { ...site, enabled: true, version: "new" }));
		await screen.findByRole("switch", { checked: true });
		feed.set({ status: "offline" });
		await waitFor(() => assert.equal(!!screen.queryByRole("switch"), false));
		assert.ok(screen.getByRole("button", { name: /YOLO/ }).hasAttribute("disabled"));
		feed.set(workspace(app, site));
		await screen.findByRole("switch", { name: /^YOLO · web/, checked: false });
		page.behavior.setPiPeople([{ ...viewer, owner: false, machineOwner: false, firstRole: null, roleCount: 0 }]);
		await waitFor(() => assert.equal(!!screen.queryByText("DAG"), false));
		assert.equal(!!screen.queryByRole("switch"), false);
		assert.equal(writes.length, 2);
		assert.deepEqual(page.errors, []);
	} finally {
		first.resolve(wrong);
		await page.close(context);
	}
});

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
			await screen.findByText("Project");
			assert.equal(screen.queryByText(follow), null);
			page.back();
			await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
		}
		await user.click(buttons[2]);
		await chooseApp(page);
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
	return route.kind === "home" && route.app ? (
		<Desk {...dashboard} />
	) : (
		<NewGoal answer="Pending import" source={originOf(where("7").where)} />
	);
}

it("retains the origin when transferring to the workspace and drops it after leaving the draft", async () => {
	const page = await chatPage([]);
	try {
		const { screen, user } = page;
		page.render(<TransferScene />);
		await user.click(await screen.findByRole("button", { name: "Use answer as goal" }));
		await chooseApp(page);
		await screen.findByText("Pending import");
		await screen.findByText(follow);
		await user.type(await screen.findByRole("textbox"), "Private project notes");
		await user.click(await screen.findByRole("button", { name: "Open Micromanager" }));
		await screen.findByRole("tab", { name: /^(Task Graph|Graph)$/ });
		await screen.findByText(follow);
		assert.equal((screen.getByRole("textbox") as HTMLTextAreaElement).value, "Private project notes");
		await screen.findByText("Pending import");
		await user.click(screen.getByRole("tab", { name: /^(Task Graph|Graph)$/ }));
		await user.click(screen.getByRole("tab", { name: "New goal" }));
		assert.equal(((await screen.findByRole("textbox")) as HTMLTextAreaElement).value, "");
		assert.ok(!screen.queryByText("Pending import"));
		assert.ok(!screen.queryByText(follow));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("keeps an unbound answer separate from the workspace draft, evidence and permissions on transfer", async () => {
	const requests: GoalInput[] = [];
	const page = await chatPage(requests);
	function Scene() {
		const route = useRoute();
		const dashboard = useDashboard();
		const [, attach] = usePageSlot(attachment, "desk");
		const [, expect] = usePageSlot(expectsEvidence, goalPart("desk", "app"));
		const [, write] = usePageSlot(words, goalPart("desk", "app"));
		return route.kind === "home" && route.app ? (
			<Desk {...dashboard} />
		) : (
			<>
				<button
					type="button"
					onClick={() => {
						write("Direct workspace draft");
						expect(true);
						attach({ project: "app", query: "Private search", count: 1, evidenceDigest: "digest", routing: "r" });
					}}
				>
					Prepare workspace
				</button>
				<Answer text="Quoted answer" />
			</>
		);
	}
	try {
		const { screen, user } = page;
		page.render(<Scene />);
		await user.click(await screen.findByRole("button", { name: "Prepare workspace" }));
		await user.click(await screen.findByRole("button", { name: "Use answer as goal" }));
		await chooseApp(page);
		await user.click(await screen.findByRole("button", { name: "Use as goal" }));
		await user.click(await screen.findByText("Review Task Graph before running"));
		assert.equal(screen.queryByText("Automatic chat updates"), null);
		assert.doesNotMatch(document.body.textContent, /Private search|Direct workspace draft/);
		await user.click(screen.getByRole("button", { name: "Open Micromanager" }));
		await screen.findByRole("tab", { name: "Overview" });
		await screen.findByDisplayValue("Quoted answer");
		await screen.findByRole("checkbox", { name: /Review Task Graph/, checked: true }, { timeout: 3000 });
		assert.equal(screen.queryByText("Automatic chat updates"), null);
		assert.ok(!screen.queryByText(follow));
		assert.doesNotMatch(document.body.textContent, /Private search/);
		await user.click(screen.getByRole("tab", { name: "Overview" }));
		await user.click(screen.getByRole("tab", { name: "New goal" }));
		await screen.findByDisplayValue("Direct workspace draft");
		assert.doesNotMatch(document.body.textContent, /Private search/);
		await screen.findByText(/Reattach the evidence/);
		assert.ok(screen.getByRole("button", { name: "Plan and run" }).hasAttribute("disabled"));
		await user.click(screen.getByRole("button", { name: "Continue without evidence" }));
		await waitFor(() => assert.ok(!screen.getByRole("button", { name: "Plan and run" }).hasAttribute("disabled")), {
			timeout: 3000,
		});
		await screen.findByRole("checkbox", { name: /Review Task Graph/, checked: false }, { timeout: 3000 });
		assert.equal(screen.queryByText("Automatic chat updates"), null);
		assert.deepEqual(requests, []);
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
		const field = screen.getByRole("textbox");
		for (const modifiers of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { shiftKey: true }]) {
			fireEvent.keyDown(field, { key: "Enter", ...modifiers });
			await new Promise((resolve) => setTimeout(resolve, 0));
			assert.ok(field.isConnected, JSON.stringify(modifiers));
			assert.ok(!send.hasAttribute("disabled"));
		}
		assert.equal(requests.length, 0);
		assert.ok(!screen.queryByRole("dialog"));
		await user.keyboard("{Enter}");
		await waitFor(() => assert.equal(requests.length, 1));
		assert.equal(requests[0].project, "app");
		assert.equal(requests[0].autoStart, true);
		assert.deepEqual(requests[0].replyTo, where("4").where);
		assert.equal(page.history.url, chat);
	} finally {
		await page.close(context);
	}
});

it("keeps each sheet draft in its own conversation when returning to the same project", async () => {
	const requests: GoalInput[] = [];
	const page = await chatPage(requests);
	try {
		const { screen, user } = page;
		for (const [id, expected, append] of [
			["1", "", "Invoice"],
			["2", "", "Report"],
			["1", "Invoice", ""],
			["2", "Report", ""],
		]) {
			page.render(<ComposerGoal {...where(id)} />);
			await user.click(await screen.findByRole("button", { name: "New goal" }));
			if (!expected) await chooseApp(page);
			const field = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
			assert.equal(field.value, expected);
			if (append) await user.type(field, append);
			page.back();
			await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
		}
		assert.deepEqual(requests, []);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("revises a planless inline goal with its project, text and conversation intact", async () => {
	const requests: GoalInput[] = [];
	const page = await chatPage(requests, { noPlan: true });
	function Scene() {
		const route = useRoute();
		const dashboard = useDashboard();
		return route.kind === "home" && route.app ? (
			<Desk {...dashboard} />
		) : (
			<CommandScope>
				<ReturnBar {...where("4")} />
				<ComposerGoal {...where("5")} />
			</CommandScope>
		);
	}
	try {
		const { screen, user } = page;
		page.render(<Scene />);
		await user.click(await screen.findByRole("button", { name: "DAG" }));
		await user.click(await screen.findByText("DAG project"));
		await user.click(await screen.findByText("web"));
		await user.type(await screen.findByRole("textbox"), "Build an invoice");
		const send = await screen.findByRole("button", { name: "Plan and run" });
		await waitFor(() => assert.equal((send as HTMLButtonElement).disabled, false), { timeout: 4000 });
		await user.click(send);
		await screen.findByRole("button", { name: "Open" }, { timeout: 4000 });
		await user.click(screen.getByRole("button", { name: "New goal" }));
		await screen.findByRole("dialog");
		assert.ok(!screen.queryByText("What should I build?"));
		page.back();
		await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
		await user.click(screen.getByRole("button", { name: "Open" }));
		await user.click(await screen.findByRole("button", { name: "Revise goal" }));
		const field = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
		assert.equal(field.value, "Build an invoice");
		await screen.findByText(follow);
		assert.equal(requests.length, 1);
		await user.type(field, " PDF");
		const retry = await screen.findByRole("button", { name: "Plan and run" });
		await waitFor(() => assert.equal((retry as HTMLButtonElement).disabled, false), { timeout: 4000 });
		await user.click(retry);
		await waitFor(() => assert.equal(requests.length, 2));
		assert.equal(requests[1].project, "web");
		assert.equal(requests[1].text, "Build an invoice PDF");
		assert.deepEqual(requests[1].replyTo, where("4").where);
		assert.notEqual(requests[1].requestId, requests[0].requestId);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});
it("rechecks the actual repository match before toggling in an already open project chat", async () => {
	let destination = "app";
	const writes: LocalMode[] = [];
	const page = await chatPage([], {
		feed: standInValue<Feed>(workspace(app, site)),
		destination: () => destination,
		yolo: (value) => {
			writes.push(value);
			return { ...value, version: "v2" };
		},
	});
	try {
		const { user, screen } = page;
		page.render(<MainChat />);
		const toggle = await screen.findByRole("switch", { name: /^YOLO · app/ });
		destination = "web";
		await user.click(toggle);
		await screen.findByRole("switch", { name: /^YOLO · web/, checked: false });
		assert.deepEqual(writes, []);
	} finally {
		await page.close(context);
	}
});
