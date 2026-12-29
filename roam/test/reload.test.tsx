import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { fireEvent, waitFor } from "@testing-library/dom";
import { useState } from "react";
import { Discussion } from "../discussion.tsx";
import { goalPart } from "../draft-state.ts";
import { Goal } from "../goal.tsx";
import { activity, expectsEvidence, Tracker } from "../launch.tsx";
import type { Origin } from "../return-link.ts";
import type { GoalInput, WorkspaceCall } from "../workspace-api.ts";

function visit(storage: Record<string, string> = {}, name = "amy") {
	return pageStandIns(
		{
			as: { name, person: ids.person(name), owner: true },
			builtIns: ["things", "preferences"],
			storage,
		},
		context,
	);
}

const chat = { workspace: "project", session: "coding", conversation: "a" };
const text = "  調査の続き\n明細を修正する  ";
type Destination = { instance?: string; project?: string; origin?: Origin; sheet?: boolean };
const targets: [Destination, string][] = [
	[{ origin: chat }, text],
	[{ origin: { ...chat, conversation: "b" } }, "conversation"],
	[{ origin: { ...chat, session: "different" } }, "session"],
	[{ origin: { ...chat, workspace: "other" } }, "workspace"],
	[{ origin: chat, project: "bravo" }, "project"],
	[{ origin: chat, project: "" }, "all projects"],
	[{ origin: chat, instance: "other" }, "other Studio"],
	[{}, "independent editor"],
];
function Scene({
	instance = "studio",
	project = "alpha",
	origin,
	sheet,
	call,
	withEvidence = false,
	withRoute = false,
}: Destination & { call: WorkspaceCall; withEvidence?: boolean; withRoute?: boolean }) {
	const [id] = usePageSlot(activity);
	const [attached, attach] = useState(withEvidence);
	const [expected, expect] = usePageSlot(expectsEvidence, goalPart(instance, project, origin));
	return (
		<>
			{id && <Tracker id={id} instance={instance} call={call} />}
			<Goal
				key={JSON.stringify([instance, project, origin, sheet])}
				ja={false}
				project={project}
				instance={instance}
				call={call}
				surface={sheet ? "sheet" : origin && !withRoute ? "inline" : "workspace"}
				replyTo={origin}
				evidence={
					attached
						? { project, query: "private query", routing: "route", evidenceDigest: "private digest", count: 1 }
						: undefined
				}
				expectsEvidence={expected}
				detach={() => {
					attach(false);
					expect(false);
				}}
			/>
		</>
	);
}

