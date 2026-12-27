// The model response is irrelevant here. Bind each owner decision to a fresh
// view of one node and observe exactly what crosses the Roam boundary.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor, within } from "@testing-library/dom";
import { useState } from "react";
import { Inspector } from "../inspector.tsx";
import type { NodeInfo, NodeRequest } from "../node-api.ts";
import web from "../web.tsx";
import type { Flow } from "../wire.ts";
import type { WorkspaceCall } from "../workspace-api.ts";

const flow: Flow = {
	id: "build",
	project: "alpha",
	title: "Prepare invoices",
	revision: 2,
	generation: 4,
	scheduling: "running",
	canPause: true,
	canResume: false,
	approvals: [],
	steps: [
		{
			id: "step-1",
			title: "Read invoice",
			role: "implementer",
			status: "running",
			attempts: 1,
			qcRounds: 0,
			dependsOn: [],
		},
	],
};
const run = { runId: "impl-1", model: "faux-1", seat: "implementer", phase: "running", target: "token1" };
let page: PageStandIns;
let info: NodeInfo;
let requests: NodeRequest[];
let lost: boolean;
let stale: boolean;
let atDispatch: string;
let refresh: Promise<NodeInfo> | undefined;
const call = (async (op: string, i: NodeRequest) => {
	if (op === "node.info") return refresh ?? info;
	assert.equal(op, "node.act");
	requests.push(i);
	atDispatch = JSON.stringify(window.localStorage);
	if (lost) throw Error("Disconnected");
	return { requestId: i.requestId, status: stale ? "stale" : "accepted" };
}) as WorkspaceCall;
function show(revision = 2, project = flow.project) {
	page.render(
		<Inspector
			flow={{ ...flow, revision, project }}
			instance="owner"
			step={flow.steps[0]}
			call={call}
			close={() => {}}
		/>,
	);
}
const button = (name: string) => page.screen.findByRole("button", { name });
const click = async (name: string) => page.user.click(await button(name));
beforeEach(async () => {
	info = {
		description: "Check input",
		criteria: ["Preserve totals"],
		qcBudget: 3,
		activity: [],
		runs: [run],
		actions: ["steer", "followUp", "abort", "investigate"],
	};
	requests = [];
	lost = false;
	stale = false;
	refresh = undefined;
	page = await openInspectorPage();
});
function openInspectorPage(storage = {}, person = "anna") {
	return pageStandIns(
		{
			storage,
			as: { person: ids.person(person), name: person, owner: true },
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "micromanager.studio", facet: web }],
		},
		context,
	);
}
async function reloadInspector(person = "anna") {
	const storage = { ...window.localStorage };
	await page.close(context);
	page = await openInspectorPage(storage, person);
}
afterEach(async () => await page.close(context));
it("keeps the pending source visible in details until the integration request clears", async () => {
	const source = { ...flow.steps[0], status: "passed" };
	const step = {
		...source,
		id: "total",
		title: "Compute total",
		status: "ready",
		attempts: 0,
		dependsOn: [source.id],
	};
	const approval = {
		id: "join",
		action: "git.integrate",
		taskId: source.id,
		target: JSON.stringify([step.id, "workspace", "baseline", "branch"]),
		headSha: "commit",
		runId: "qc-1",
	};
	const render = (approvals: Flow["approvals"]) =>
		page.render(
			<Inspector
				flow={{ ...flow, steps: [source, step], approvals }}
				instance="owner"
				step={step}
				call={undefined}
				close={() => {}}
			/>,
		);
	render([approval]);
	const details = within(await page.screen.findByRole("dialog", { name: "Compute total" }));
	assert.ok(details.getByText("total · Awaiting integration approval"));
	assert.ok(details.getByText(/open Awaiting approval on the Task Graph/));
	assert.ok(details.getByText(/Integration source · 01 Read invoice/));
	render([]);
	await details.findByText("total · Ready");
	assert.equal(details.queryByText(/Integration source · 01 Read invoice/), null);
});

