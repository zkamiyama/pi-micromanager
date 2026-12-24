// Exercise the real Elanor controls and Roam confirmation sheet on its page stand-ins.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { PHONE } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor, within } from "@testing-library/dom";
import { Dashboard } from "../app.tsx";
import web from "../web.tsx";
import type { Command, DashboardProps, Flow, Snapshot } from "../wire.ts";

const flow: Flow = {
	project: "blue",
	id: "migration",
	title: "Migrate reports",
	revision: 3,
	generation: 4,
	scheduling: "running",
	canPause: true,
	canResume: false,
	steps: [
		{
			id: "test",
			title: "Test reports",
			dependsOn: ["spec"],
			role: "implementer",
			status: "ready",
			attempts: 0,
			qcRounds: 0,
			description: "Run node --test",
		},
		{
			id: "spec",
			title: "Specify reports",
			dependsOn: [],
			role: "implementer",
			status: "passed",
			attempts: 1,
			qcRounds: 1,
			qc: { verdict: "pass", headSha: "commit", runId: "qc-1" },
		},
	],
	approvals: [
		{
			id: "permission",
			action: "git.commit",
			token: "review-token",
			target: "worktree-1",
			taskId: "test",
			headSha: "pre-commit",
			runId: "impl-1",
		},
	],
};
const snapshot: Snapshot = { version: 1, instance: "studio-1", mode: "workspace", flows: [flow], truncated: false };
let page: PageStandIns;
let sent: Command[];
function show(props: Partial<DashboardProps> = {}) {
	page.render(
		<Dashboard
			status="ready"
			snapshot={snapshot}
			pending={false}
			send={async (cmd) => {
				sent.push(cmd);
				return "ok";
			}}
			{...props}
		/>,
	);
}
beforeEach(async () => {
	sent = [];
	page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "micromanager.studio", facet: web }],
		},
		context,
	);
});
afterEach(async () => await page.close(context));

it("labels simulation, puts prerequisites first and opens QC details on a phone", async () => {
	page.behavior.setViewport(PHONE);
	show({ snapshot: { ...snapshot, mode: "demo" } });
	await page.screen.findByText(/Simulation/);
	assert.equal(page.screen.queryByText("Pause"), null);
	assert.equal(page.screen.queryByText("Approve"), null);
	assert.deepEqual(
		Array.from(document.querySelectorAll("[data-mm-step]"), (node) => node.getAttribute("data-mm-step")),
		["spec", "test"],
	);
	const dependent = page.screen.getByRole("button", {
		name: /Test reports/,
		description: /Depends on · 02 Specify reports/,
	});
	assert.equal(dependent.closest("[data-mm-step]")?.getAttribute("data-mm-step"), "test");
	await page.user.click(page.screen.getByRole("button", { name: /Specify reports/ }));
	await page.screen.findByText("qc-1");
	assert.deepEqual(sent, []);
});

it("opens an exact review before sending and never submits an approval on cancel", async () => {
	show();
	await page.user.click(await page.screen.findByText("Awaiting approval · 1"));
	await page.user.click(await page.screen.findByRole("button", { name: "Approve" }));
	const dialog = within(await page.screen.findByRole("dialog"));
	assert.ok(dialog.getByText("Run node --test"));
	assert.ok(dialog.getByText("worktree-1"));
	assert.ok(dialog.getByText("impl-1"));
	assert.deepEqual(sent, []);
	await page.user.click(dialog.getByRole("button", { name: "Cancel" }));
	await waitFor(() => assert.equal(page.screen.queryByRole("dialog"), null));
	assert.deepEqual(sent, []);
	await page.user.click(await page.screen.findByRole("button", { name: "Decline" }));
	const decline = within(await page.screen.findByRole("dialog"));
	assert.ok(decline.getByText(/entire workflow/));
	await page.user.click(decline.getByRole("button", { name: "Decline" }));
	await page.screen.findByText("Studio accepted the request.");
	assert.deepEqual(sent, [
		{
			instance: "studio-1",
			project: "blue",
			workflowId: "migration",
			revision: 3,
			generation: 4,
			action: "decline",
			token: "review-token",
		},
	]);
});

