import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor, within } from "@testing-library/dom";
import { ChatCard, ChatEntry, RebuildEntry, ReturnBar } from "../chat-cards.tsx";
import { Dashboard, type Feed } from "../contract.ts";
import { eventFacts } from "../dag-event.ts";
import type { HomeCard, HomeCards } from "../home-api.ts";
import { wording } from "../home-copy.ts";
import type { NodeInfo } from "../node-api.ts";
import { Proposal } from "../proposal.tsx";
import { pendingRebuild, readablePlan, reviewed, sameRequest } from "../rebuild.ts";
import web from "../web.tsx";
import type { Flow, Step } from "../wire.ts";

async function setup(onNode?: (op: string, payload: string) => unknown) {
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
								work: async ({ op, payload }) => {
									operations.push(op);
									if (onNode && op !== "home.cards")
										return { ok: true as const, value: JSON.stringify(await onNode(op, payload)) };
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

const step: Step = {
	id: "api",
	title: "Test the API",
	role: "implementer",
	status: "needs_human",
	dependsOn: [],
	attempts: 5,
	qcRounds: 5,
	qcBudget: 6,
	qc: { runId: "qc-api-5", verdict: "fail", headSha: "a".repeat(40) },
};
const rebuild = {
	id: "post",
	key: "decision",
	kind: "intervention" as const,
	status: "Rebuild decision required",
	question: "Supervisor proposed a change of approach.",
	advice: "In Task Graph, open api.",
	taskId: step.id,
	title: step.title,
	options: [],
	requirements: "[withheld]",
	criteria: ["Preserve the public contract"],
};
const plan = {
	direction: "Trace each build independently",
	investigations: ["Inspect input paths", "Compare outputs"],
	profile: "lab / writer / high",
};
const info: NodeInfo = {
	rebuild: plan,
	criteria: rebuild.criteria,
	description: "[withheld]",
	qcBudget: 6,
	activity: [],
	actions: [],
	runs: [
		{ runId: "qc-api-5", phase: "sealed", seat: "qc", verdict: "fail", headSha: "a".repeat(40), model: "reviewer" },
	],
};
const target = { project: "site", workflowId: "report", revision: 1, generation: 0, taskId: "api" };

const retries = [
	{ id: "continue", label: "Keep both sessions" },
	{ id: "reset-qc", label: "New QC session" },
	{ id: "reset-all", label: "New implementation and QC sessions" },
	{ id: "rethink", label: "Stay paused and reconsider" },
];

async function retryFixture(outcome = "accepted") {
	const writes: unknown[] = [];
	const f = await setup((op, payload) => {
		assert.equal(op, "home.reply");
		writes.push(JSON.parse(payload));
		return { status: outcome };
	});
	const { frame, props, feed, state, receipt } = f;
	const request = {
		...rebuild,
		question: "Review the last attempt",
		status: "Owner decision required",
		advice: "One attempt left. Start separately.",
		requirements: "Check the dependency",
		options: retries,
	};
	frame.enabled = false;
	frame.cards = [request];
	const publish = (stamp: string) => {
		const live = state(stamp);
		assert.ok(live.status === "ready" && live.links);
		live.snapshot.flows[0].steps = [step];
		live.links[0].retries = [{ id: request.id, key: request.key, taskId: step.id, event: "retry" }];
		feed.set(live);
	};
	publish("one");
	const where = { workspace: props.session, session: props.session, conversation: props.conversation };
	const data = { receipt, project: target.project, workflowId: target.workflowId, kind: request.kind, event: "retry" };
	const notification = (event: string) => (
		<RebuildEntry {...props} entry={{ kind: "micromanager.studio.dag-event", data: { ...data, event } }} />
	);
	const controls = (conversation = where.conversation) => (
		<ReturnBar where={{ ...where, conversation }} focus={() => {}} insert={() => {}} />
	);
	const bar = (conversation = where.conversation) => (
		<div>
			<div style={{ containerName: "composer" }}>
				<div data-testid={`header-${conversation}`} />
				<div>
					<div contentEditable />
				</div>
			</div>
			<div>{controls(conversation)}</div>
		</div>
	);
	return { ...f, request, writes, publish, notification, bar, controls };
}

it("retry buttons: only the original header gets Japanese choices and checking the terms does not send", async (t) => {
	const { page, bar, frame, request, writes, operations, props } = await retryFixture();
	t.after(() => page.close(context));
	frame.cards = [{ ...request, options: [retries[3], retries[0]] }];
	const { screen, user } = page;
	const otherId = ids.conversation("2");
	page.render(
		<>
			{bar(otherId)}
			{bar()}
		</>,
	);
	const one = within(await screen.findByTestId(`header-${props.conversation}`));
	const other = within(screen.getByTestId(`header-${otherId}`));
	await one.findByRole("button", { name: "1. 一時停止のまま方針を再検討する" });
	one.getByRole("button", { name: "2. 実装と QC のセッションを引き継ぐ" });
	assert.equal(one.queryAllByRole("button", { name: /^\d+\./ }).length, 2);
	assert.equal(other.queryAllByRole("button").length, 0);
	const terms = one.getByText("条件と残り回数");
	await user.click(terms);
	assert.ok(terms.closest("details")?.open);
	one.getByText(request.advice);
	one.getByText(request.requirements);
	one.getByText(request.criteria[0]);
	await user.click(terms);
	assert.ok(!terms.closest("details")?.open);
	assert.ok(!screen.queryByRole("dialog"));
	await user.click(one.getByRole("button", { name: "English" }));
	one.getByRole("button", { name: "1. Stay paused and reconsider" });
	assert.deepEqual(writes, []);
	assert.ok(operations.every((op) => op === "home.cards"));
});

it("retry buttons: without a composer header point to Goals and never render choices under the field", async (t) => {
	const { page, controls, writes } = await retryFixture();
	t.after(() => page.close(context));
	page.render(<div>{controls()}</div>);
	await page.screen.findByRole("button", { name: /No composer header/ });
	assert.equal(page.screen.queryAllByRole("button", { name: /^\d+\./ }).length, 0);
	assert.deepEqual(writes, []);
});

for (const [index, choice] of retries.entries())
	it(`retry buttons: one press records only ${choice.id} on the exact owner post, never Start`, async (t) => {
		const { page, notification, bar, writes, request, operations } = await retryFixture();
		t.after(() => page.close(context));
		const { screen, user } = page;
		page.render(
			<>
				{notification("old")}
				{bar(ids.conversation("2"))}
				{notification("retry")}
				{bar()}
			</>,
		);
		await user.click(await screen.findByRole("button", { name: "English" }));
		const name = new RegExp(`${index + 1}.*${choice.label}`);
		await waitFor(() => assert.equal(screen.getAllByRole("button", { name }).length, 2));
		const button = screen.getAllByRole("button", { name })[index % 2];
		assert.deepEqual(writes, []);
		await user.click(button);
		assert.ok(!screen.queryByRole("dialog"));
		assert.ok(!button.hasAttribute("aria-haspopup"));
		await waitFor(() => assert.equal(writes.length, 1));
		assert.deepEqual(writes, [
			{ project: "site", workflowId: "report", revision: 1, generation: 0, id: request.id, choice: choice.id },
		]);
		await waitFor(() => assert.equal(screen.queryAllByRole("button", { name }).length, 0));
		assert.deepEqual(operations.slice(-2), ["home.cards", "home.reply"]);
		assert.ok(operations.every((op) => op === "home.cards" || op === "home.reply"));
		assert.deepEqual(page.errors, []);
	});

it("retry buttons: overlapping presses on different surfaces record only the first choice", async (t) => {
	const { page, bar, notification, writes, operations } = await retryFixture();
	t.after(() => page.close(context));
	const { screen } = page;
	page.render(
		<>
			{bar()}
			{notification("retry")}
		</>,
	);
	const first = await screen.findByRole("button", { name: "1. 実装と QC のセッションを引き継ぐ" });
	const second = await screen.findByRole("button", { name: "3. New implementation and QC sessions" });
	operations.length = 0;
	// Same turn, before either view has repainted.
	first.click();
	second.click();
	await screen.findByText(/Decision recorded/);
	assert.deepEqual(operations, ["home.cards", "home.reply"]);
	assert.equal(writes.length, 1);
	assert.equal((writes[0] as { choice: string }).choice, "continue");
	assert.ok(!screen.queryByRole("dialog"));
});

it("retry buttons: withdraw on rotation, on changed terms at press and disconnect", async (t) => {
	const { page, frame, bar, publish, writes, feed, request } = await retryFixture();
	t.after(() => page.close(context));
	const { screen, user } = page;
	page.render(bar());
	const name = /1.*実装と QC のセッションを引き継ぐ/;
	await screen.findByRole("button", { name });
	frame.revision++;
	frame.cards = [{ ...request, id: "different" }];
	publish("two");
	await waitFor(() => assert.ok(!screen.queryByRole("button", { name })));
	frame.cards = [request];
	publish("three");
	const button = await screen.findByRole("button", { name });
	frame.cards = [{ ...request, options: [retries[3]] }];
	await user.click(button);
	await screen.findByText(/選択肢が変わりました/);
	feed.set({ status: "offline" });
	await waitFor(() => assert.ok(!screen.queryByText(/選択肢が変わりました/)));
	assert.deepEqual(writes, []);
});

it("retry buttons: share uncertain delivery with all views without retrying", async (t) => {
	const { page, props, notification, bar, writes, publish } = await retryFixture("unconfirmed");
	t.after(() => page.close(context));
	const { screen, user } = page;
	page.render(
		<>
			{notification("retry")}
			{bar()}
			<ChatEntry {...props} />
		</>,
	);
	const name = /4.*(Stay paused and reconsider|一時停止のまま方針を再検討する)/;
	await waitFor(() => assert.equal(screen.getAllByRole("button", { name }).length, 3));
	await user.click(screen.getAllByRole("button", { name })[2]);
	assert.ok(!screen.queryByRole("dialog"));
	const unsure = /Unconfirmed|結果が未確認/;
	await waitFor(() => assert.equal(screen.getAllByText(unsure).length, 3));
	publish("refresh");
	await waitFor(() => assert.equal(screen.getAllByText(unsure).length, 3));
	assert.ok(!screen.queryByRole("button", { name }));
	assert.equal(writes.length, 1);
});

it("distinguishes a reviewable rebuild from a generic intervention, private proposal or new Home delivery", () => {
	const frame: HomeCards = {
		...target,
		title: "Report",
		cards: [rebuild],
		enabled: false,
		complete: false,
		running: 0,
		total: 1,
		passed: 0,
		truncated: false,
		notifyChat: true,
	};
	assert.equal(pendingRebuild(frame), rebuild);
	assert.equal(reviewed(info, step, rebuild), true);
	assert.equal(sameRequest(frame, target, rebuild), true);
	for (const update of [
		{ enabled: true },
		{ truncated: true },
		{ complete: true },
		{ running: 1 },
		{ cards: [rebuild, rebuild] },
		{ cards: [{ ...rebuild, status: "Needs review" }] },
	])
		assert.equal(pendingRebuild({ ...frame, ...update }), undefined);
	for (const update of [
		{ project: "other" },
		{ workflowId: "other" },
		{ revision: 2 },
		{ generation: 1 },
		{ cards: [{ ...rebuild, id: "changed" }] },
	])
		assert.equal(sameRequest({ ...frame, ...update }, target, rebuild), false);
	for (const update of [
		{ direction: "[withheld]" },
		{ profile: "[withheld]" },
		{ profile: "x".repeat(200) },
		{ investigations: ["OK", "[withheld]"] },
		{ investigations: [] },
		{ investigations: ["one", "two", "three"] },
	])
		assert.equal(readablePlan({ ...plan, ...update }), false);
	assert.equal(reviewed({ ...info, runs: [] }, step, rebuild), false);
	assert.equal(reviewed({ ...info, criteria: ["[withheld]"] }, step, rebuild), false);
	assert.equal(reviewed(info, { ...step, status: "held" }, rebuild), false);
	const facts = JSON.stringify(eventFacts(frame, rebuild));
	assert.match(facts, /live card/);
	assert.doesNotMatch(facts, /Trace each|writer|Inspect input/);
});

it("shows active Supervisor investigations as progress, without hiding an owner decision or a stopped graph", async (t) => {
	const { page, props, frame, feed, state } = await setup();
	t.after(() => page.close(context));
	const hold: HomeCard = {
		id: "held",
		key: "decision",
		kind: "intervention",
		taskId: step.id,
		question: "This step is on hold.",
		advice: "Review the findings first.",
		options: [],
	};
	frame.cards = [hold];
	frame.notifyChat = true;
	const live = state("investigating");
	if (live.status !== "ready" || !live.links) throw Error();
	live.links[0].attention = 0;
	const f: Flow = live.snapshot.flows[0];
	const investigation: Step = {
		...step,
		id: "diag-supervisor-rebuild-review-0",
		status: "running",
		active: 1,
		dependsOn: [step.id],
		title: "Inspect build output",
	};
	const synthesis: Step = {
		...step,
		id: "synthesis-supervisor-rebuild",
		status: "blocked",
		dependsOn: [investigation.id],
	};
	f.steps = [{ ...step, status: "held" }, investigation, synthesis];
	assert.equal(eventFacts(frame, hold, f), undefined);
	for (const c of [
		{ ...hold, options: [{ id: "resume", label: "Resume" }] },
		{ ...hold, report: "Check first" },
		{ ...hold, question: "Different intervention" },
		rebuild,
	])
		assert.ok(eventFacts(frame, c, f));
	assert.ok(eventFacts({ ...frame, enabled: false }, hold, { ...f, scheduling: "paused" }));
	assert.ok(eventFacts(frame, hold, { ...f, generation: 2 }));
	assert.ok(
		eventFacts(frame, hold, { ...f, steps: [f.steps[0], { ...investigation, dependsOn: ["other"] }, synthesis] }),
	);
	assert.ok(eventFacts(frame, hold, { ...f, steps: [f.steps[0], investigation, { ...synthesis, status: "done" }] }));
	feed.set(live);
	page.render(<ChatEntry {...props} />);
	await page.screen.findByText(/Working on.*Inspect build output/);
	await waitFor(() => assert.ok(!page.screen.queryByText("Updating…")));
	assert.ok(page.screen.getByText(/In progress/));
	assert.ok(!page.screen.queryByText(hold.question));
	assert.deepEqual(page.errors, []);
});

async function reviewFixture(mode: "ok" | "unknown" | "stale" | "lost" = "ok") {
	const data = structuredClone(info);
	const writes: unknown[] = [];
	const fixture = await setup((op, payload) => {
		const request = JSON.parse(payload);
		if (op === "node.info") {
			assert.deepEqual(request, target);
			return data;
		}
		writes.push(request);
		if (op === "node.approveAndResume") return { approved: mode !== "lost", resume: mode };
		assert.equal(op, "node.rebuild");
		return { approved: request.approve };
	});
	const { frame, feed, state, receipt, props } = fixture;
	frame.enabled = false;
	frame.cards = [rebuild];
	const publish = (stamp: string) => {
		const live = state(stamp);
		if (live.status !== "ready" || !live.links) throw Error();
		live.snapshot.flows[0].steps = [step];
		live.links[0].rebuild = { id: rebuild.id, key: rebuild.key, taskId: step.id, event: "event" };
		feed.set(live);
	};
	publish("ready");
	const notification = {
		...props,
		entry: {
			kind: "micromanager.studio.dag-event",
			data: { receipt, project: target.project, workflowId: target.workflowId, kind: rebuild.kind, event: "event" },
		},
	};
	return { ...fixture, data, writes, notification, publish };
}

for (const approve of [true, false])
	it(`sends one Supervisor ${approve ? "approval with Resume" : "decline without Resume"} from the matching notification`, async (t) => {
		const { page, notification, writes, operations } = await reviewFixture();
		t.after(() => page.close(context));
		const { screen, user } = page;
		const { entry } = notification;
		const other = (update: object) => (
			<RebuildEntry {...notification} entry={{ ...entry, data: { ...entry.data, ...update } }} />
		);
		page.render(
			<>
				<RebuildEntry {...notification} committed={undefined} />
				<RebuildEntry {...notification} conversation={ids.conversation("2")} />
				<RebuildEntry {...notification} session={ids.session("other")} />
				{other({ event: "past" })}
				{other({ receipt: "copied" })}
				{other({ project: "other" })}
				{other({ workflowId: "other" })}
				<RebuildEntry {...notification} />
			</>,
		);
		const name = approve ? "Approve and resume" : "Decline and stay paused";
		let action = await screen.findByRole("button", { name });
		assert.ok(screen.getByText(/site \/ api/));
		for (const text of [plan.direction, plan.profile, ...plan.investigations]) assert.ok(screen.getByText(text));
		if (!approve) {
			await user.click(action);
			const dialog = within(await screen.findByRole("dialog"));
			for (const text of [plan.direction, plan.profile, ...plan.investigations]) assert.ok(dialog.getByText(text));
			action = dialog.getByRole("button", { name });
		}
		assert.deepEqual(writes, []);
		// Mount reads can repeat. One explicit approval must recheck both
		// sources and dispatch once, with no second dialog or extra click.
		assert.deepEqual([...new Set(operations)], ["home.cards", "node.info"]);
		operations.length = 0;
		await user.click(action);
		if (approve) assert.equal(!!screen.queryByRole("dialog"), false, "Approval must not open a second dialog");
		await screen.findByText(approve ? /Approved and resumed/ : /Declined\. Scheduling/);
		assert.deepEqual(writes, [approve ? target : { ...target, approve }]);
		assert.deepEqual(operations, ["home.cards", "node.info", approve ? "node.approveAndResume" : "node.rebuild"]);
		assert.deepEqual(page.errors, []);
	});

it("withdraws stale decline reviews and checks the plan again before one-click approval", async (t) => {
	const { page, props, frame, publish, writes, data } = await reviewFixture();
	t.after(() => page.close(context));
	const { screen, user } = page;
	const name = "Approve and resume";
	page.render(<ChatEntry {...props} />);
	await user.click(await screen.findByRole("button", { name: "Decline and stay paused" }));
	await screen.findByRole("dialog");
	frame.generation++;
	publish("new");
	await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
	frame.generation--;
	publish("ready");
	const approve = await screen.findByRole("button", { name });
	data.rebuild = { ...plan, investigations: ["Changed"] };
	await user.click(approve);
	await screen.findByText(/could not be verified/);
	data.rebuild = { ...plan, profile: "[withheld]" };
	publish("masked");
	await waitFor(() => assert.ok(!screen.queryByText(plan.direction)));
	await screen.findByText(/could not be verified/);
	assert.ok(!screen.queryByRole("button", { name }));
	assert.deepEqual(writes, []);
	assert.deepEqual(page.errors, []);
});

it("shares an unconfirmed decision with the Inbox card and never silently sends it again", async (t) => {
	const { page, props, writes, publish } = await reviewFixture("lost");
	t.after(() => page.close(context));
	const { screen, user } = page;
	const name = "Approve and resume";
	page.render(
		<>
			<ChatEntry {...props} />
			<ChatCard binding="link" decision="decision" />
		</>,
	);
	await waitFor(() => assert.equal(screen.getAllByRole("button", { name }).length, 2));
	await user.dblClick(screen.getAllByRole("button", { name })[0]);
	await waitFor(() => assert.equal(screen.getAllByText(/Unconfirmed/).length, 2));
	publish("again");
	await waitFor(() => assert.equal(screen.getAllByText(/Unconfirmed/).length, 2));
	assert.ok(!screen.queryByRole("button", { name }));
	assert.deepEqual(writes, [target]);
	assert.deepEqual(page.errors, []);
});

it("does not dispatch when the conversation loses its live card during the final node read", async (t) => {
	const { page, props, feed, state, operations, frame } = await setup((op) => {
		assert.equal(op, "node.info");
		return verifying ? gate.promise : info;
	});
	const gate = Promise.withResolvers<NodeInfo>();
	let verifying = false;
	t.after(() => page.close(context));
	frame.enabled = false;
	frame.cards = [rebuild];
	const live = state("current");
	if (live.status !== "ready" || !live.links) throw Error();
	live.snapshot.flows[0].steps = [step];
	live.links[0].rebuild = { id: rebuild.id, key: rebuild.key, event: "event", taskId: step.id };
	feed.set(live);
	page.render(<ChatEntry {...props} />);
	const { user, screen } = page;
	const name = "Approve and resume";
	const approve = await screen.findByRole("button", { name });
	verifying = true;
	operations.length = 0;
	await user.click(approve);
	await waitFor(() => assert.deepEqual(operations, ["home.cards", "node.info"]));
	feed.set({ status: "offline" });
	await waitFor(() => assert.ok(!screen.queryByText(plan.direction)));
	gate.resolve(info);
	verifying = false;
	feed.set(live);
	await screen.findByRole("button", { name });
	assert.ok(!operations.includes("node.rebuild") && !operations.includes("node.approveAndResume"));
	assert.deepEqual(page.errors, []);
});

it("shares the inspector's decline with chat without resuming", async (t) => {
	const { page, props, writes } = await reviewFixture();
	t.after(() => page.close(context));
	const { screen, user } = page;
	const sent: string[] = [];
	const call = async (op: string) => {
		sent.push(op);
		return op === "node.info" ? info : { approved: false };
	};
	page.render(
		<>
			<ChatEntry {...props} />
			<Proposal
				instance="host"
				scope={target}
				ja={true}
				plan={plan}
				title={step.title}
				call={call as import("../workspace-api.ts").WorkspaceCall}
			/>
		</>,
	);
	await screen.findByRole("button", { name: "Approve and resume" });
	const name = "却下して停止を維持";
	await user.click(screen.getByRole("button", { name }));
	const dialog = within(await screen.findByRole("dialog"));
	await user.click(dialog.getByRole("button", { name }));
	await screen.findByText(/Declined\. Scheduling/);
	assert.ok(!screen.queryByRole("button", { name: "Approve and resume" }));
	assert.deepEqual(writes, []);
	assert.deepEqual(sent, ["node.info", "node.rebuild"]);
	assert.deepEqual(page.errors, []);
});

for (const mode of ["stale", "unknown"] as const)
	it(`does not misreport a saved approval when Resume is ${mode}`, async (t) => {
		const { page, props, writes } = await reviewFixture(mode);
		t.after(() => page.close(context));
		const { screen, user } = page;
		page.render(<ChatEntry {...props} />);
		await user.click(await screen.findByRole("button", { name: "Approve and resume" }));
		await screen.findByText(mode === "stale" ? /Approved, but not resumed/ : /Approved. Resume unconfirmed/);
		assert.equal(screen.queryByText(/Approved and resumed/), null);
		assert.deepEqual(writes, [target]);
		assert.deepEqual(page.errors, []);
	});

it("shows shared run counts below an empty chat and withdraws stale readings on disconnect", async (t) => {
	const { page, props, state, feed } = await setup();
	t.after(() => page.close(context));
	const where = { workspace: props.session, session: props.session, conversation: props.conversation };
	const ready = state("counts");
	assert.ok(ready.status === "ready");
	const set = (running: number, uncertain = 0, limit = 32) =>
		feed.set({
			status: "ready",
			snapshot: { ...ready.snapshot, flows: [], truncated: true, runUsage: { running, uncertain, limit } },
		});
	set(0);
	page.render(<ReturnBar where={where} focus={() => {}} insert={() => {}} />);
	const meter = await page.screen.findByRole("status", { name: "Concurrent runs across all projects" });
	const value = async (text: string, status: string) => {
		await waitFor(() => {
			assert.equal(meter.querySelector("bdi")?.textContent, text);
			assert.equal(meter.getAttribute("data-state"), status);
		});
	};
	await value("0 / 32", "idle");
	set(5);
	await value("5 / 32", "active");
	set(4, 1, 5);
	await value("4 / 5", "full");
	assert.match(meter.textContent ?? "", /Uncertain 1/);
	feed.set({ status: "offline" });
	await value("—", "unknown");
	assert.doesNotMatch(meter.textContent ?? "", /Uncertain/);
	feed.set(ready);
	await value("—", "unknown");
	set(32);
	await value("32 / 32", "full");
	assert.deepEqual(page.errors, []);
});

for (const disposition of ["retired", "completed"] as const)
	it(`separates Goals and Archive and confirms an explicit ${disposition} decision`, async () => {
		const completed = disposition === "completed",
			label = completed ? "Archive as completed" : "Retire and archive";
		const step = {
			id: "invoice",
			title: "Check input",
			status: completed ? "passed" : "exhausted",
			role: "implementer",
			attempts: 6,
			qcRounds: 6,
			dependsOn: [],
			qc: { runId: "qc-invoice", headSha: "a".repeat(40), verdict: completed ? "pass" : "inconclusive" },
		};
		const saves: unknown[] = [];
		const { page, props, frame, state, feed } = await setup((op, payload) => {
			if (op === "archive.save") {
				saves.push(JSON.parse(payload));
				return { workflowId: "report", disposition, archivedAt: 1 };
			}
			if (op === "archive.failures") {
				assert.equal(JSON.parse(payload).origin.conversation, ids.conversation("1"));
				return [
					{
						requestId: crypto.randomUUID(),
						stage: "steps",
						updatedAt: 42,
						reason: { code: "invalid_dependencies", task: 1, step: 3 },
					},
					{ requestId: crypto.randomUUID(), stage: "steps" },
				];
			}
			assert.equal(op, "archive.page");
			const input = JSON.parse(payload);
			assert.equal(input.origin.conversation, ids.conversation("1"));
			assert.equal(input.cursor, null);
			return {
				entries: [
					{
						project: "site",
						title: "Check invoices",
						workflowId: "report",
						revision: 1,
						generation: 0,
						disposition,
						archivedAt: 1,
						steps: [{ ...step, ...step.qc }],
					},
				],
				next: null,
			};
		});
		try {
			const { screen, user } = page;
			const where = { workspace: props.session, session: props.session, conversation: props.conversation };
			frame.enabled = false;
			frame.complete = completed;
			frame.passed = completed ? 1 : 0;
			frame.cards = [
				{
					key: "final",
					id: "sealed",
					kind: completed ? "complete" : "exhausted",
					title: step.title,
					taskId: completed ? undefined : step.id,
					question: "Final result",
					advice: "Inspect the commit.",
					options: [],
				},
			];
			const make = (archived: boolean) => {
				const f = state(archived ? "archived" : "before");
				assert.ok(f.status === "ready" && f.links?.[0] && f.snapshot.flows[0]);
				f.links[0].attention = 0;
				f.snapshot.flows[0].complete = completed;
				f.snapshot.flows[0].steps = [step];
				if (archived) f.snapshot.flows[0].archive = disposition;
				return f;
			};
			feed.set(make(false));
			page.render(<ReturnBar where={where} focus={() => {}} insert={() => {}} />);
			await user.click(await screen.findByRole("button", { name: "Goals (1)" }));
			await user.click(await screen.findByRole("button", { name: label }));
			assert.equal(saves.length, 0);
			const confirm = await screen.findByText(/prevent further edits/);
			const dialog = confirm.closest('[role="dialog"]');
			assert.ok(dialog instanceof HTMLElement);
			await user.click(within(dialog).getByRole("button", { name: label }));
			await waitFor(() => assert.equal(saves.length, 1));
			assert.deepEqual(saves, [
				{
					binding: "link",
					project: "site",
					workflowId: "report",
					revision: 1,
					generation: 0,
					id: "sealed",
					disposition,
				},
			]);
			feed.set(make(true));
			await screen.findByText(/No current goals/);
			await user.keyboard("{Escape}");
			await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
			assert.equal(screen.queryByRole("button", { name: /Goals/ }), null);
			await user.click(screen.getByRole("button", { name: "Archive" }));
			await screen.findByText(completed ? /Completed · site/ : /Retired · not verified · site/);
			await user.click(screen.getByText(/Steps and verdicts/));
			await user.click(await screen.findByRole("button", { name: "Recent launch failures" }));
			await screen.findByText(/Step 3.*after.*earlier step numbers/);
			await screen.findByText(/No rejection detail recorded/);
			assert.equal(saves.length, 1);
			await screen.findByText(completed ? /QC 6 pass/ : /QC 6 inconclusive/);
			assert.equal(screen.queryByRole("button", { name: /Resume|Retire and archive|Archive as completed/ }), null);
			assert.deepEqual(page.errors, []);
		} finally {
			await page.close(context);
		}
	});