it("dismisses nested confirmation first and returns to the node on Escape, Back or close", async () => {
	function Node() {
		const [open, setOpen] = useState(false);
		return (
			<>
				<button type="button" onClick={() => setOpen(true)}>
					Open
				</button>
				{open && (
					<Inspector flow={flow} instance="owner" step={flow.steps[0]} call={call} close={() => setOpen(false)} />
				)}
			</>
		);
	}
	page.render(<Node />);
	const opener = await button("Open");
	const returned = async () => {
		// Back can restore focus one tick before the sheet unmounts. Check
		// both together and never ask assert to format a whole React DOM tree.
		await waitFor(
			() => {
				assert.ok(document.activeElement === opener);
				assert.ok(!page.screen.queryByRole("dialog"), "The inspector should have closed");
			},
			{ timeout: 2000 },
		);
	};
	await page.user.click(opener);
	const dialog = await page.screen.findByRole("dialog", { name: "Read invoice" });
	const input = await within(dialog).findByRole("textbox");
	await page.user.type(input, "Preserve decimals");
	await click("Stop this run");
	await page.screen.findByRole("dialog", { name: "Stop this run" });
	await page.user.keyboard("{Escape}");
	await page.screen.findByRole("dialog", { name: "Read invoice" });
	assert.ok(page.screen.getByDisplayValue("Preserve decimals") === input, "The original editor should remain mounted");
	await page.user.keyboard("{Escape}");
	await returned();

	page.behavior.setViewport(PHONE);
	await page.user.click(opener);
	await page.screen.findByDisplayValue("Preserve decimals");
	page.back();
	await returned();
	await page.user.click(opener);
	await click("Close details");
	await returned();
	assert.equal(requests.length, 0);
});
it("keeps unsent instructions and investigations separate when switching between two steps", async () => {
	const steps = [flow.steps[0], { ...flow.steps[0], id: "step-2", title: "Check tax" }];
	function Nodes() {
		const [step, select] = useState<(typeof steps)[number]>();
		return (
			<>
				{steps.map((item) => (
					<button type="button" key={item.id} onClick={() => select(item)}>
						{item.title}
					</button>
				))}
				{step && (
					<Inspector
						flow={{ ...flow, steps }}
						instance="owner"
						step={step}
						call={call}
						close={() => select(undefined)}
					/>
				)}
			</>
		);
	}
	page.render(<Nodes />);
	const enter = async (index: number) => {
		info = { ...info, runs: [{ ...run, runId: `impl-${index}`, target: `run-${index}` }] };
		await click(steps[index].title);
		return page.screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Instruction for this run" });
	};
	const leave = async () => {
		await click("Close details");
		await waitFor(() => assert.ok(!page.screen.queryByRole("dialog")), { timeout: 2000 });
	};
	const brief = () => page.screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Investigation brief" });
	await page.user.type(await enter(0), "請求額を{Enter}再確認");
	await click("Next turn");
	await click("Hold after next QC");
	await page.user.type(await brief(), "小数点の確認");
	await leave();
	const other = await enter(1);
	assert.equal(other.value, "");
	await page.user.type(other, "Check VAT");
	await click("Hold after next QC");
	assert.equal((await brief()).value, "");
	await page.user.type(await brief(), "Tax rate");
	await leave();
	assert.equal((await enter(0)).value, "請求額を\n再確認");
	assert.equal((await brief()).value, "小数点の確認");
	assert.equal(requests.length, 0);
	await click("Send instruction");
	await page.screen.findByText(/Accepted/);
	assert.equal(requests[0].action, "followUp");
	assert.equal(requests[0].taskId, "step-1");
	await leave();
	assert.equal((await enter(1)).value, "Check VAT");
	assert.equal((await brief()).value, "Tax rate");
	assert.equal(requests.length, 1);
});