it("withdraws a stale scheduling review, blocks implicit scope changes and hides data on loss of access", async () => {
	show();
	await page.user.click(await page.screen.findByRole("button", { name: "Pause" }));
	await page.screen.findByRole("dialog");
	show({ snapshot: { ...snapshot, flows: [{ ...flow, generation: 5 }] } });
	await page.screen.findByText(/workflow changed/);
	assert.equal(page.screen.queryByRole("dialog"), null);
	show({ snapshot: { ...snapshot, flows: [{ ...flow, project: "other" }] } });
	await page.screen.findByText(/no longer available/);
	assert.equal(page.screen.queryByRole("button", { name: "Pause" }), null);
	show({ status: "denied" });
	await page.screen.findByText(/Only Pi owners/);
	assert.equal(page.screen.queryByText(/Migrate reports/), null);
	assert.deepEqual(sent, []);
});

it("never treats a partial snapshot as empty or invites duplicate work", async () => {
	show({ snapshot: { ...snapshot, truncated: true, flows: [] } });
	await page.screen.findByText(/complete list/);
	assert.equal(page.screen.queryByText(/Start a workflow/), null);
});

it("keeps QC and approval controls in English on a Japanese device with no language preference", async () => {
	// setLanguage changes only the simulated device. Explicit choices use the
	// real LocaleChoice in studio.browser.mjs.
	page.behavior.setLanguage("ja");
	const integration = {
		...flow.approvals[0],
		action: "git.integrate",
		target: JSON.stringify(["release", "workspace-id", "base-sha", "fixes"]),
		headSha: "source-sha",
	};
	const approvals = [
		integration,
		{ ...integration, id: "push", action: "git.push", target: "[withheld]", token: undefined },
	];
	show({ snapshot: { ...snapshot, flows: [{ ...flow, approvals }] } });
	await page.screen.findByText("QC passed · 1/2");
	await page.user.click(await page.screen.findByText("Awaiting approval · 2"));
	assert.ok(page.screen.getByText("Review this request in Studio."));
	await page.user.click(page.screen.getByRole("button", { name: "Approve" }));
	const dialog = within(await page.screen.findByRole("dialog"));
	for (const field of ["source-sha", "release", "workspace-id", "base-sha", "fixes"]) {
		assert.ok(dialog.getByText(field));
	}
	await page.user.click(dialog.getByRole("button", { name: "Approve" }));
	await page.screen.findByText("Studio accepted the request.");
	assert.equal(sent[0].action, "approve");
	assert.equal(sent[0].token, "review-token");
});

it("keeps an uncertain result visible across reconnection to the same Studio", async () => {
	show({ send: async () => "unknown" });
	await page.user.click(await page.screen.findByRole("button", { name: "Pause" }));
	const dialog = within(await page.screen.findByRole("dialog"));
	await page.user.click(dialog.getByRole("button", { name: "Pause" }));
	await page.screen.findByText(/Delivery is uncertain/);
	show({ status: "offline", snapshot: null });
	await page.screen.findByText("Studio is unavailable");
	show();
	await page.screen.findByText(/Delivery is uncertain/);
	show({ snapshot: { ...snapshot, instance: "studio-2", flows: [{ ...flow, title: "New reports" }] } });
	await page.screen.findByText("New reports");
	assert.equal(page.screen.queryByText(/Delivery is uncertain/), null);
});