it("restores only the owner's exact unsent draft after a cold page load and retires it before dispatch", async () => {
	let page = await visit();
	const writes: string[] = [];
	const reads: string[] = [];
	let storedAtDispatch = "";
	const call = (async (op: string, input: { requestId: string }) => {
		switch (op) {
			case "goal.context":
				return { autoStart: true, routing: "route", version: "one" };
			case "knowledge.list":
				return { revision: "now" };
			case "knowledge.preview":
				return { memoryDigest: "digest", hints: [] };
			case "goal.submit":
				writes.push(input.requestId);
				storedAtDispatch = JSON.stringify(window.localStorage);
				throw Error("Lost acknowledgement");
			case "goal.status":
				reads.push(input.requestId);
				return {
					phase: "complete",
					results: [{ project: "alpha", workflowId: "job", started: true, existing: false }],
				};
			default:
				throw Error(op);
		}
	}) as WorkspaceCall;
	const field = async (to: Destination, expected: string) => {
		const stamp = JSON.stringify(to);
		page.render(
			<div data-target={stamp}>
				<Scene {...to} call={call} />
			</div>,
		);
		await waitFor(() => assert.equal(document.querySelector("[data-target]")?.getAttribute("data-target"), stamp));
		const input = (await page.screen.findByRole("textbox")) as HTMLTextAreaElement;
		await waitFor(() => assert.equal(input.value, expected), { timeout: 1800 });
		return input;
	};
	const reload = async (person = "amy") => {
		const storage = { ...window.localStorage };
		await page.close(context);
		page = await visit(storage, person);
	};
	try {
		for (const [to, value] of targets) fireEvent.change(await field(to, ""), { target: { value } });
		await reload("bob");
		await field({ origin: chat }, "");
		await reload();
		for (const [to, value] of targets) await field(to, value);
		await field({ origin: chat, sheet: true }, text);
		assert.deepEqual(writes, []);
		const button = await page.screen.findByRole("button", { name: "Plan and run" });
		await waitFor(() => assert.equal(button.hasAttribute("disabled"), false), { timeout: 4000 });
		await page.user.click(button);
		assert.equal(writes.length, 1);
		assert.ok(!storedAtDispatch.includes("明細を修正"));
		await reload();
		await field({ origin: chat }, "");
		await page.screen.findByRole("button", { name: "Open Task Graph" }, { timeout: 4000 });
		await page.user.click(page.screen.getByRole("button", { name: "Dismiss" }));
		assert.deepEqual(reads, writes);
		assert.equal(writes.length, 1);
		await reload();
		await field({ origin: chat }, "");
		for (const [to, value] of targets.slice(1)) await field(to, value);
		const other = await field({ origin: chat, project: "bravo" }, "project");
		fireEvent.change(other, { target: { value: "" } });
		await reload();
		await field({ origin: chat, project: "bravo" }, "");
		assert.equal(writes.length, 1);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("keeps only the changed review fields for one receipt and erases them before the run", async () => {
	let page = await visit();
	let phase = "review";
	const starts: { title: string; updates: boolean }[] = [];
	const receipt = "review-id";
	const ticket = "never-store-this-ticket";
	const step = {
		title: "Original title",
		requirements: "Private model words",
		constraints: "Local",
		nonGoals: "Deploy",
		after: [],
		criteria: ["test", "review"],
	};
	const call = (async (op: string, input: { steps: { title: string }[][]; homeUpdates: boolean }) => {
		if (op === "goal.context") return {};
		if (op === "goal.start") {
			assert.ok(!JSON.stringify(window.localStorage).includes("Edited title"));
			starts.push({ title: input.steps[0][0].title, updates: input.homeUpdates });
			if (starts.length === 1) throw new Error("Disconnected before the host received the launch");
			phase = "complete";
			return { phase: "starting" };
		}
		assert.equal(op, "goal.status");
		return phase === "complete"
			? { phase, results: [{ project: "alpha", workflowId: "workflow", started: true, existing: false }] }
			: {
					phase,
					ticket,
					updatesHome: "Luna",
					tasks: [{ project: "alpha", goal: "Plan", steps: [step] }],
					message: "Ready",
				};
	}) as WorkspaceCall;
	function Start() {
		const [, launch] = usePageSlot(activity);
		return (
			<button type="button" onClick={() => launch(receipt)}>
				Show review
			</button>
		);
	}
	try {
		page.render(
			<>
				<Start />
				<Scene call={call} />
			</>,
		);
		await page.user.click(await page.screen.findByRole("button", { name: "Show review" }));
		const field = await page.screen.findByRole("textbox", { name: "Step title" }, { timeout: 4000 });
		fireEvent.change(field, { target: { value: "Edited title" } });
		const storage = { ...window.localStorage };
		assert.ok(!JSON.stringify(storage).includes(ticket));
		assert.ok(!JSON.stringify(storage).includes(step.requirements));
		await page.close(context);
		page = await visit(storage);
		page.render(<Scene call={call} />);
		await page.screen.findByDisplayValue("Edited title", {}, { timeout: 4000 });
		assert.deepEqual(starts, []);
		await page.user.click(page.screen.getByRole("checkbox", { name: /chat updates/ }));
		await page.user.click(page.screen.getByRole("button", { name: "Run Task Graph" }));
		await page.screen.findByRole("button", { name: "Run Task Graph" }, { timeout: 4000 });
		const expected = { title: "Edited title", updates: false };
		assert.deepEqual(starts, [expected]);
		assert.equal(
			(page.screen.getByRole("textbox", { name: "Step title" }) as HTMLInputElement).value,
			expected.title,
		);
		page.screen.getByRole("checkbox", { name: /chat updates/, checked: false });
		page.screen.getByText(/still waiting for review/);
		assert.ok(!JSON.stringify(window.localStorage).includes("Edited title"));
		assert.ok(!JSON.stringify(window.localStorage).includes(ticket));
		fireEvent.change(page.screen.getByRole("textbox", { name: "Step title" }), { target: { value: "Final title" } });
		page.screen.getByRole("checkbox", { name: /chat updates/, checked: false });
		await page.user.click(page.screen.getByRole("button", { name: "Run Task Graph" }));
		await page.screen.findByRole("button", { name: "Open Task Graph" }, { timeout: 4000 });
		assert.deepEqual(starts, [expected, { ...expected, title: "Final title" }]);
		assert.ok(!JSON.stringify(window.localStorage).includes("Final title"));
		assert.ok(!JSON.stringify(window.localStorage).includes("Edited title"));
	} finally {
		await page.close(context);
	}
});

it("warns on storage refusal without losing the open draft or launching a goal", async () => {
	const page = await visit();
	const proto = Object.getPrototypeOf(window.localStorage);
	const original = proto.setItem;
	try {
		page.render(<Scene call={(async () => ({})) as WorkspaceCall} project="" />);
		const field = (await page.screen.findByRole("textbox")) as HTMLTextAreaElement;
		fireEvent.change(field, { target: { value: "Saved first" } });
		await waitFor(() => assert.ok(JSON.stringify(window.localStorage).includes("Saved first")));
		proto.setItem = () => {
			throw new Error("unavailable");
		};
		fireEvent.change(field, { target: { value: "Still visible" } });
		await waitFor(() => assert.match(document.body.textContent, /won’t survive a reload/));
		assert.equal(field.value, "Still visible");
		proto.setItem = original;
		fireEvent.change(field, { target: { value: "Now saved" } });
		await waitFor(() => assert.ok(!page.screen.queryByText(/won’t survive a reload/)));
		assert.ok(JSON.stringify(window.localStorage).includes("Now saved"));
	} finally {
		proto.setItem = original;
		await page.close(context);
	}
});

it("restores a Home question only to its original recipient and polls once without reviving the sent draft", async () => {
	let page = await visit();
	const ops: string[] = [];
	const call = (async (op: string, input: { text?: string }) => {
		ops.push(op);
		if (op === "home.ask") {
			assert.equal(input.text, "Which risks?");
			assert.ok(!JSON.stringify(window.localStorage).includes("Which risks?"));
			return { status: "pending" };
		}
		assert.equal(op, "home.advice");
		return { status: "answered", message: "Review the report.", recommend: "none" };
	}) as WorkspaceCall;
	const show = async (planner: string, expected: string) => {
		const card = {
			id: "post",
			key: "key",
			kind: "permission" as const,
			question: "OK?",
			advice: "",
			planner,
			options: [],
		};
		const frame = {
			project: "site",
			workflowId: "alpha",
			revision: 1,
			generation: 0,
			title: "task",
			enabled: true,
			complete: false,
			total: 1,
			passed: 0,
			running: 0,
			cards: [card],
			truncated: false,
		};
		page.render(
			<Discussion
				instance="studio"
				call={call}
				binding="target"
				frame={frame}
				card={card}
				ja={false}
				disabled={false}
			/>,
		);
		await page.user.click(await page.screen.findByRole("button", { name: "Ask Home" }));
		const el = (await page.screen.findByRole("textbox", { name: "Ask Home" })) as HTMLTextAreaElement;
		assert.equal(el.value, expected);
		return el;
	};
	const reload = async () => {
		const saved = { ...window.localStorage };
		await page.close(context);
		page = await visit(saved);
	};
	try {
		fireEvent.change(await show("Home", ""), { target: { value: "Which risks?" } });
		await reload();
		await show("another", "");
		await reload();
		await show("Home", "Which risks?");
		assert.deepEqual(ops, []);
		await page.user.click(page.screen.getByRole("button", { name: "Send question" }));
		await waitFor(() => assert.match(document.body.textContent, /Review the report/), { timeout: 5500 });
		assert.deepEqual(ops, ["home.ask", "home.advice"]);
		await reload();
		await show("Home", "");
		assert.deepEqual(ops, ["home.ask", "home.advice"]);
	} finally {
		await page.close(context);
	}
});

it("waits for the initial submission to settle across visits before polling the receipt", async () => {
	const page = await visit();
	const gate = Promise.withResolvers<void>();
	const writes: string[] = [];
	const reads: string[] = [];
	const call = (async (op: string, input: { requestId: string }) => {
		if (op === "goal.context") return { autoStart: true };
		if (op === "goal.submit") {
			writes.push(input.requestId);
			await gate.promise;
			throw Error("Lost acknowledgement");
		}
		assert.equal(op, "goal.status");
		reads.push(input.requestId);
		return { phase: "answer", message: "What should I build?" };
	}) as WorkspaceCall;
	try {
		const { screen, user } = page;
		page.render(<Scene project="" call={call} />);
		await user.type(await screen.findByRole("textbox"), "A new app");
		await user.click(await screen.findByRole("button", { name: "Plan and run" }));
		assert.equal(writes.length, 1);
		page.render(<Scene key="second" project="" call={call} />);
		await screen.findByText("Generating Task Graph…");
		await new Promise((resolve) => setTimeout(resolve, 750));
		assert.deepEqual(reads, []);
		assert.ok(screen.getByRole("textbox").hasAttribute("disabled"));
		gate.resolve();
		await screen.findByRole("button", { name: "Revise goal" }, { timeout: 4000 });
		assert.deepEqual(reads, writes);
		assert.equal(writes.length, 1);
		assert.deepEqual(page.errors, []);
	} finally {
		gate.resolve();
		await page.close(context);
	}
});

for (const variant of ["answer", "cancel", "discard", "recheck"]) {
	it(`restores the review requirement and update opt-out only to the revised goal (${variant})`, async () => {
		let page = await visit();
		const requests: GoalInput[] = [];
		const withEvidence = variant === "answer" || variant === "cancel";
		let reads = 0;
		const call = (async (op: string, input: (typeof requests)[number]) => {
			if (op === "knowledge.list") return { revision: "test" };
			if (op === "knowledge.preview") return { memoryDigest: "digest", hints: [] };
			if (op === "goal.context")
				return { autoStart: true, autoFollow: true, home: "Luna", planner: "Sol", routing: "route" };
			if (op === "goal.submit") {
				requests.push(input);
				return { phase: "planning" };
			}
			assert.equal(op, "goal.status");
			assert.equal(input.requestId, requests.at(-1)?.requestId);
			reads++;
			if (requests.length > 1) return { phase: "complete", results: [] };
			if (variant === "recheck" && reads === 1) return { phase: "failed" };
			if (variant !== "cancel" && variant !== "discard") return { phase: "answer", message: "What should I build?" };
			return {
				phase: "review",
				tasks: [
					{
						project: "alpha",
						goal: "Plan",
						steps: [
							{
								title: "Build",
								requirements: "Report",
								constraints: "Local",
								nonGoals: "Deploy",
								after: [],
								criteria: ["Offline", "Verified"],
							},
						],
					},
				],
				ticket: "only-on-this-page",
				message: "Ready",
				updatesHome: "Luna",
			};
		}) as WorkspaceCall;
		const click = async (name: string) =>
			page.user.click(await page.screen.findByRole("button", { name }, { timeout: 4000 }));
		const updates = () => page.screen.getByRole("checkbox", { name: /chat updates/ });
		const compose = () =>
			page.render(
				<Scene
					withRoute
					project="alpha"
					origin={chat}
					call={call}
					withEvidence={withEvidence && !requests.length}
				/>,
			);
		const checkEvidence = () => {
			const reminder = page.screen.queryByRole("button", { name: "Continue without evidence" });
			assert.equal(!!reminder, withEvidence);
			assert.equal(
				page.screen.getByRole("button", { name: "Generate Task Graph" }).hasAttribute("disabled"),
				withEvidence,
			);
			assert.ok(!page.screen.queryByText(/Attached evidence/));
		};
		try {
			compose();
			await page.user.type(await page.screen.findByRole("textbox"), "Build it");
			await page.user.click(await page.screen.findByRole("checkbox", { name: /Review Task Graph/ }));
			if (variant !== "cancel" && variant !== "discard") await page.user.click(updates());
			await waitFor(() =>
				assert.equal(
					page.screen.getByRole("button", { name: "Generate Task Graph" }).hasAttribute("disabled"),
					false,
				),
			);
			await click("Generate Task Graph");
			if (variant === "recheck") await click("Check again");
			if (variant === "cancel" || variant === "discard") {
				await page.screen.findByRole("button", { name: "Cancel" }, { timeout: 4000 });
				await page.user.click(updates());
				if (variant === "discard")
					await page.user.type(page.screen.getByRole("textbox", { name: "Step title" }), " my edits");
				await click("Cancel");
				if (variant === "discard") {
					await click("Discard edits");
					assert.doesNotMatch(JSON.stringify(window.localStorage), /my edits/);
				}
			} else await click("Revise goal");
			await page.screen.findByDisplayValue("Build it");
			assert.equal(requests.length, 1);
			assert.equal(requests[0].evidenceDigest, withEvidence ? "private digest" : undefined);
			await waitFor(checkEvidence);
			const storage = { ...window.localStorage };
			assert.doesNotMatch(JSON.stringify(storage), /private query|private digest/);
			await page.close(context);
			page = await visit(storage);
			compose();
			await page.screen.findByDisplayValue("Build it");
			await page.screen.findByRole("checkbox", { name: /Review Task Graph/, checked: true });
			await page.screen.findByRole("checkbox", { name: /chat updates/, checked: false });
			await waitFor(checkEvidence);
			if (withEvidence) await click("Continue without evidence");
			await waitFor(() =>
				assert.equal(
					page.screen.getByRole("button", { name: "Generate Task Graph" }).hasAttribute("disabled"),
					false,
				),
			);
			await click("Generate Task Graph");
			assert.equal(requests.length, 2);
			assert.equal(requests[1].evidenceDigest, undefined);
			assert.equal(requests[1].query, undefined);
			assert.notEqual(requests[0].requestId, requests[1].requestId);
			assert.equal(requests[1].autoStart, false);
			assert.equal(requests[1].homeUpdates, false);
			await click("Dismiss previous result");
			await page.screen.findByRole("checkbox", { name: /Review Task Graph/, checked: false });
			await page.screen.findByRole("checkbox", { name: /chat updates/, checked: true });
			assert.deepEqual(page.errors, []);
		} finally {
			await page.close(context);
		}
	});
}

it("checks the previous receipt on reload and retry, then announces one outcome across projects", async () => {
	const page = await visit();
	const requests: [string, string][] = [];
	const receipt = "earlier-goal";
	const checking = "Checking the previous request…";
	const first = Promise.withResolvers<void>();
	const retry = Promise.withResolvers<void>();
	const done = Promise.withResolvers<void>();
	const call = (async (op: string, input: { requestId: string }) => {
		requests.push([op, input.requestId]);
		switch (requests.length) {
			case 1:
				await first.promise;
				return { phase: "failed" };
			case 2:
				await retry.promise;
				return { phase: "starting" };
			default:
				await done.promise;
				return {
					phase: "complete",
					results: [
						{ project: "alpha", workflowId: "step-1", started: true, existing: false },
						{ project: "bravo", workflowId: "step-2", started: false, existing: false },
					],
				};
		}
	}) as WorkspaceCall;
	const banner = () => document.querySelector("[data-mm-notice]")?.textContent;
	const announcements: string[] = [];
	const live = () =>
		Array.from(document.querySelectorAll("[role=status][aria-live=polite]"), (el) => el.textContent || "").filter(
			Boolean,
		);
	const observer = new window.MutationObserver((records) => {
		for (const record of records) {
			if (record.target instanceof Element && record.target.matches("[role=status][aria-live=polite]"))
				for (const item of record.addedNodes) if (item.textContent) announcements.push(item.textContent);
		}
	});
	try {
		observer.observe(document.body, { childList: true, subtree: true });
		page.render(<Tracker id={receipt} instance="studio" call={call} />);
		await page.screen.findByText(checking, {}, { timeout: 2000 });
		assert.equal(banner(), checking);
		first.resolve();
		await page.user.click(await page.screen.findByRole("button", { name: "Check again" }, { timeout: 4000 }));
		assert.equal(banner(), checking);
		await waitFor(() => assert.ok(live().some((msg) => msg.startsWith("Checking the previous request"))), {
			timeout: 2000,
		});
		retry.resolve();
		await page.screen.findByText("Starting…", {}, { timeout: 4000 });
		assert.equal(banner(), "Starting…");
		done.resolve();
		await page.screen.findByRole("button", { name: "Open Task Graph" }, { timeout: 4000 });
		const outcome = /Started · alpha.*Did not start · bravo/;
		assert.match(banner() ?? "", outcome);
		await waitFor(() => assert.ok(live().some((msg) => outcome.test(msg))), { timeout: 2000 });
		assert.equal(announcements.filter((msg) => /alpha|bravo/.test(msg)).length, 1);
		assert.deepEqual(requests, Array(3).fill(["goal.status", receipt]));
		assert.deepEqual(page.errors, []);
	} finally {
		observer.disconnect();
		first.resolve();
		retry.resolve();
		done.resolve();
		await page.close(context);
	}
});

it("shows a rejected step in the editor and never renders raw exception text", async (t) => {
	const page = await visit();
	t.after(() => page.close(context));
	const call = (async (op: string) => {
		assert.equal(op, "goal.status");
		return { phase: "failed", reason: { code: "invalid_dependencies", task: 1, step: 3 }, error: "PRIVATE" };
	}) as WorkspaceCall;
	page.render(<Tracker id="failed-request" instance="studio" call={call} />);
	await page.screen.findByText(/Step 3.*after.*earlier step numbers/, {}, { timeout: 4000 });
	assert.doesNotMatch(document.body.innerText ?? document.body.textContent ?? "", /PRIVATE/);
	assert.deepEqual(page.errors, []);
});