it("keeps keyboard focus across a parallel step update without enabling stale actions", async () => {
	show();
	const input = await page.screen.findByRole("textbox");
	await page.user.type(input, "請求額");
	const check = Promise.withResolvers<NodeInfo>();
	refresh = check.promise;
	show(3);
	await page.screen.findByText("Checking step…");
	assert.ok(document.activeElement === input);
	assert.ok(((await button("Send instruction")) as HTMLButtonElement).disabled);
	await page.user.keyboard("を確認");
	check.resolve(info);
	await waitFor(() =>
		assert.ok(!(page.screen.getByRole("button", { name: "Send instruction" }) as HTMLButtonElement).disabled),
	);
	assert.ok(document.activeElement === input);
	assert.equal((input as HTMLTextAreaElement).value, "請求額を確認");
	assert.equal(requests.length, 0);
});
it("sends a follow-up once to this session, even if the transport loses the receipt", async () => {
	lost = true;
	show();
	const input = await page.screen.findByRole("textbox");
	await page.user.type(input, "Keep leading zeroes");
	await click("Next turn");
	await click("Send instruction");
	await page.screen.findByText(/Delivery is uncertain/);
	assert.equal(requests.length, 1);
	assert.deepEqual(requests[0], {
		requestId: requests[0].requestId,
		action: "followUp",
		text: "Keep leading zeroes",
		target: "token1",
		taskId: "step-1",
		project: "alpha",
		workflowId: "build",
		revision: 2,
		generation: 4,
	});
	assert.equal(((await button("Send instruction")) as HTMLButtonElement).disabled, true);
	show(3);
	await page.screen.findByDisplayValue("Keep leading zeroes");
	assert.equal(requests.length, 1);
	await click("I checked the history");
	lost = false;
	await click("Send instruction");
	assert.equal(requests.length, 2);
	assert.equal(requests[1].requestId, requests[0].requestId);
	assert.equal(requests[1].revision, 3);
	await page.user.type(await page.screen.findByRole("textbox"), "Use currency code");
	await click("Send instruction");
	assert.notEqual(requests[2].requestId, requests[0].requestId);
});
it("does not move a draft or an abort confirmation to a new run", async () => {
	show();
	await page.user.type(await page.screen.findByRole("textbox"), "Keep the draft");
	await click("Stop this run");
	await page.screen.findByRole("dialog", { name: "Stop this run" });
	info = { ...info, runs: [{ ...run, runId: "impl-2", target: "token2" }] };
	show(3);
	await waitFor(() => assert.ok(!page.screen.queryByRole("dialog", { name: "Stop this run" })));
	await page.screen.findByRole("dialog", { name: "Read invoice" });
	const warning = await page.screen.findByRole("alert");
	within(warning).getByText("Keep the draft");
	assert.ok(!page.screen.queryByRole("textbox"));
	await click("Discard draft and refresh");
	assert.equal(((await page.screen.findByRole("textbox")) as HTMLTextAreaElement).value, "");
	assert.equal(requests.length, 0);
});
it("requires an explicit target when two sessions share a step", async () => {
	info = { ...info, runs: [run, { ...run, seat: "planner", target: "token2", runId: "plan-2" }] };
	show();
	await page.screen.findByText("Select a run");
	assert.ok(!page.screen.queryByRole("textbox"));
	assert.equal(document.querySelector("[data-mm-node=abort]"), null);
	assert.equal(requests.length, 0);
});
it("reserves the QC barrier only on confirmation and shows the resulting investigation", async () => {
	show();
	await click("Hold after next QC");
	await page.user.type(await page.screen.findByRole("textbox", { name: "Investigation brief" }), "Check VAT");
	await click("Review investigation");
	const dialog = within(await page.screen.findByRole("dialog", { name: "Hold after next QC" }));
	dialog.getByText("Check VAT");
	assert.equal(requests.length, 0);
	await page.user.click(dialog.getByRole("button", { name: "Hold after next QC" }));
	assert.equal(requests.length, 1);
	assert.equal(requests[0].action, "investigate");
	info = {
		...info,
		runs: [],
		actions: ["cancel"],
		amendment: { id: "a", status: "armed", instruction: "Check VAT", rationale: "Verify rounding", summary: "" },
	};
	show(3);
	await page.screen.findByText("Verify rounding");
	await click("Cancel investigation");
	const cancel = within(await page.screen.findByRole("dialog", { name: "Cancel investigation" }));
	await page.user.click(cancel.getByRole("button", { name: "Cancel investigation" }));
	assert.equal(requests[1].action, "cancel");
	assert.equal(requests[1].amendmentId, "a");
});
it("only offers decisions authorized for this reviewed QC, with evidence and files", async () => {
	info = {
		...info,
		runs: [
			{
				...run,
				target: undefined,
				runId: "qc-1",
				seat: "qc",
				phase: "sealed",
				verdict: "pass",
				summary: "File reviewed",
				files: ["bill.ts"],
			},
		],
		actions: ["accept_pass"],
		amendment: {
			id: "a",
			status: "activated",
			instruction: "Check VAT",
			rationale: "Verify rounding",
			summary: "Rounding is correct",
		},
	};
	show();
	await page.screen.findByText("Rounding is correct");
	assert.equal(page.screen.queryByRole("button", { name: "Approve rework" }), null);
	assert.ok(!page.screen.queryByRole("textbox"));
	await page.user.click(page.screen.getByText(/QC · faux-1/));
	page.screen.getByText("bill.ts");
	await click("Accept QC pass");
	const dialog = within(await page.screen.findByRole("dialog", { name: "Accept QC pass" }));
	await page.user.click(dialog.getByRole("button", { name: "Accept QC pass" }));
	assert.equal(requests.length, 1);
	assert.equal(requests[0].action, "accept_pass");
	assert.equal(requests[0].amendmentId, "a");
});

