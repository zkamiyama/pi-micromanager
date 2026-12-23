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

function show(steps: Step[], activity: Row[] = [], demo = false) {
	page.render(
		<>
			<input aria-label="Outside graph" />
			<Dependencies
				steps={steps}
				demo={demo}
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
const expectState = (id: string, state: string) =>
	waitFor(() => assert.equal(element(`[data-mm-step="${id}"]`).dataset.state, state));
const control = (name: string) => element(`[data-mm-focus="${name}"]`);

it("cancels a drag or an interrupted swipe without opening details, then accepts a tap or Enter", async () => {
	show([build, step("docs", "running", 1)]);
	await expectFocus();
	const button = element('[data-mm-step="build"] button');
	const press = { isPrimary: true, button: 0, pointerId: 7, clientX: 100, clientY: 100 };
	for (const [dx, dy] of [
		[22, 0],
		[0, 170],
		[80, 90],
	]) {
		fireEvent.pointerDown(button, press);
		fireEvent.pointerUp(button, { ...press, clientX: press.clientX + dx, clientY: press.clientY + dy });
		fireEvent.click(button, { detail: 1 });
		assert.deepEqual(opened, []);
		await expectFocus();
	}
	fireEvent.pointerDown(button, press);
	fireEvent.pointerCancel(button, press);
	fireEvent.pointerUp(button, { ...press, clientX: 15 });
	fireEvent.click(button, { detail: 1 });
	await expectFocus();
	assert.deepEqual(opened, []);
	fireEvent.pointerDown(button, press);
	fireEvent.pointerUp(button, { ...press, clientX: 15 });
	fireEvent.click(button, { detail: 1 });
	await expectFocus("build");
	assert.deepEqual(opened, []);
	fireEvent.pointerDown(button, press);
	fireEvent.pointerUp(button, { ...press, clientX: 102 });
	fireEvent.click(button, { detail: 1 });
	await page.user.keyboard("{Enter}");
	assert.deepEqual(opened, ["build", "build"]);
});

it("does not move the graph during IME key processing", async () => {
	show([build]);
	await expectFocus();
	graph().focus();
	for (const composing of [{ isComposing: true }, { keyCode: 229 }]) {
		assert.equal(fireEvent.keyDown(graph(), { key: "ArrowRight", ...composing }), true);
		await expectFocus();
	}
	assert.deepEqual(opened, []);
});

it("leaves arrows with a focused editor even if a shortcut is delivered to the graph or a control", async () => {
	show([build, step("docs", "running", 1)]);
	await expectFocus();
	await page.user.click(control("next"));
	await expectFocus("build");
	const input = page.screen.getByRole<HTMLInputElement>("textbox");
	await page.user.type(input, "ac{ArrowLeft}b");
	assert.equal(input.value, "abc");
	for (const target of [graph(), control("next"), control("previous")]) {
		for (const key of ["ArrowLeft", "ArrowRight", "Escape"]) {
			assert.equal(fireEvent.keyDown(target, { key }), true, key);
			assert.equal(document.activeElement, input);
			assert.equal(graph().dataset.focus, "build");
		}
	}
	await page.user.keyboard("{ArrowRight}d");
	assert.equal(input.value, "abcd");
	assert.deepEqual(opened, []);
	graph().focus();
	await page.user.keyboard("{ArrowRight}");
	await expectFocus("docs");
});

it("respects text areas, selects and rich text editors inside the graph without requiring IME composition", async () => {
	show([build, step("docs", "running", 1)]);
	await expectFocus();
	for (const markup of [
		"<textarea></textarea>",
		"<select><option>One</option></select>",
		"<div contenteditable><span>Draft</span></div>",
		'<div contenteditable="plaintext-only"><span>Draft</span></div>',
		'<div role="textbox"><span>Draft</span></div>',
	]) {
		const host = document.createElement("div");
		host.innerHTML = markup;
		graph().append(host);
		const editor = host.firstElementChild as HTMLElement;
		editor.tabIndex = 0;
		editor.focus();
		for (const key of ["ArrowLeft", "ArrowRight"]) {
			assert.equal(fireEvent.keyDown(editor.querySelector("span") ?? editor, { key }), true, markup);
			assert.equal(document.activeElement, editor);
			assert.equal(graph().dataset.focus, undefined);
		}
		host.remove();
	}
	assert.deepEqual(opened, []);
});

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
	// A gap between QC runs must not send the viewer to the unrelated build.
	show([build, review], [{ ...row, live: false }]);
	await expectState("review", "awaiting_qc");
	await expectFocus("review");
	show([build, review], [{ ...row, runId: "qc-2" }]);
	await expectState("review", "checking");
	await expectFocus("review");
	show([build, step("review", "done")]);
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

it("follows the next connected run across a scheduling gap and a wait, never an unrelated worker", async () => {
	const parallel = [step("docs", "running", 1), step("icons", "running", 1)];
	const review = { ...check, dependsOn: ["build"], active: 0 };
	const publish = { ...step("publish", "blocked"), dependsOn: ["check"] };
	show([build, ...parallel, review, publish]);
	await expectFocus();
	await page.user.click(control("next"));
	await expectFocus("build");

	const done = step("build", "done");
	show([done, ...parallel, review, publish]);
	await expectState("build", "done");
	await expectFocus("build");
	assert.ok(!page.screen.queryByText("0 / 2"));
	assert.match(element('[data-mm-step="build"] button').textContent, /Next 04 check/);
	show([done, ...parallel, { ...review, active: 1 }, publish]);
	await expectFocus("check");
	assert.ok(page.screen.getByText("3 / 3"));
	assert.ok(document.activeElement === element('[data-mm-step="check"] button'));
	assert.match(document.activeElement.textContent, /Depends on 01 build/);
	const waiting = { ...review, status: "waiting", active: 1 };
	show([done, ...parallel, waiting, { ...publish, status: "running", active: 1 }]);
	await expectFocus("publish");
	show([done, ...parallel, waiting, { ...publish, status: "done" }]);
	await expectFocus();
	assert.equal(graph().dataset.mmGraph, "fit");
	assert.deepEqual(opened, []);
});

it("prefers the nearest active dependent in graph order, even when snapshots skip completed steps", async () => {
	const bridge = { ...step("bridge", "done"), dependsOn: ["build"] };
	const far = { ...step("far", "running", 1), dependsOn: ["bridge"] };
	// The extra prerequisite puts the direct children in the same row as far.
	const setup = step("setup", "done");
	const ready = { ...step("ready", "done"), dependsOn: ["setup"] };
	const child = (id: string) => ({ ...step(id, "running", 1), dependsOn: ["build", "ready"] });
	show([build, setup, ready]);
	await expectFocus();
	await page.user.click(control("next"));
	await expectFocus("build");
	const done = step("build", "done");
	show([done, setup, ready, bridge, far, child("permission"), child("z"), child("a")]);
	await expectFocus("z");
	show([done, setup, ready, bridge, far, child("permission"), { ...child("a"), title: "Moved" }, child("z")]);
	await page.screen.findByText("Moved");
	await expectFocus("z");
	await page.user.click(control("fit"));
	show([build, { ...bridge, status: "blocked" }, { ...far, status: "blocked", active: 0 }]);
	await expectState("build", "running");
	await page.user.click(control("next"));
	await expectFocus("build");
	show([done, bridge, far]);
	await expectFocus("far");
	assert.deepEqual(opened, []);
});

it("respects Fit, Escape and an explicit change of branch while waiting for a successor", async () => {
	const next = { ...step("next", "blocked"), dependsOn: ["build"] };
	const running = { ...next, status: "running", active: 1 };
	const done = step("build", "done");
	for (const cancel of ["fit", "escape", "switch"]) {
		show([build, next]);
		await expectState("build", "running");
		await page.user.click(control("next"));
		await expectFocus("build");
		const others = cancel === "switch" ? [step("docs", "running", 1)] : [];
		show([done, next, ...others]);
		await expectState("build", "done");
		await expectFocus("build");
		if (cancel === "fit") await page.user.click(control("fit"));
		else await page.user.keyboard(cancel === "escape" ? "{Escape}" : "{ArrowRight}");
		const target = cancel === "switch" ? "docs" : undefined;
		await expectFocus(target);
		show([done, running, ...others]);
		await expectState("next", "running");
		await expectFocus(target);
	}
	assert.deepEqual(opened, []);
});

it("keeps typing outside the graph uninterrupted and drops focus when a revision removes the step", async () => {
	const next = { ...step("next", "running", 1), dependsOn: ["build"] };
	show([build]);
	await expectFocus();
	await page.user.click(control("next"));
	await expectFocus("build");
	const input = page.screen.getByRole<HTMLInputElement>("textbox");
	await page.user.type(input, "a");
	show([step("build", "done"), next]);
	await expectFocus("next");
	assert.ok(document.activeElement === input);
	await page.user.keyboard("b");
	assert.equal(input.value, "ab");
	show([step("replacement", "running", 1)]);
	await expectFocus();
	assert.equal(graph().dataset.mmGraph, "fit");
	assert.ok(document.activeElement === input);
	assert.deepEqual(opened, []);
});

it("fits automatically and keeps four distinct visible log events after collapsing tool receipts", async () => {
	const entries: Row["entries"] = ["read", "edit", "write", "bash"].flatMap((text, i) => [
		{ kind: "tool_started" as const, text, at: i * 2 },
		{ kind: "tool_finished" as const, text, at: i * 2 + 1 },
	]);
	show([build], [{ taskId: build.id, runId: "one", seat: "implementer", model: "test", live: true, entries }]);
	await waitFor(() => assert.equal(graph().dataset.mmGraph, "fit"));
	assert.deepEqual(
		[...graph().querySelectorAll("[data-mm-event] b")].map((n) => n.textContent),
		["read", "edit", "write", "bash"],
	);
});

it("skips a running task without a worker, but honors live activity and the simulated graph", async () => {
	const gap = { ...build, active: 0 };
	show([gap]);
	await page.screen.findByText("build");
	assert.ok(!document.querySelector("[data-mm-focus=next]"));
	await expectState("build", "inactive");
	show([gap], [{ taskId: "build", runId: "new", seat: "implementer", model: "test", live: true, entries: [] }]);
	await expectState("build", "running");
	await page.user.click(control("next"));
	await expectFocus("build");
	show([gap]);
	await expectState("build", "inactive");
	await expectFocus("build");
	await page.user.click(control("fit"));
	show([gap], [], true);
	await expectState("build", "running");
	await page.user.click(control("next"));
	await expectFocus("build");
	assert.deepEqual(opened, []);
});

it("cancels a drag that returns to its starting point, without swallowing the next tap", async () => {
	show([build, step("docs", "running", 1)]);
	await expectFocus();
	const button = element('[data-mm-step="build"] button');
	const press = { isPrimary: true, button: 0, pointerId: 7, clientX: 100, clientY: 100 };
	fireEvent.pointerDown(button, press);
	fireEvent.pointerMove(button, { ...press, clientX: 30 });
	fireEvent.pointerUp(button, press);
	fireEvent.click(button, { detail: 1 });
	assert.deepEqual(opened, []);
	await expectFocus();
	fireEvent.pointerDown(button, press);
	fireEvent.pointerUp(button, press);
	fireEvent.click(button, { detail: 1 });
	assert.deepEqual(opened, ["build"]);
});

it("does not scroll the dashboard away from an editor when the last focused run finishes", async () => {
	const render = (step: Step) =>
		page.render(
			<div data-mm-dashboard="">
				<input aria-label="Outside graph" />
				<Dependencies steps={[step]} onOpen={(s) => opened.push(s.id)} />
			</div>,
		);
	render(build);
	await page.user.click(await page.screen.findByRole("button", { name: "Focus a running step" }));
	await expectFocus("build");
	const editor = page.screen.getByRole("textbox");
	await page.user.type(editor, "abc");
	const dashboard = element("[data-mm-dashboard]");
	dashboard.getBoundingClientRect = () => new DOMRect(0, 0, 400, 300);
	graph().getBoundingClientRect = () => new DOMRect(0, 200, 400, 300);
	dashboard.scrollTop = 30;
	render(step("build", "done"));
	await expectFocus();
	assert.equal(dashboard.scrollTop, 30);
	assert.ok(document.activeElement === editor);
});
