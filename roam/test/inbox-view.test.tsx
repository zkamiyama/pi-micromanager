// Exercise Roam's actual request sheet. The reminder grants no Studio permissions.
import assert from "node:assert/strict";
import { it } from "node:test";
import {
	allow,
	constant,
	BACKGROUND_CONTEXT as context,
	Request,
	type RequestId,
	RequestInbox,
	type RequestView,
} from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { RequestSheet, useRequest } from "@earendil-works/pi-roam/v1/web";
import { waitFor, within } from "@testing-library/dom";
import { Dashboard, type Feed } from "../contract.ts";
import type { HomeCards, HomeReply } from "../home-api.ts";
import { Reminder } from "../inbox.ts";
import web from "../web.tsx";

it("uses the original chat form to answer just the selected Inbox question through Studio", async () => {
	const viewer = { name: "Lea", person: ids.person("lea"), owner: true };
	const request = "notice" as RequestId;
	const input = { binding: "a".repeat(64), decision: "b".repeat(64), kind: "clarification" };
	const view: RequestView = {
		request,
		type: Reminder.name,
		workspace: ids.workspace("pi"),
		place: "Root",
		asker: viewer.name,
		why: "Micromanager",
		input,
		description: "Micromanager",
		rule: { kind: "first" },
		atLeast: "admin",
		raisedAt: ids.epochMs(Date.now()),
		expiresAt: ids.epochMs(Date.now() + 60000),
		eligible: 1,
		answered: 0,
		canAnswer: true,
		canWithdraw: true,
		outcome: null,
		available: true,
		youAnswered: false,
	};
	const revision = standInValue<string>("1");
	const target = { project: "app", workflowId: "website", revision: 9, generation: 2 };
	const { project, workflowId } = target;
	const card = {
		id: "c".repeat(64),
		key: input.decision,
		kind: "clarification" as const,
		question: "Which region?",
		advice: "",
		options: [{ id: "clarify", label: "Review reply" }],
	};
	const frame: HomeCards = {
		...target,
		title: "Deploy",
		enabled: true,
		complete: false,
		passed: 0,
		total: 2,
		running: 0,
		truncated: false,
		cards: [card, { ...card, id: "d".repeat(64), key: "e".repeat(64), question: "Other question" }],
	};
	const feed: Feed = {
		status: "ready",
		snapshot: {
			version: 1,
			instance: "desk",
			mode: "workspace",
			truncated: false,
			flows: [
				{
					project,
					id: workflowId,
					revision: target.revision,
					generation: target.generation,
					title: frame.title,
					scheduling: "running",
					canPause: true,
					canResume: false,
					steps: [],
					approvals: [],
				},
			],
		},
		links: [
			{
				binding: input.binding,
				origin: { workspace: "pi", session: "home", conversation: "1" },
				receipt: "original",
				project,
				workflowId,
				stamp: "a",
				attention: 2,
				complete: false,
				placed: true,
			},
		],
	};
	const projection = standInValue<Feed>(feed);
	let seen = false;
	const replies: HomeReply[] = [];
	const results = ["withheld", "stale", "unconfirmed", "accepted"];
	const forbidden = async (): Promise<never> => {
		throw Error("Unexpected native action");
	};
	const open = (storage: Record<string, string> = {}) =>
		pageStandIns(
			{
				storage,
				as: viewer,
				builtIns: ["things", "transcript", "mentions", "preferences"],
				facets: [{ name: "micromanager.studio", facet: web }],
				serve: [
					{
						serve: (host) => {
							host.serve(
								Dashboard,
								(_p, _o, _a, self) => ({
									feed: projection.watch(self),
									send: forbidden,
									work: async ({ op, payload }) => {
										if (op === "home.notice" || op === "home.seen") {
											assert.deepEqual(JSON.parse(payload), { binding: input.binding, decision: card.key });
											if (op === "home.seen") seen = true;
											return { ok: true as const, value: JSON.stringify({ seen, answered: false }) };
										}
										if (op === "home.cards") {
											assert.deepEqual(JSON.parse(payload), { project, workflowId });
											return { ok: true as const, value: JSON.stringify(frame) };
										}
										assert.equal(op, "home.reply");
										assert.ok(!JSON.stringify(window.localStorage).includes("Tokyo"));
										replies.push(JSON.parse(payload));
										const status = results.shift();
										if (status === "accepted") frame.cards.shift();
										return { ok: true as const, value: JSON.stringify({ status }) };
									},
								}),
								{ admit: () => constant(allow({})) },
							);
							host.serve(
								Request,
								() => ({ read: async () => view, answer: forbidden, decline: forbidden, withdraw: forbidden }),
								{ admit: () => constant(allow({ granted: ["view", "respond", "ask"] })) },
							);
							host.serve(
								RequestInbox,
								(_params, _principal, _admitted, self) => ({
									revision: revision.watch(self),
									count: async () => 1,
									page: forbidden,
									actionablePage: forbidden,
								}),
								{ admit: () => constant(allow({})) },
							);
						},
					},
				],
			},
			context,
		);
	let page = await open();
	try {
		function Sheet() {
			return <RequestSheet state={useRequest(request)} />;
		}
		page.render(<Sheet />);
		let { screen, user } = page;
		await screen.findByText(card.question);
		assert.ok(!screen.queryByText("Other question"));
		const mark = await screen.findByRole("button", { name: "Mark as read" });
		assert.equal(seen, false);
		await user.click(mark);
		await screen.findByText("Read · Still needs action");
		assert.equal(seen, true);
		assert.equal(replies.length, 0);
		assert.equal(view.youAnswered, false);
		const person = { ...viewer, machineOwner: false, firstRole: null, roleCount: 0 };
		page.behavior.setPiPeople([{ ...person, owner: false }]);
		await waitFor(() => assert.ok(!screen.queryByText(card.question)));
		page.behavior.setPiPeople([person]);
		const all = frame.cards;
		const change = (truncated: boolean) => {
			frame.truncated = truncated;
			frame.cards = truncated ? all.slice(1) : all;
			if (feed.status !== "ready") throw Error("No projection");
			projection.set({ ...feed, links: feed.links?.map((link) => ({ ...link, stamp: truncated ? "b" : "c" })) });
		};
		change(true);
		await screen.findByText(/See Studio Home/);
		assert.ok(!screen.queryByText("This request has closed."));
		assert.equal(screen.queryByRole("button", { name: "Review reply" }), null);
		change(false);
		await screen.findByText(card.question);
		const answer = "Tokyo";
		await user.type(await screen.findByRole("textbox", { name: "Answer" }), answer);
		const act = { name: "Review reply" };
		await user.click(screen.getByRole("button", act));
		await screen.findByRole("dialog");
		const saved = { ...window.localStorage };
		await page.close(context);
		page = await open(saved);
		({ screen, user } = page);
		page.render(<Sheet />);
		await screen.findByDisplayValue(answer);
		assert.equal(screen.queryByRole("dialog"), null);
		assert.deepEqual(replies, []);
		await user.click(screen.getByRole("button", act));
		const confirm = within(await screen.findByRole("dialog"));
		await confirm.findByText(answer);
		assert.equal(replies.length, 0);
		await user.click(confirm.getByRole("button", act));
		const again = async () => {
			await user.click(await screen.findByRole("button", act));
			await user.click(within(await screen.findByRole("dialog")).getByRole("button", act));
		};
		await screen.findByText(/Check your answer/);
		await screen.findByDisplayValue(answer);
		assert.ok(!JSON.stringify(window.localStorage).includes(answer));
		assert.equal(replies.length, 1);
		await again();
		await screen.findByText(/request changed/);
		await screen.findByDisplayValue(answer);
		assert.equal(replies.length, 2);
		await again();
		await screen.findByText(/Unconfirmed/);
		const blank = (await screen.findByRole("textbox", { name: "Answer" })) as HTMLTextAreaElement;
		assert.equal(blank.value, "");
		assert.ok(screen.getByRole("button", act).hasAttribute("disabled"));
		assert.equal(replies.length, 3);
		await user.type(blank, "Kyoto");
		await again();
		await screen.findByText("This request has closed.");
		assert.deepEqual(
			replies,
			[answer, answer, answer, "Kyoto"].map((value) => ({
				...target,
				id: card.id,
				choice: "clarify",
				answer: value,
			})),
		);
		view.outcome = { request, kind: "closed", why: "withdrawn", at: ids.epochMs(Date.now()) };
		view.canAnswer = false;
		view.canWithdraw = false;
		revision.set("2");
		await screen.findByText("Closed");
		assert.ok(!screen.queryByText(frame.title));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});