it("stops asking for a reply as soon as the answer is queued", async () => {
	info = { ...info, runs: [], actions: [] };
	const display = (status: string) =>
		page.render(
			<Inspector flow={flow} instance="owner" step={{ ...flow.steps[0], status }} call={call} close={() => {}} />,
		);
	display("waiting");
	await page.screen.findByText(/Answer in the original conversation/);
	display("queued");
	await page.screen.findByText(/Answer recorded/);
	assert.equal(page.screen.queryByText(/Answer in the original conversation/), null);
	assert.equal(requests.length, 0);
});

it("reuses each unconfirmed request ID after another instruction was sent in between", async () => {
	show();
	const input = await page.screen.findByRole("textbox");
	lost = true;
	await page.user.type(input, "Keep leading zeroes");
	await click("Send instruction");
	await click("I checked the history");
	await page.user.clear(input);
	await page.user.type(input, "Consider commas");
	lost = false;
	await click("Send instruction");
	await page.screen.findByText(/Accepted/);
	await page.user.type(input, "Keep leading zeroes");
	await click("Send instruction");
	assert.equal(requests.length, 3);
	assert.notEqual(requests[1].requestId, requests[0].requestId);
	assert.equal(requests[2].requestId, requests[0].requestId);
	await page.user.type(input, "Keep leading zeroes");
	await click("Send instruction");
	assert.notEqual(requests[3].requestId, requests[0].requestId);
});

it("suspends pending controls on a new activity state even at the same revision", async () => {
	show();
	await page.user.type(await page.screen.findByRole("textbox"), "Keep this draft");
	await click("Hold after next QC");
	await page.user.type(await page.screen.findByRole("textbox", { name: "Investigation brief" }), "Check again");
	const check = Promise.withResolvers<NodeInfo>();
	refresh = check.promise;
	page.render(
		<Inspector
			flow={flow}
			instance="owner"
			step={{ ...flow.steps[0], status: "queued", active: 0 }}
			call={call}
			close={() => {}}
		/>,
	);
	await page.screen.findByText(/Answer queued/);
	assert.ok(((await button("Send instruction")) as HTMLButtonElement).disabled);
	assert.equal(page.screen.queryByRole("button", { name: "Stop this run" }), null);
	check.resolve({ ...info, runs: [], actions: [] });
	await page.screen.findByText(/Answer recorded/);
	assert.equal(page.screen.queryByText(/This run changed/), null);
	page.screen.getByText("Keep this draft");
	page.screen.getByText("Check again");
	assert.equal(page.screen.queryByRole("button", { name: "Send instruction" }), null);
	assert.equal(page.screen.queryByRole("button", { name: "Review investigation" }), null);
	refresh = undefined;
	show();
	await page.screen.findByDisplayValue("Keep this draft");
	await page.screen.findByDisplayValue("Check again");
	assert.equal(requests.length, 0);
});

