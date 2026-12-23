import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor, within } from "@testing-library/dom";
import { ChatEntry } from "../chat-cards.tsx";
import { Dashboard, type Feed } from "../contract.ts";
import type { HomeCard, HomeCards } from "../home-api.ts";
import { wording } from "../home-copy.ts";
import web from "../web.tsx";

async function setup() {
	const session = ids.session("coding");
	const conversation = ids.conversation("1");
	const { project, workflowId } = { project: "site", workflowId: "report" };
	const receipt = crypto.randomUUID();
	const origin = { workspace: session, session, conversation };
	const entry = { kind: "micromanager.studio.home-card", data: { receipt } };
	type Entry = EntryRendererProps<{ receipt: string }>;
	const props: Entry = { entry, session, conversation, committed: {} as Entry["committed"] };
	const card = {
		key: "key",
		id: "first",
		kind: "permission" as const,
		question: "Allow edits?",
		advice: "Review first.",
		options: [{ id: "approved", label: "Allow this change" }],
		approval: { action: "git.commit", target: "123456789012", runId: "attempt" },
	};
	const frame: HomeCards = {
		project,
		workflowId,
		title: "Generate invoices",
		revision: 1,
		generation: 0,
		enabled: true,
		complete: false,
		total: 1,
		passed: 0,
		running: 0,
		cards: [card],
		truncated: false,
	};
	const state = (stamp: string): Feed => ({
		status: "ready",
		snapshot: {
			version: 1,
			instance: "host",
			mode: "workspace",
			truncated: false,
			flows: [
				{
					project,
					id: workflowId,
					title: frame.title,
					revision: frame.revision,
					generation: frame.generation,
					scheduling: frame.enabled ? "running" : "paused",
					canPause: false,
					canResume: frame.cards.some((c) => c.options.some((o) => o.id === "resume")),
					steps: [],
					approvals: [],
				},
			],
		},
		links: [
			{
				project,
				workflowId,
				origin,
				receipt,
				binding: "link",
				placed: true,
				stamp,
				attention: frame.complete ? 0 : 1,
				complete: frame.complete,
				...(frame.complete && { summary: "Home verified the invoice." }),
			},
		],
	});
	const feed = standInValue<Feed>(state("one"));
	const operations: string[] = [];
	const page = await pageStandIns(
		{
			as: { name: "Lea", person: ids.person("lea"), owner: true },
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "micromanager.studio", facet: web }],
			serve: [
				{
					serve: (host) =>
						host.serve(
							Dashboard,
							(_p, _o, _a, self) => ({
								feed: feed.watch(self),
								send: async () => "denied" as const,
								work: async ({ op }) => {
									operations.push(op);
									assert.equal(op, "home.cards");
									return { ok: true as const, value: JSON.stringify(frame) };
								},
							}),
							{ admit: () => constant(allow({})) },
						),
				},
			],
		},
		context,
	);
	return { page, props, entry, receipt, card, frame, state, feed, operations };
}

