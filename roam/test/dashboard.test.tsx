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
	await page.user.click(await page.screen.findByRole("button", { name: /Specify reports/ }));
	await page.screen.findByText("qc-1");
	assert.deepEqual(sent, []);
});

it("opens an exact review before sending and never submits an approval on cancel", async () => {
	show();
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
	await page.screen.findByText(/Only the Pi owner/);
	assert.equal(page.screen.queryByText(/Migrate reports/), null);
	assert.deepEqual(sent, []);
});

it("never treats a partial snapshot as empty or invites duplicate work", async () => {
	show({ snapshot: { ...snapshot, truncated: true, flows: [] } });
	await page.screen.findByText(/complete list/);
	assert.equal(page.screen.queryByText(/Start a workflow/), null);
});
