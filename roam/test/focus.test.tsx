import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { fireEvent, waitFor } from "@testing-library/dom";
import type { Row } from "../activity.ts";
import { Dependencies } from "../dependencies.tsx";
import web from "../web.tsx";
import type { Step } from "../wire.ts";

function step(id: string, status: string, active = 0): Step {
	return { id, title: id, role: "implementer", status, active, attempts: 0, qcRounds: 0, dependsOn: [] };
}

const build = step("build", "running", 1);
const check = { ...step("check", "awaiting_qc", 1), role: "qc", dependsOn: ["finished"] };
const inactive = [
	step("idle", "ready"),
	step("finished", "done"),
	step("blocked", "blocked"),
	step("pending", "awaiting_qc"),
	// A stale active count must not make a paused or approval-bound step a target.
	step("held", "held", 1),
	step("answer", "waiting", 1),
	step("permission", "running", 1),
];

let page: PageStandIns;
let opened: string[];
beforeEach(async () => {
	opened = [];
	page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "micromanager.studio", facet: web }],
		},
		context,
	);
});
afterEach(() => page.close(context));

function show(steps: Step[], activity: Row[] = []) {
	page.render(
		<>
			<input aria-label="Outside graph" />
			<Dependencies
				steps={steps}
				activity={activity}
				approvals={[{ taskId: "permission" }]}
				onOpen={(s) => opened.push(s.id)}
			/>
		</>,
	);
}

function element(selector: string) {
	const found = document.querySelector<HTMLElement>(selector);
	assert.ok(found, selector);
	return found;
}
const graph = () => element("[data-mm-graph]");
const expectFocus = (id?: string) => waitFor(() => assert.equal(graph().dataset.focus, id));
const control = (name: string) => element(`[data-mm-focus="${name}"]`);

it("cycles through live steps in graph order, including active QC, without opening the inspector", async () => {
	// Check appears first in the snapshot but follows finished in the graph.
	show([check, ...inactive, build]);
	await expectFocus();
	assert.equal(graph().tabIndex, 0);
	assert.equal(graph().contains(document.activeElement), false);
	assert.equal(control("fit").tagName, "BUTTON");
	graph().focus();
	await page.user.keyboard("{ArrowRight}");
	await expectFocus("build");
	await page.user.keyboard("{ArrowRight}");
	await expectFocus("check");
	await page.user.keyboard("{ArrowRight}");
	await expectFocus("build");
	await page.user.keyboard("{ArrowLeft}");
	await expectFocus("check");
	await page.user.keyboard("{Escape}");
	await expectFocus();
	assert.deepEqual(opened, []);
});

it("supports the graph controls and leaves keyboard events outside the graph alone", async () => {
	show([build, step("docs", "running", 1)]);
	await expectFocus();
	await page.user.click(control("next"));
	await expectFocus("build");
	await page.user.click(control("previous"));
	await expectFocus("docs");
	const input = page.screen.getByRole<HTMLInputElement>("textbox");
	await page.user.type(input, "ab{ArrowLeft}c{Escape}");
	assert.equal(input.value, "acb");
	await expectFocus("docs");
	await page.user.click(control("fit"));
	await expectFocus();
	const button = element('[data-mm-step="docs"] button');
	button.focus();
	await page.user.keyboard("{ArrowLeft}");
	await expectFocus("docs");
	button.focus();
	await page.user.keyboard("{Escape}");
	await expectFocus();
	assert.deepEqual(opened, []);
	button.focus();
	await page.user.keyboard("{Enter}");
	assert.deepEqual(opened, ["docs"]);
});

it("keeps the live step by ID across updates and returns to overview when work stops", async () => {
	const row = { taskId: "review", runId: "qc-1", seat: "qc", model: "test", live: true, entries: [] };
	const review = step("review", "awaiting_qc");
	show([review, build], [row]);
	await expectFocus();
	graph().focus();
	await page.user.keyboard("{ArrowRight}");
	await expectFocus("review");
	show([build, { ...review, title: "Checking tests" }], [row]);
	await page.screen.findByText("Checking tests");
	await expectFocus("review");
	// Losing the current run must not silently switch the view to another worker.
	show([build, review], [{ ...row, live: false }]);
	await expectFocus();
	await page.user.click(control("next"));
	await expectFocus("build");
	show([review, step("build", "done")]);
	await expectFocus();
	assert.equal(document.querySelector("[data-mm-focus=next]"), null);
	assert.equal(document.querySelector("[data-mm-focus=previous]"), null);
	assert.equal(control("fit").tagName, "BUTTON");
	graph().focus();
	for (const key of ["ArrowLeft", "ArrowRight"]) assert.equal(fireEvent.keyDown(graph(), { key }), true);
	await expectFocus();
	show([{ ...build, title: "Working again" }]);
	await page.screen.findByText("Working again");
	await expectFocus();
	await page.user.click(control("next"));
	await expectFocus("build");
	assert.deepEqual(opened, []);
});