it("ignores copied or transient entries, withdraws a stale review and shows a verified report without opening the DAG", async () => {
	const { page, props, entry, receipt, card, frame, state, feed, operations } = await setup();
	try {
		const { user, screen } = page;
		const start = page.history.url;
		page.render(
			<>
				<ChatEntry {...props} committed={undefined} />
				<ChatEntry {...props} session={ids.session("other")} />
				<ChatEntry {...props} conversation={ids.conversation("2")} />
				<ChatEntry {...props} entry={{ ...entry, data: { receipt: "copied" } }} />
				<ChatEntry {...props} />
				<ChatEntry {...props} entry={{ ...entry, data: { receipt, result: "link" } }} />
				<ChatEntry
					{...props}
					conversation={ids.conversation("2")}
					entry={{ ...entry, data: { receipt, result: "link" } }}
				/>
				<ChatEntry {...props} entry={{ ...entry, data: { receipt, result: "other" } }} />
			</>,
		);
		const button = await screen.findByRole("button", { name: "Allow this change" });
		assert.equal(screen.getAllByText(frame.title).length, 1);
		await user.click(button);
		await screen.findByRole("dialog");
		frame.generation++;
		frame.cards = [{ ...card, id: "second", question: "New request" }];
		feed.set(state("two"));
		await screen.findByText("New request");
		await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
		// The dashboard can advance before the Home feed. A mismatched
		// response must not leave a permanently spinning or actionable card.
		const ahead = state("ahead");
		frame.revision++;
		feed.set(ahead);
		await screen.findByRole("button", { name: "Reload" });
		assert.equal(screen.queryByRole("button", { name: "Allow this change" }), null);
		frame.revision--;
		await user.click(screen.getByRole("button", { name: "Reload" }));
		await screen.findByText("New request");
		// A transient return of the old stamp must never reopen a confirmation.
		frame.cards = [card];
		frame.generation--;
		feed.set(state("one"));
		await screen.findByText(card.question);
		assert.equal(screen.queryByRole("dialog"), null);
		frame.complete = true;
		frame.passed = 1;
		frame.cards = [
			{
				key: "report",
				id: "done",
				kind: "complete",
				question: "Ready for review",
				advice: "",
				options: [],
				results: [{ taskId: "invoice", headSha: "a".repeat(40), summary: "PDF verified." }],
			},
		];
		feed.set(state("three"));
		await screen.findByText(/Complete · QC 1\/1/);
		assert.equal(screen.getAllByText("Home verified the invoice.").length, 1);
		assert.equal(screen.queryByRole("dialog"), null);
		assert.equal(screen.queryByText(/PDF verified/), null);
		assert.equal(screen.queryByRole("button", { name: "Allow this change" }), null);
		assert.equal(page.history.url, start);
		feed.set({ status: "offline" });
		await waitFor(() => assert.ok(!screen.queryByText(frame.title)));
		assert.equal(screen.queryByText("Home verified the invoice."), null);
		assert.deepEqual([...new Set(operations)], ["home.cards"]);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("shows the pause reason before and during review, then retires it when recovery changes", async () => {
	const { page, props, frame, state, feed, operations } = await setup();
	const { user, screen } = page;
	const cause = "Paused safely. Supervisor unavailable or at capacity for invoices";
	const incident: HomeCard = {
		id: "pause",
		key: "recovery",
		kind: "recovery",
		question: "The workflow needs your attention.",
		advice: "Check the cause before resuming. Eligible steps can start.",
		status: cause,
		options: [{ id: "resume", label: "Resume" }],
	};
	try {
		frame.enabled = false;
		frame.cards = [incident];
		feed.set(state("paused"));
		page.render(<ChatEntry {...props} />);
		await screen.findByText(incident.question);
		assert.ok(screen.queryByText(cause));
		await user.click(screen.getByRole("button", { name: "Resume" }));
		const dialog = within(await screen.findByRole("dialog"));
		assert.ok(dialog.queryByText(cause));
		assert.ok(dialog.queryByText(incident.advice));
		frame.generation++;
		frame.cards = [{ ...incident, id: "blocked", status: "[withheld]", options: [] }];
		feed.set(state("blocked"));
		await screen.findByText(/Pause details are unavailable/);
		await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
		assert.ok(!screen.queryByText(cause));
		assert.ok(!screen.queryByRole("button", { name: "Resume" }));
		assert.deepEqual([...new Set(operations)], ["home.cards"]);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("points an exhausted QC to the step without promising a retry or guessing for other failures", () => {
	const card: HomeCard = {
		id: "post",
		key: "step",
		kind: "intervention",
		taskId: "invoice",
		question: "The QC budget is exhausted.",
		advice: "Review the findings first. Resuming scheduling alone cannot release a held step.",
		options: [],
	};
	assert.match(wording(card, false, true).advice, /Pause.*Open Task Graph.*Add one QC round/);
	assert.doesNotMatch(wording(card, false, false).advice, /Pause/);
	assert.match(wording(card, true, false).advice, /タスクグラフを開く.*QC をもう1回許可/);
	assert.equal(wording({ ...card, kind: "clarification" }, false, false).advice, card.advice);
	assert.equal(
		wording({ ...card, question: "This step has no implementation attempts left." }, false, false).advice,
		card.advice,
	);
});

it("opens verified local results in the original conversation without requiring an AI summary", async () => {
	const { page, props, frame, state, feed, operations } = await setup();
	try {
		const { user, screen } = page;
		frame.complete = true;
		frame.enabled = false;
		frame.passed = 1;
		frame.cards = [
			{
				key: "report",
				id: "receipt",
				kind: "complete",
				question: "Ready for review",
				advice: "Review before publishing.",
				options: [],
				results: [{ taskId: "invoice", headSha: "b".repeat(40), summary: "TSV verified." }],
			},
		];
		const update = (stamp: string) => {
			const f = state(stamp);
			if (f.status === "ready" && f.links) delete f.links[0].summary;
			feed.set(f);
		};
		update("ready");
		page.render(<ChatEntry {...props} />);
		const button = await screen.findByRole("button", { name: "View results" });
		assert.equal(button.getAttribute("aria-expanded"), "false");
		await user.click(button);
		await screen.findByText(/TSV verified/);
		screen.getByText("b".repeat(40));
		screen.getByText("Review before publishing.");
		await user.click(screen.getByRole("button", { name: "Hide results" }));
		assert.ok(!screen.queryByText(/TSV verified/));
		await user.click(screen.getByRole("button", { name: "View results" }));
		update("changed");
		frame.revision++;
		await screen.findByRole("button", { name: "Reload" });
		assert.ok(!screen.queryByText(/TSV verified/));
		assert.ok(!screen.queryByRole("button", { name: "View results" }));
		frame.revision--;
		await user.click(screen.getByRole("button", { name: "Reload" }));
		await screen.findByRole("button", { name: "View results" });
		assert.ok(!screen.queryByText(/TSV verified/));
		feed.set({ status: "offline" });
		await waitFor(() => assert.ok(!screen.queryByRole("button", { name: "View results" })));
		assert.deepEqual([...new Set(operations)], ["home.cards"]);
	} finally {
		await page.close(context);
	}
});

it("shows the previous QC finding and next implementation attempt in Home and its confirmation", async () => {
	const { page, props, card, frame, state, feed, operations } = await setup();
	const reason = "Empty input should yield an empty array.";
	const approval = { ...card.approval, runId: "impl-test-3", rework: { attempt: 3, reason } };
	try {
		frame.cards = [{ ...card, approval }];
		feed.set(state("rework"));
		page.render(<ChatEntry {...props} />);
		const { screen, user } = page;
		const button = await screen.findByRole("button", { name: "Allow this change" });
		assert.ok(screen.queryByText(/Rework · Implementation attempt 3/));
		assert.ok(screen.queryByText(reason));
		await user.click(button);
		const dialog = within(await screen.findByRole("dialog"));
		assert.ok(dialog.getByText(/Rework · Implementation attempt 3/));
		assert.ok(dialog.getByText(reason));
		assert.ok(dialog.getByText(/impl-test-3/));
		frame.cards = [{ ...card, approval: { ...approval, rework: { attempt: 3, reason: "[withheld]" } } }];
		feed.set(state("withheld"));
		await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
		await screen.findByText(/QC details are unavailable/);
		assert.equal(screen.queryByText(reason), null);
		assert.equal(screen.queryByText(/withheld/), null);
		assert.deepEqual([...new Set(operations)], ["home.cards"]);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});
