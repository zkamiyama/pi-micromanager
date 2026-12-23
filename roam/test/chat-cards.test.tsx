import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { ChatEntry } from "../chat-cards.tsx";
import { Dashboard, type Feed } from "../contract.ts";
import type { HomeCards } from "../home-api.ts";
import web from "../web.tsx";

it("ignores copied or transient entries, withdraws a stale review and shows a verified report without opening the DAG", async () => {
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
					scheduling: "running",
					canPause: false,
					canResume: false,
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
