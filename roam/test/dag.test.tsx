// Exercise Pi's actual row controls, editor and owner confirmation in a phone viewport.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { PHONE } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { fireEvent, waitFor, within } from "@testing-library/dom";
import { DagEditor } from "../dag.tsx";
import type { DagInfo, Review, Revision } from "../dag-api.ts";
import type { Flow } from "../wire.ts";
import type { WorkspaceCall } from "../workspace-api.ts";

const flow: Flow = {
	project: "alpha",
	id: "run",
	revision: 2,
	generation: 3,
	scheduling: "paused",
	title: "Audit",
	canPause: false,
	canResume: true,
	steps: [],
	approvals: [],
};
const scope = { project: "alpha", workflowId: "run", revision: 2, generation: 3 };
const info: DagInfo = {
	tasks: [
		{ id: "step-1", title: "Import", after: [], locked: false },
		{ id: "step-2", title: "Verify", after: ["step-1"], locked: false },
		{ id: "step-3", title: "Setup", after: [], locked: true },
	],
	remaining: 3,
	barrier: false,
	retired: ["step-4"],
};
const preview: Review = {
	ticket: "review-1",
	enabled: false,
	revision: 3,
	reason: "Validate data",
	before: [],
	after: [
		{
			id: "step-5",
			title: "Audit inputs",
			description: "Exact scope from host",
			criteria: ["Check bad data"],
			after: ["step-1"],
		},
	],
};
let page: PageStandIns;
let changes: Revision[];
let applies: unknown[];
let closed: boolean;
let lost: boolean;
let atDispatch: string;
let delayed: Promise<{ revision: number; enabled: boolean }> | undefined;
const call = (async (op: string, input: unknown) => {
	if (op === "dag.info") {
		assert.deepEqual(input, scope);
		return info;
	}
	if (op === "dag.preview") {
		const { change, ...target } = input as typeof scope & { change: Revision };
		assert.deepEqual(target, scope);
		changes.push(change);
		return preview;
	}
	if (op === "dag.apply") {
		applies.push(input);
		atDispatch = JSON.stringify(window.localStorage);
		if (lost) throw Error("offline");
		return delayed ?? { enabled: false, revision: 3 };
	}
	assert.fail(op);
}) as WorkspaceCall;
function show(ja = false, patch: Partial<Flow> = {}, instance = "studio-1") {
	page.render(
		<DagEditor
			instance={instance}
			flow={{ ...flow, ...patch }}
			call={call}
			ja={ja}
			onClose={() => {
				closed = true;
			}}
		/>,
	);
}
function task(id: string) {
	const row = document.querySelector<HTMLElement>(`[data-mm-dag-id="${id}"]`);
	assert.ok(row);
	return within(row);
}
async function type(name: string, text: string) {
	const element = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-mm-dag="${name}"]`);
	assert.ok(element);
	await page.user.type(element, text);
}
async function edit() {
	show();
	await page.user.click(await page.screen.findByRole("button", { name: "Add step" }));
	await type("title", "Audit inputs");
	await type("requirements", "Read data");
	await type("constraints", "Offline");
	await type("nonGoals", "No publishing");
	await type("criteria", "Report errors{Enter}Reject bad data");
	await type("reason", "Validate data");
	const row = task("step-5");
	await page.user.click(row.getByText("Prerequisites · None"));
	await page.user.click(await row.findByRole("checkbox", { name: /Import/ }));
	await page.user.click(page.screen.getByRole("button", { name: "Preview changes" }));
	await page.screen.findByText("Exact scope from host");
}
beforeEach(async () => {
	changes = [];
	applies = [];
	closed = false;
	lost = false;
	delayed = undefined;
	page = await pageStandIns({ builtIns: ["things", "preferences"] }, context);
	page.behavior.setViewport(PHONE);
});
afterEach(async () => await page.close(context));

it("edits, previews and confirms only the immutable ticket for this revision", async () => {
	await edit();
	assert.deepEqual(changes[0].add[0], {
		id: "step-5",
		title: "Audit inputs",
		requirements: "Read data",
		constraints: "Offline",
		nonGoals: "No publishing",
		criteria: ["Report errors", "Reject bad data"],
		after: ["step-1"],
	});
	assert.equal(applies.length, 0);
	await page.user.click(page.screen.getByRole("button", { name: "Back to edit" }));
	assert.ok(page.screen.getByDisplayValue("Audit inputs"));
	await page.user.click(page.screen.getByRole("button", { name: "Preview changes" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Apply changes" }));
	await page.screen.findByText(/Saved revision 3.*paused/);
	assert.deepEqual(applies, [{ ...scope, ticket: preview.ticket }]);
	await page.user.click(page.screen.getByRole("button", { name: "Back to Task Graph" }));
	assert.ok(closed);
});

it("blocks cycles and dangling dependencies and requires consent before discarding edits", async () => {
	show(true);
	await page.screen.findByText("編集不可");
	assert.equal(task("step-3").queryByRole("button"), null);
	const first = task("step-1");
	await page.user.click(first.getByText("前提工程 · なし"));
	await page.user.click(await first.findByRole("checkbox", { name: /Verify/ }));
	await page.screen.findByText(/循環/);
	assert.ok((page.screen.getByRole("button", { name: "変更内容を確認" }) as HTMLButtonElement).disabled);
	await page.user.click(first.getByRole("button", { name: "削除" }));
	await page.screen.findByText(/step-2 の前提工程に削除予定/);
	await page.user.click(page.screen.getByRole("button", { name: "タスクグラフに戻る" }));
	const dialog = within(await page.screen.findByRole("dialog"));
	assert.equal(closed, false);
	await page.user.click(dialog.getByRole("button", { name: "破棄" }));
	await waitFor(() => assert.ok(closed));
	assert.deepEqual(changes, []);
	assert.deepEqual(applies, []);
});

async function revisit(patch: Partial<Flow> = {}) {
	page.render(<div>Another app</div>);
	await page.screen.findByText("Another app");
	show(false, patch);
}

async function expectCopy() {
	const text = await page.screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Copy of your edits" });
	assert.ok(text.readOnly && !text.disabled);
	for (const field of [
		"Validate data",
		"Audit inputs",
		"Read data",
		"Offline",
		"No publishing",
		"Report errors",
		"Reject bad data",
		"step-1",
	])
		assert.ok(text.value.includes(field), field);
	assert.equal(page.screen.queryByRole("button", { name: "Apply changes" }), null);
	assert.equal(page.screen.queryByRole("button", { name: "Preview changes" }), null);
}

it("withdraws the preview but keeps a readable draft when scheduling changes", async () => {
	await edit();
	show(false, { generation: 4 });
	await page.screen.findByText(/schedule changed/);
	await expectCopy();
	await revisit({ generation: 4 });
	await expectCopy();
	assert.equal(page.screen.queryByRole("button", { name: "Apply changes" }), null);
	assert.equal(applies.length, 0);
});

it("does not offer another apply after a lost receipt", async () => {
	await edit();
	lost = true;
	await page.user.click(page.screen.getByRole("button", { name: "Apply changes" }));
	await page.screen.findByText(/Save not confirmed/);
	await expectCopy();
	await page.user.click(page.screen.getByRole("button", { name: "Back to Task Graph" }));
	assert.ok(closed);
	await revisit({ revision: 3 });
	await page.screen.findByText(/Save not confirmed/);
	await expectCopy();
	assert.equal(page.screen.queryByRole("button", { name: "Apply changes" }), null);
	assert.equal(applies.length, 1);
	await page.user.click(page.screen.getByRole("button", { name: "Discard copy" }));
	const dialog = within(await page.screen.findByRole("dialog"));
	await page.user.click(dialog.getByRole("button", { name: "Discard" }));
	await revisit();
	await page.screen.findByRole("button", { name: "Add step" });
	assert.equal(page.screen.queryByDisplayValue("Audit inputs"), null);
	assert.equal(applies.length, 1);
});

it("restores the same draft on an app switch and never restores an approval ticket", async () => {
	show();
	await page.screen.findByRole("button", { name: "Add step" });
	await page.user.click(task("step-2").getByRole("button", { name: "Remove" }));
	await type("reason", "Revise");
	await page.user.click(page.screen.getByRole("button", { name: "Preview changes" }));
	await page.screen.findByRole("button", { name: "Apply changes" });
	page.render(<div>Another app</div>);
	await page.screen.findByText("Another app");
	show();
	await page.screen.findByRole("button", { name: "Restore" });
	assert.equal(page.screen.getByRole("textbox", { name: "Reason for change" }).textContent, "Revise");
	assert.equal(page.screen.queryByRole("button", { name: "Apply changes" }), null);
	assert.equal(applies.length, 0);
	page.render(<div>Another app</div>);
	await page.screen.findByText("Another app");
	show(false, {}, "studio-2");
	await page.screen.findByRole("button", { name: "Add step" });
	assert.ok(!page.screen.queryByRole("button", { name: "Restore" }));
});

it("survives a switch during Apply without opening another editor or resending", async () => {
	const pending = Promise.withResolvers<{ revision: number; enabled: boolean }>();
	delayed = pending.promise;
	await edit();
	await page.user.click(page.screen.getByRole("button", { name: "Apply changes" }));
	await revisit({ revision: 3 });
	await page.screen.findByText("Saving changes…");
	assert.equal(page.screen.queryByRole("button", { name: "Add step" }), null);
	assert.equal(page.screen.queryByRole("button", { name: "Apply changes" }), null);
	pending.resolve({ revision: 3, enabled: false });
	await page.screen.findByText(/Saved revision 3.*paused/);
	assert.equal(page.screen.queryByRole("textbox"), null);
	assert.equal(applies.length, 1);
});

async function reloadEditor(patch: Partial<Flow> = {}, instance = "studio-1") {
	const storage = { ...window.localStorage };
	await page.close(context);
	page = await pageStandIns({ builtIns: ["things", "preferences"], storage }, context);
	show(false, patch, instance);
}
it("restores only the edited DAG fields into the current plan after reload and retires them before Apply", async () => {
	await edit();
	const saved = JSON.stringify(window.localStorage);
	assert.match(saved, /Audit inputs/);
	assert.match(saved, /Validate data/);
	assert.doesNotMatch(saved, /Import|Verify|Setup|review-1|Exact scope from host/);
	await reloadEditor();
	await page.screen.findByDisplayValue("Audit inputs");
	assert.ok(page.screen.getByDisplayValue("Validate data"));
	assert.ok(page.screen.getByText("Import", { exact: false }));
	assert.equal(changes.length, 1);
	assert.equal(applies.length, 0);
	assert.ok(!page.screen.queryByRole("button", { name: "Apply changes" }));
	await page.user.click(page.screen.getByRole("button", { name: "Preview changes" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Apply changes" }));
	await page.screen.findByText(/Saved revision 3/);
	assert.deepEqual(changes[1], changes[0]);
	assert.doesNotMatch(atDispatch, /Audit inputs|Validate data/);
	await reloadEditor();
	await page.screen.findByRole("button", { name: "Add step" });
	assert.ok(!page.screen.queryByDisplayValue("Audit inputs"));
	assert.ok(!page.screen.queryByDisplayValue("Validate data"));
	assert.equal(applies.length, 1);
});

it("keeps a stale device draft read-only, isolates Studio instances and forgets discarded edits", async () => {
	await edit();
	await reloadEditor({}, "studio-2");
	await page.screen.findByRole("button", { name: "Add step" });
	assert.ok(!page.screen.queryByDisplayValue("Validate data"));
	await reloadEditor({ generation: 4 });
	await page.screen.findByText(/schedule changed/);
	await expectCopy();
	await page.user.click(page.screen.getByRole("button", { name: "Discard copy" }));
	const dialog = within(await page.screen.findByRole("dialog"));
	await page.user.click(dialog.getByRole("button", { name: "Discard" }));
	await reloadEditor();
	await page.screen.findByRole("button", { name: "Add step" });
	assert.ok(!page.screen.queryByDisplayValue("Validate data"));
	assert.equal(changes.length, 1);
	assert.equal(applies.length, 0);
});

it("a review cannot retire newer words typed in another pane", async () => {
	page.render(
		["left", "right"].map((pane) => (
			<section key={pane} aria-label={pane}>
				<DagEditor instance="studio-1" flow={flow} call={call} ja={false} onClose={() => {}} />
			</section>
		)),
	);
	const left = within(await page.screen.findByRole("region", { name: "left" }));
	const right = within(await page.screen.findByRole("region", { name: "right" }));
	await left.findByRole("button", { name: "Add step" });
	await page.user.click(task("step-2").getByRole("button", { name: "Remove" }));
	await page.user.type(left.getByRole("textbox", { name: "Reason for change" }), "Revise");
	await page.user.click(left.getByRole("button", { name: "Preview changes" }));
	await left.findByRole("button", { name: "Apply changes" });
	await page.user.type(right.getByRole("textbox", { name: "Reason for change" }), " again");
	assert.ok(!left.queryByRole("button", { name: "Apply changes" }));
	await reloadEditor();
	await page.screen.findByDisplayValue("Revise again");
	assert.equal(applies.length, 0);
});

it("withdraws discard consent when another pane edits the same graph", async () => {
	page.render(
		["first", "second"].map((pane) => (
			<section key={pane} aria-label={pane}>
				<DagEditor
					instance="studio-1"
					flow={flow}
					call={call}
					ja={false}
					onClose={() => {
						closed = true;
					}}
				/>
			</section>
		)),
	);
	const left = within(await page.screen.findByRole("region", { name: "first" }));
	const right = within(await page.screen.findByRole("region", { name: "second" }));
	const reason = await right.findByRole("textbox", { name: "Reason for change" });
	await page.user.type(reason, "Original");
	await page.user.click(left.getByRole("button", { name: "Back to Task Graph" }));
	await page.screen.findByRole("dialog", { name: "Discard unsaved edits?" });
	// A second view's edit can arrive while its sibling shows the confirmation.
	fireEvent.input(reason, { target: { value: "Revised" } });
	await waitFor(() => assert.ok(!page.screen.queryByRole("dialog")));
	assert.ok(!closed);
	await reloadEditor();
	await page.screen.findByDisplayValue("Revised");
	assert.equal(applies.length, 0);
});

it("drops the original revision when all draft edits were undone before switching away", async () => {
	show();
	await page.screen.findByRole("button", { name: "Add step" });
	await page.user.click(task("step-2").getByRole("button", { name: "Remove" }));
	await page.user.click(task("step-2").getByRole("button", { name: "Restore" }));
	page.render(<div>Another app</div>);
	await page.screen.findByText("Another app");
	const calls: unknown[] = [];
	const read = (async (op: string, input: unknown) => {
		calls.push([op, input]);
		return info;
	}) as WorkspaceCall;
	page.render(
		<DagEditor instance="studio-1" flow={{ ...flow, revision: 3 }} call={read} ja={false} onClose={() => {}} />,
	);
	await page.screen.findByRole("button", { name: "Add step" });
	assert.ok(calls.length > 0);
	for (const request of calls) assert.deepEqual(request, ["dag.info", { ...scope, revision: 3 }]);
	assert.equal(page.screen.queryByRole("textbox", { name: "Copy of your edits" }), null);
});