it("changes project scope explicitly before resuming a paused workflow with the same id", async () => {
	const paused: Flow = {
		...flow,
		project: "green",
		title: "Import reports",
		scheduling: "paused",
		canPause: false,
		canResume: true,
	};
	show({ snapshot: { ...snapshot, flows: [flow, paused] } });
	await page.user.click(await page.screen.findByRole("combobox"));
	await page.user.click(await page.screen.findByRole("option", { name: "green" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Resume" }));
	const dialog = within(await page.screen.findByRole("dialog"));
	assert.ok(dialog.getByText("green"));
	assert.ok(dialog.getByText("Import reports"));
	assert.ok(dialog.getByText(/Steps on hold stay paused/));
	await page.user.click(dialog.getByRole("button", { name: "Resume" }));
	await page.screen.findByText("Studio accepted the request.");
	assert.equal(sent[0].action, "resume");
	assert.equal(sent[0].project, "green");
});

const noWork: NonNullable<DashboardProps["call"]> = async () => assert.fail("Unexpected workspace call");

it("never offers first-run guidance for an empty truncated workspace, including Overview", async () => {
	const empty = { ...snapshot, flows: [], projects: ["blue"] };
	show({ snapshot: { ...empty, truncated: true }, call: noWork });
	await page.screen.findByText(/complete list/);
	assert.ok(!page.screen.queryByRole("button", { name: "Create a goal" }));
	await page.user.click(page.screen.getByRole("tab", { name: "Overview" }));
	await page.screen.findByText(/No workflows to show/);
	assert.equal(page.screen.queryByText(/Running 0/), null);
	show({ snapshot: empty, call: noWork });
	await page.screen.findByRole("button", { name: "Create a goal" });
	assert.deepEqual(sent, []);
});

it("counts workflows doing real work, including QC after a pause, independently of scheduling", async () => {
	const live = { ...flow.steps[0], role: "qc", status: "awaiting_qc", active: 2 };
	const paused: Flow = { ...flow, approvals: [], scheduling: "paused", canPause: false, steps: [live] };
	const idle = {
		...flow,
		id: "idle",
		title: "Waiting for admission",
		approvals: [],
		steps: [
			{ ...live, status: "running", active: 0 },
			{ ...live, id: "hold", status: "held", active: 0 },
		],
	};
	const workspace = { ...snapshot, projects: ["blue"], flows: [paused] };
	show({ snapshot: workspace, call: noWork });
	await page.user.click(await page.screen.findByRole("tab", { name: "Overview" }));
	await page.screen.findByText(/Running 1/);
	show({ snapshot: { ...workspace, flows: [idle] }, call: noWork });
	await page.screen.findByText(/Needs input 1.*Running 0/);
	show({ snapshot: { ...workspace, flows: [idle, paused] }, call: noWork });
	await page.screen.findByText(/Needs input 1.*Running 1/);
	assert.match(
		document.querySelector('[data-mm-flow="migration"]')?.textContent ?? "",
		/2 running.*Scheduling paused/,
	);
	assert.match(document.querySelector('[data-mm-flow="idle"]')?.textContent ?? "", /Needs input/);
	assert.deepEqual(sent, []);
});

it("requires an explicit decision about missing evidence after reload, without storing the search or excerpt", async () => {
	const item = {
		project: "red",
		workflowId: "old",
		taskId: "test",
		runId: "qc",
		attempt: 1,
		headSha: "a".repeat(40),
		outcome: "fail",
		kind: "qc",
		summary: "Private finding",
	};
	const submitted: unknown[] = [];
	const call = (async (op: string, input: unknown) => {
		if (op === "knowledge.list") return { items: [], suggestions: [], revision: "rev" };
		if (op === "knowledge.search")
			return { rows: [item], excerpt: [item], routing: "route", evidenceDigest: "private-digest" };
		if (op === "knowledge.preview") return { memoryDigest: "preview", hints: [] };
		if (op === "goal.context")
			return { autoStart: true, routing: "route", version: "v", home: "Home", planner: "Home" };
		assert.equal(op, "goal.submit");
		submitted.push(input);
		return { phase: "planning" };
	}) as NonNullable<DashboardProps["call"]>;
	const open = async (name: string) => page.user.click(await page.screen.findByRole("tab", { name }));
	const workspace = { snapshot: { ...snapshot, projects: ["blue", "red"], flows: [] }, call };
	show(workspace);
	await open("Memory & search");
	await page.user.type(await page.screen.findByRole("searchbox"), "sensitive query");
	await page.user.click(page.screen.getByRole("button", { name: "Search evidence" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Attach to next goal" }));
	await page.screen.findByText(/Attached evidence/);
	await page.user.type(page.screen.getByRole("textbox"), "Fix invoices");
	const storage = { ...window.localStorage };
	assert.doesNotMatch(JSON.stringify(storage), /sensitive query|Private finding|private-digest/);
	await page.close(context);
	page = await pageStandIns(
		{
			storage,
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "micromanager.studio", facet: web }],
		},
		context,
	);
	show(workspace);
	await open("New goal");
	await page.screen.findByDisplayValue("Fix invoices");
	await page.screen.findByText(/Reattach the evidence/);
	await page.screen.findByRole("button", { name: "Plan and run" });
	const button = () => page.screen.getByRole("button", { name: "Plan and run" });
	await waitFor(() => assert.ok(!page.screen.queryByText(/Checking related notes/)));
	assert.ok(button().hasAttribute("disabled"));
	await page.user.click(page.screen.getByRole("button", { name: "Continue without evidence" }));
	await waitFor(() => assert.ok(!button().hasAttribute("disabled")));
	assert.equal(submitted.length, 0);
	await page.user.click(button());
	assert.equal(submitted.length, 1);
	assert.deepEqual((submitted[0] as { replyTo: unknown }).replyTo, { workspace: "pi", session: "", conversation: "" });
	assert.doesNotMatch(JSON.stringify(submitted), /evidenceDigest|query/);
	assert.deepEqual(page.errors, []);
});

it("distinguishes a verified result from an ordinary pause even after every step has passed", async () => {
	const paused: Flow = { ...flow, scheduling: "paused", canPause: false, approvals: [], steps: [flow.steps[1]] };
	const render = (record: Flow) =>
		show({ snapshot: { ...snapshot, projects: ["blue"], flows: [record] }, call: noWork });
	render(paused);
	await page.screen.findByText("Scheduling paused");
	const complete = { ...paused, complete: true };
	render(complete);
	await page.screen.findByText("Completed");
	assert.ok(!page.screen.queryByText("Scheduling paused"));
	await page.user.click(page.screen.getByRole("tab", { name: "Overview" }));
	const summary = () => document.querySelector("[data-mm-flow]")?.textContent ?? "";
	assert.match(summary(), /Completed/);
	render(paused);
	await waitFor(() => assert.match(summary(), /Scheduling paused/));
	assert.doesNotMatch(summary(), /Completed/);
	assert.deepEqual(sent, []);
});

it("keeps the actual scope in approval review without repeating the goal and step", async () => {
	const step = {
		...flow.steps[0],
		description: [flow.title, flow.steps[0].title, "No network calls", "Two approval checks"].join("\n"),
	};
	show({ snapshot: { ...snapshot, flows: [{ ...flow, steps: [step, flow.steps[1]] }] } });
	await page.user.click(await page.screen.findByText("Awaiting approval · 1"));
	await page.user.click(await page.screen.findByRole("button", { name: "Approve" }));
	const dialog = await page.screen.findByRole("dialog");
	for (const phrase of [flow.title, step.title, "No network calls", "Two approval checks"])
		assert.equal(dialog.textContent?.split(phrase).length, 2, phrase);
	assert.deepEqual(sent, []);
});

it("shows why a new local commit needs approval and withdraws the old review on replacement", async () => {
	const reason = "The sum loses one yen for a large order.";
	const approval = {
		...flow.approvals[0],
		runId: "impl-test-2",
		rework: { attempt: 2, reason },
	};
	const render = (item: typeof approval) =>
		show({ snapshot: { ...snapshot, flows: [{ ...flow, approvals: [item] }] } });
	render(approval);
	await page.user.click(await page.screen.findByText("Awaiting approval · 1"));
	assert.ok(page.screen.queryByText(/Rework · Implementation attempt 2/));
	assert.ok(page.screen.queryByText(reason));
	await page.user.click(page.screen.getByRole("button", { name: "Approve" }));
	const dialog = within(await page.screen.findByRole("dialog"));
	assert.ok(dialog.getByText(/Rework · Implementation attempt 2/));
	assert.ok(dialog.getByText(reason));
	assert.ok(dialog.getByText("worktree-1"));
	assert.ok(dialog.getByText("Run node --test"));
	render({ ...approval, token: "replacement", rework: { attempt: 2, reason: "" } });
	await waitFor(() => assert.ok(!page.screen.queryByRole("dialog")));
	assert.equal(page.screen.queryByText(reason), null);
	assert.ok(page.screen.queryByText(/QC details are unavailable/));
	assert.deepEqual(sent, []);
});
