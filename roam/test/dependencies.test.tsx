import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor } from "@testing-library/dom";
import { Dependencies } from "../dependencies.tsx";
import { prerequisiteNames, stepName } from "../home-copy.ts";
import web from "../web.tsx";

const step = (id: string, ...dependsOn: string[]) => ({
	id,
	title: id,
	role: "implementer",
	status: "ready",
	attempts: 0,
	qcRounds: 0,
	dependsOn,
});

it("keeps idle cards operable and distinguishes attention and active QC from idle states", async (t) => {
	const page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "micromanager.studio", facet: web }],
		},
		context,
	);
	t.after(() => page.close(context));
	const steps = [
		{ ...step("finished"), status: "done" },
		{ ...step("later"), status: "blocked" },
		{ ...step("ask"), status: "waiting" },
		{ ...step("commit"), status: "passed" },
		{ ...step("check"), status: "awaiting_qc", role: "qc", active: 1 },
	];
	const opened: string[] = [];
	page.render(<Dependencies steps={steps} approvals={[{ taskId: "commit" }]} onOpen={(s) => opened.push(s.id)} />);
	await page.screen.findByText("finished");
	const cards = Array.from(document.querySelectorAll<HTMLElement>("[data-mm-step]"));
	assert.deepEqual(
		cards.map((c) => c.dataset.state),
		["done", "blocked", "waiting", "approval", "checking"],
	);
	for (const card of cards.slice(0, 2)) {
		const button = card.querySelector("button");
		assert.ok(button && button.getAttribute("aria-haspopup") === "dialog");
		await page.user.click(button);
	}
	assert.deepEqual(opened, ["finished", "later"]);
});

it("routes edges around wrapped parallel cards on both sides of a level", async (t) => {
	const page: PageStandIns = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "micromanager.studio", facet: web }],
		},
		context,
	);
	t.after(() => page.close(context));
	const steps = [step("root"), step("a", "root"), step("b", "root"), step("c", "root"), step("end", "a", "c")];
	// Three parallel tasks in two columns. The second row is only 10 px below the first.
	const cards: Record<string, [number, number]> = {
		root: [110, 20],
		a: [30, 100],
		b: [190, 100],
		c: [30, 160],
		end: [110, 240],
	};
	t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", function (this: HTMLElement) {
		const card = cards[this.dataset.mmStep ?? ""];
		return card ? new window.DOMRect(...card, 100, 50) : new window.DOMRect(0, 0, 320, 320);
	});
	page.render(<Dependencies steps={steps} selected="c" onOpen={() => {}} />);
	const paths = () => Array.from(document.querySelectorAll("path[data-active]"), (p) => p.getAttribute("d"));
	await waitFor(() => assert.equal(paths().length, 5));
	assert.deepEqual(
		paths().map((d) => d?.includes(" C ")),
		[true, true, false, false, true],
	);
	assert.equal(paths()[2], "M 160 70 v 5 H 8 V 155 H 80 V 160");
	assert.equal(paths()[3], "M 80 150 v 5 H 8 V 235 H 160 V 240");
});

it("moves existing cards and curves, draws new links once and respects reduced motion", async (t) => {
	const page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "micromanager.studio", facet: web }],
		},
		context,
	);
	t.after(() => page.close(context));
	const cards: Record<string, [number, number]> = { root: [110, 20], a: [110, 100], b: [190, 100] };
	t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", function (this: HTMLElement) {
		const card = cards[this.dataset.mmStep ?? ""];
		return card ? new window.DOMRect(...card, 100, 50) : new window.DOMRect(0, 0, 320, 320);
	});
	let reduced = false;
	const media = window.matchMedia;
	t.mock.method(window, "matchMedia", (query: string) =>
		query.includes("prefers-reduced-motion") ? { matches: reduced } : media(query),
	);
	Object.defineProperty(window, "CSS", { configurable: true, value: { supports: () => true } });
	const motions: { node: string | undefined; from: Keyframe }[] = [];
	let cancelled = 0;
	Object.defineProperty(window.Element.prototype, "animate", {
		configurable: true,
		value(this: Element, frames: Keyframe[]) {
			motions.push({ node: this.parentElement?.getAttribute("data-mm-step") ?? undefined, from: frames[0] });
			return { cancel: () => cancelled++ };
		},
	});
	const start = [step("root"), step("a", "root")];
	const branch = [...start, step("b", "root")];
	const render = (steps: typeof start) => page.render(<Dependencies steps={steps} onOpen={() => {}} />);
	const paths = () => document.querySelectorAll("path[data-active]");
	render(start);
	await waitFor(() => assert.equal(paths().length, 1));
	assert.equal(motions.length, 0);

	cards.root = [120, 20];
	cards.a = [30, 100];
	render(branch);
	await waitFor(() => assert.equal(paths().length, 2));
	assert.equal(motions.length, 5);
	assert.match(String(motions.find((m) => m.node === "a")?.from.transform), /translate\(80px, 0px\)/);
	assert.equal(motions.find((m) => m.node === "b")?.from.opacity, 0);
	assert.ok(motions.some((m) => m.from.d));
	assert.equal(motions.find((m) => m.from.strokeDashoffset === 1)?.from.transform, "translate(-10px, 0px)");

	cards.a = [30, 130];

	render([{ ...branch[0], title: "Running now", status: "running" }, ...branch.slice(1)]);
	await page.screen.findByText("Running now");
	await waitFor(() => assert.ok(paths()[0].getAttribute("d")?.endsWith("80 130")));
	assert.equal(cancelled, 0);
	assert.equal(motions.length, 5);

	// A second change interrupts the first one. The browser must always
	// show the latest topology, including with animation disabled.
	reduced = true;
	cards.a = [110, 100];
	render(start);
	await waitFor(() => assert.equal(paths().length, 1));
	assert.equal(cancelled, 5);
	assert.equal(motions.length, 5);
});

it("localizes the generated synthesis label and reads prerequisite names without changing user text", () => {
	const investigation = { ...step("diag-human-long-audit"), title: "空の入力を確認する", qcEligible: false };
	const summary = {
		...step("synthesis-human-long", investigation.id),
		role: "planner",
		qcEligible: false,
		title: "Synthesize independent diagnoses",
	};
	const user = { ...summary, id: "customer-report", qcEligible: true };
	assert.equal(stepName(summary, true), "調査結果をまとめる");
	assert.equal(stepName(summary, false), summary.title);
	assert.equal(stepName(user, true), user.title);
	assert.equal(stepName({ ...summary, title: "A custom title" }, true), "A custom title");
	assert.equal(prerequisiteNames(summary, [investigation, summary], true), "01 空の入力を確認する");
	assert.equal(prerequisiteNames(summary, [summary], true), investigation.id);
});