it("restores unsent run text and investigation only to their owner and project, never a submitted instruction", async () => {
	show();
	await page.user.type(await page.screen.findByRole("textbox"), "Preserve zeroes");
	await click("Next turn");
	await click("Hold after next QC");
	await page.user.type(await page.screen.findByRole("textbox", { name: "Investigation brief" }), "Review VAT");
	const saved = JSON.stringify(window.localStorage);
	assert.match(saved, /Preserve zeroes/);
	assert.match(saved, /Review VAT/);
	assert.doesNotMatch(saved, /Check input|Preserve totals|faux-1/);
	await reloadInspector("lea");
	show();
	await page.screen.findByRole("textbox", { name: "Instruction for this run" });
	assert.ok(!page.screen.queryByDisplayValue("Preserve zeroes"));
	assert.ok(!page.screen.queryByDisplayValue("Review VAT"));
	await reloadInspector();
	show(2, "beta");
	await page.screen.findByRole("textbox", { name: "Instruction for this run" });
	assert.ok(!page.screen.queryByDisplayValue("Preserve zeroes"));
	assert.ok(!page.screen.queryByDisplayValue("Review VAT"));
	await reloadInspector();
	show();
	await page.screen.findByDisplayValue("Preserve zeroes");
	await page.screen.findByDisplayValue("Review VAT");
	assert.equal(requests.length, 0);
	lost = true;
	await click("Send instruction");
	await page.screen.findByText(/Delivery is uncertain/);
	assert.equal(requests[0].action, "followUp");
	assert.doesNotMatch(atDispatch, /Preserve zeroes/);
	assert.match(atDispatch, /Review VAT/);
	await reloadInspector();
	show();
	await page.screen.findByDisplayValue("Review VAT");
	assert.ok(!page.screen.queryByDisplayValue("Preserve zeroes"));
	assert.ok(!page.screen.queryByText(/Delivery is uncertain/));
	lost = false;
	await click("Review investigation");
	const dialog = within(await page.screen.findByRole("dialog", { name: "Hold after next QC" }));
	await page.user.click(dialog.getByRole("button", { name: "Hold after next QC" }));
	await page.screen.findByText(/Accepted/);
	assert.doesNotMatch(atDispatch, /Review VAT/);
	await reloadInspector();
	show();
	await page.screen.findByRole("textbox", { name: "Instruction for this run" });
	await click("Hold after next QC");
	assert.equal(
		(await page.screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Investigation brief" })).value,
		"",
	);
	assert.equal(requests.length, 2);
});

it("does not retarget a restored instruction to another worker and honors discard after a reload", async () => {
	show();
	await page.user.type(await page.screen.findByRole("textbox"), "For the first worker");
	await reloadInspector();
	info = { ...info, runs: [{ ...run, runId: "impl-2", target: "token2" }] };
	show();
	const warning = await page.screen.findByRole("alert");
	within(warning).getByText("For the first worker");
	assert.ok(!page.screen.queryByRole("textbox"));
	await click("Discard draft and refresh");
	await reloadInspector();
	info = { ...info, runs: [run] };
	show();
	const input = await page.screen.findByRole<HTMLTextAreaElement>("textbox");
	assert.equal(input.value, "");
	await page.user.type(input, "For the new run");
	await click("Send instruction");
	await page.screen.findByText(/Accepted/);
	assert.doesNotMatch(atDispatch, /For the new run/);
	await reloadInspector();
	show();
	assert.equal((await page.screen.findByRole<HTMLTextAreaElement>("textbox")).value, "");
	assert.equal(requests.length, 1);
});

it("restores an instruction rejected before dispatch without moving it to the replacement worker", async () => {
	show();
	stale = true;
	await page.user.type(await page.screen.findByRole("textbox"), "Preserve the yen sign");
	await click("Next turn");
	await click("Send instruction");
	await page.screen.findByText(/workflow changed/);
	assert.doesNotMatch(atDispatch, /Preserve the yen sign/);
	await reloadInspector();
	info = { ...info, runs: [{ ...run, runId: "impl-2", target: "token2" }] };
	show(3);
	await page.screen.findByText("Preserve the yen sign");
	assert.equal(page.screen.queryByRole("textbox"), null);
	assert.equal(requests.length, 1);
	await reloadInspector();
	info = { ...info, runs: [run] };
	show(3);
	await page.screen.findByDisplayValue("Preserve the yen sign");
	stale = false;
	await click("Send instruction");
	await page.screen.findByText(/Accepted/);
	assert.equal(requests.at(-1)?.action, "followUp");
	await reloadInspector();
	show(3);
	await page.screen.findByRole("textbox");
	assert.equal(page.screen.queryByDisplayValue("Preserve the yen sign"), null);
	assert.equal(requests.length, 2);
});

it("does not persist a stale retry whose earlier acknowledgement was lost", async () => {
	show();
	lost = true;
	await page.user.type(await page.screen.findByRole("textbox"), "Check the date");
	await click("Send instruction");
	await click("I checked the history");
	lost = false;
	stale = true;
	await click("Send instruction");
	await page.screen.findByText(/workflow changed/);
	assert.equal(requests[0].requestId, requests[1].requestId);
	await reloadInspector();
	show(3);
	await page.screen.findByRole("textbox");
	assert.equal(page.screen.queryByDisplayValue("Check the date"), null);
});

it("retains an investigation refused at a stale revision without re-opening the confirmation", async () => {
	show();
	stale = true;
	await click("Hold after next QC");
	await page.user.type(
		await page.screen.findByRole("textbox", { name: "Investigation brief" }),
		"Inspect the decimals",
	);
	await click("Review investigation");
	const dialog = within(await page.screen.findByRole("dialog", { name: "Hold after next QC" }));
	await page.user.click(dialog.getByRole("button", { name: "Hold after next QC" }));
	await page.screen.findByText(/workflow changed/);
	await reloadInspector();
	show(3);
	await page.screen.findByDisplayValue("Inspect the decimals");
	assert.equal(page.screen.queryByRole("dialog", { name: "Hold after next QC" }), null);
	assert.equal(requests.length, 1);
});

it("keeps typing through a failed refresh while suspending dispatch until the run is verified", async () => {
	show();
	const input = await page.screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Instruction for this run" });
	await click("Hold after next QC");
	const question = await page.screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Investigation brief" });
	await page.user.type(question, "Check tax");
	await page.user.type(input, "金額");
	const outage = Promise.withResolvers<NodeInfo>();
	refresh = outage.promise;
	show(3);
	await page.screen.findByText("Checking step…");
	outage.reject(Error("offline"));
	await page.screen.findByText(/Checking the step again/);
	assert.ok(!page.screen.queryByRole("alert"));
	await page.screen.findByText(/Cannot verify the current step.*retry automatically/, {}, { timeout: 5500 });
	assert.ok(document.activeElement === input);
	assert.ok(question.isConnected);
	assert.equal(question.value, "Check tax");
	await page.user.keyboard("を再確認");
	assert.ok(((await button("Send instruction")) as HTMLButtonElement).disabled);
	assert.ok(((await button("Review investigation")) as HTMLButtonElement).disabled);
	assert.equal(page.screen.queryByRole("button", { name: "Stop this run" }), null);
	refresh = undefined;
	await click("Refresh details");
	await waitFor(() =>
		assert.ok(!(page.screen.getByRole("button", { name: "Send instruction" }) as HTMLButtonElement).disabled),
	);
	assert.equal(input.value, "金額を再確認");
	assert.equal(requests.length, 0);
});

it("can inspect and stop a concurrent planner without deleting or redirecting a worker draft", async () => {
	show();
	const input = await page.screen.findByRole<HTMLTextAreaElement>("textbox");
	await page.user.type(input, "Worker only");
	await click("Next turn");
	const planner = { ...run, seat: "planner", target: "token2", runId: "plan-2" };
	info = { ...info, runs: [run, planner] };
	show(3);
	const choose = async (name: string) => {
		await page.user.click(await page.screen.findByText("Run"));
		await page.user.click(await page.screen.findByRole("menuitemradio", { name }));
	};
	await choose("plan-2 · faux-1");
	await page.screen.findByText("Worker only");
	assert.equal(page.screen.queryByRole("textbox"), null);
	assert.equal(page.screen.queryByRole("button", { name: "Send instruction" }), null);
	await click("Stop this run");
	const dialog = within(await page.screen.findByRole("dialog", { name: "Stop this run" }));
	dialog.getByText(/plan-2/);
	await page.user.click(dialog.getByRole("button", { name: "Stop this run" }));
	await page.screen.findByText(/Accepted/);
	assert.equal(requests.length, 1);
	assert.equal(requests[0].action, "abort");
	assert.equal(requests[0].target, "token2");
	assert.match(atDispatch, /Worker only/);
	await choose("impl-1 · faux-1");
	await page.screen.findByDisplayValue("Worker only");
	await click("Send instruction");
	assert.equal(requests.length, 2);
	assert.equal(requests[1].action, "followUp");
	assert.equal(requests[1].target, "token1");
});

it("explains closing the last failed investigation without promising a retry", async () => {
	info = {
		...info,
		runs: [],
		actions: ["close_failed"],
		qcBudget: 1,
		amendment: {
			id: "a",
			status: "activated",
			instruction: "Review VAT",
			rationale: "Inspect",
			summary: "Failure confirmed",
		},
	};
	page.render(
		<Inspector
			flow={flow}
			instance="owner"
			step={{ ...flow.steps[0], status: "held", qcRounds: 1 }}
			call={call}
			close={() => {}}
		/>,
	);
	await click("Close without retry");
	const dialog = within(await page.screen.findByRole("dialog", { name: "Close without retry" }));
	dialog.getByText(/will not retry it or release dependent steps/);
	assert.ok(!page.screen.queryByText(/before increasing it/));
	assert.equal(requests.length, 0);
	await page.user.click(dialog.getByRole("button", { name: "Close without retry" }));
	assert.equal(requests[0].action, "close_failed");
});

it("shows changed paths and findings for the current QC without opening history on a phone", async () => {
	page.behavior.setViewport(PHONE);
	const qc = { runId: "qc-2", verdict: "pass", headSha: "b".repeat(40) };
	const step = { ...flow.steps[0], qc, status: "passed", attempts: 2, qcRounds: 2 };
	const matching = { ...qc, seat: "qc", phase: "sealed", model: "reviewer", summary: "Preserved decimals" };
	const old = { ...matching, runId: "qc-1", summary: "Outdated summary", files: ["old.ts"] };
	let revision = 2;
	const render = async (row: NodeInfo["runs"][number]) => {
		info = { ...info, description: `Review snapshot ${++revision}`, runs: [old, row], actions: [] };
		page.render(
			<Inspector
				flow={{ ...flow, revision, steps: [step] }}
				instance="owner"
				step={step}
				call={call}
				close={() => {}}
			/>,
		);
		await page.screen.findByText(info.description);
		return document.querySelector<HTMLElement>('[data-mm-node="results"]');
	};
	const results = await render({ ...matching, files: ["src/bill.ts"] });
	assert.ok(results);
	assert.ok(!results.closest("details:not([open])"));
	const view = within(results);
	view.getByText("Preserved decimals");
	view.getByText("Changed files");
	view.getByText("src/bill.ts");
	view.getByText(qc.headSha);
	assert.ok(!view.queryByText("old.ts"));
	assert.ok(!view.queryByText("Outdated summary"));
	assert.match((await render({ ...matching, files: [] }))?.textContent ?? "", /No files listed for this commit/);
	assert.match((await render(matching))?.textContent ?? "", /File list unavailable/);
	const files = [...Array.from({ length: 40 }, (_, i) => `unit-${i}.ts`), "…"];
	assert.match((await render({ ...matching, files }))?.textContent ?? "", /unit-39.ts.*Showing the first 40 files/);
	for (const patch of [
		{ headSha: "a".repeat(40) },
		{ runId: "qc-3" },
		{ verdict: "fail" },
		{ phase: "running" },
		{ seat: "implementer" },
	]) {
		assert.ok(!(await render({ ...matching, ...patch, files: ["other.ts"] })));
	}
	assert.deepEqual(requests, []);
	assert.deepEqual(page.errors, []);
});

it("confirms investigation of an existing failed review without promising another QC", async () => {
	const step = {
		...flow.steps[0],
		status: "needs_human",
		qcRounds: 1,
		qc: { verdict: "fail", headSha: "b".repeat(40), runId: "review" },
	};
	info = { ...info, actions: ["investigate"], runs: [] };
	page.render(
		<Inspector flow={{ ...flow, steps: [step] }} instance="owner" step={step} call={call} close={() => {}} />,
	);
	await click("Investigate QC result");
	await page.user.type(
		await page.screen.findByRole("textbox", { name: "Investigation brief" }),
		"Check missing fields",
	);
	await click("Review investigation");
	const dialog = within(await page.screen.findByRole("dialog", { name: "Investigate QC result" }));
	dialog.getByText(/Investigate the latest QC result/);
	assert.equal(requests.length, 0);
});

it("replaces investigation receipts with the current decision and explains paused rework before and after approval", async () => {
	page.behavior.setViewport(PHONE);
	show();
	await click("Hold after next QC");
	await page.user.type(await page.screen.findByRole("textbox", { name: "Investigation brief" }), "Check tax");
	await click("Review investigation");
	const request = within(await page.screen.findByRole("dialog", { name: "Hold after next QC" }));
	await page.user.click(request.getByRole("button", { name: "Hold after next QC" }));
	await page.screen.findByText(/Accepted/);
	const display = (revision: number, status: string, canResume: boolean, paused = true) => {
		const step = { ...flow.steps[0], status, qcRounds: 1, attempts: status === "running" ? 2 : 1 };
		page.render(
			<Inspector
				flow={{
					...flow,
					revision,
					scheduling: paused ? "paused" : "running",
					canResume,
					canPause: !paused,
					steps: [step],
				}}
				instance="owner"
				step={step}
				call={call}
				close={() => {}}
			/>,
		);
	};
	const amendment = {
		id: "check",
		status: "activated" as const,
		instruction: "Check tax",
		rationale: "",
		summary: "",
	};
	info = { ...info, runs: [], actions: [], amendment };
	display(3, "held", false);
	await page.screen.findByText("Investigation · Investigating");
	assert.ok(!page.screen.queryByText(/Hold after next QC · Accepted/));
	info = { ...info, actions: ["rework"], amendment: { ...amendment, summary: "Missing input" } };
	display(4, "held", true);
	await page.screen.findByText("Investigation · Decision needed");
	assert.ok(!page.screen.queryByText(/Investigating/));
	await click("Approve rework");
	const decision = within(await page.screen.findByRole("dialog", { name: "Approve rework" }));
	decision.getByText(/Close details.*Resume.*Task Graph/);
	assert.deepEqual(
		requests.map((r) => r.action),
		["investigate"],
	);
	const behind = Promise.withResolvers<NodeInfo>();
	refresh = behind.promise;
	await page.user.click(decision.getByRole("button", { name: "Approve rework" }));
	const hint = () => document.querySelector('[data-mm-node="resume-hint"]');
	await waitFor(() => assert.match(hint()?.textContent ?? "", /Close details.*Resume.*Task Graph/));
	behind.reject(Error("Task or schedule changed"));
	await page.screen.findByText(/Checking the step again/);
	assert.ok(!page.screen.queryByRole("alert"));
	assert.ok(!page.screen.queryByText(/Reconnecting/));
	assert.ok(hint());
	refresh = undefined;
	assert.ok(!page.screen.queryByText(/Decision needed/));
	assert.ok(!document.querySelector('[data-mm-node="rework"]'));
	await click("Dismiss");
	assert.ok(!document.querySelector('[data-mm-node="rework"]'));
	assert.ok(hint());
	info = { description: "Ready for rework", criteria: [], qcBudget: 3, activity: [], runs: [], actions: [] };
	display(5, "ready", false);
	await page.screen.findByText(/Resume is unavailable/);
	assert.doesNotMatch(hint()?.textContent ?? "", /select Resume/);
	display(6, "ready", true);
	await waitFor(() => assert.match(hint()?.textContent ?? "", /Close details.*Resume.*Task Graph/));
	display(7, "running", false, false);
	await waitFor(() => assert.ok(!hint()));
	assert.ok(!document.querySelector('[data-mm-node-receipt="accepted"]'));
	assert.deepEqual(
		requests.map((r) => r.action),
		["investigate", "rework"],
	);
});

it("withdraws a rework confirmation when scheduling pauses and requires a new decision", async () => {
	info = {
		...info,
		runs: [],
		actions: ["rework"],
		amendment: { id: "a", status: "activated", instruction: "Check tax", rationale: "", summary: "Missing input" },
	};
	const step = { ...flow.steps[0], status: "held" };
	const display = (f: Flow) =>
		page.render(<Inspector flow={f} instance="owner" step={step} call={call} close={() => {}} />);
	display(flow);
	await click("Approve rework");
	await page.screen.findByRole("dialog", { name: "Approve rework" });
	display({ ...flow, generation: 5, scheduling: "paused", canPause: false, canResume: true });
	await page.screen.findByText(/Nothing was sent.*choose the action again/);
	assert.ok(!page.screen.queryByRole("dialog", { name: "Approve rework" }));
	assert.equal(requests.length, 0);
	await click("Approve rework");
	const decision = within(await page.screen.findByRole("dialog", { name: "Approve rework" }));
	decision.getByText(/Close details.*Resume/);
	await page.user.click(decision.getByRole("button", { name: "Approve rework" }));
	await page.screen.findByText(/Accepted/);
	assert.deepEqual(
		requests.map((r) => [r.action, r.generation]),
		[["rework", 5]],
	);
});

it("does not offer a redundant resume when rework is approved with scheduling on", async () => {
	info = {
		...info,
		runs: [],
		actions: ["rework"],
		amendment: { id: "a", status: "activated", instruction: "Check tax", rationale: "", summary: "Missing input" },
	};
	page.render(
		<Inspector
			flow={flow}
			instance="owner"
			step={{ ...flow.steps[0], status: "held" }}
			call={call}
			close={() => {}}
		/>,
	);
	await click("Approve rework");
	const decision = within(await page.screen.findByRole("dialog", { name: "Approve rework" }));
	assert.ok(!decision.queryByText(/Resume/));
	await page.user.click(decision.getByRole("button", { name: "Approve rework" }));
	await page.screen.findByText(/Accepted/);
	assert.ok(!document.querySelector('[data-mm-node="resume-hint"]'));
	assert.deepEqual(
		requests.map((r) => r.action),
		["rework"],
	);
});
