import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor } from "@testing-library/dom";
import type { Participant } from "../activity.ts";
import { integrationWaits } from "../approval-status.ts";
import { Dependencies } from "../dependencies.tsx";
import { prerequisiteNames, stepName } from "../home-copy.ts";
import { readParticipants, useParticipants } from "../participants.tsx";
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

it("identifies the unstarted integration destination and only the prerequisites awaiting approval", async (t) => {
	const page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "micromanager.studio", facet: web }],
		},
		context,
	);
	t.after(() => page.close(context));
	const source = (id: string) => ({
		...step(id),
		status: "passed",
		qc: { verdict: "pass", runId: `qc-${id}`, headSha: `commit-${id}` },
	});
	const integration = (id: string) => ({
		taskId: id,
		action: "git.integrate",
		runId: `qc-${id}`,
		headSha: `commit-${id}`,
		target: JSON.stringify(["total", "workspace", "baseline", "branch"]),
	});
	const join = step("total", "orders", "prices");
	const steps = [{ ...source("orders"), status: "integrated" }, source("prices"), join, step("summary", "prices")];
	const orders = integration("orders");
	const prices = integration("prices");
	const render = (...approvals: (typeof prices)[]) =>
		page.render(<Dependencies steps={steps} approvals={approvals} onOpen={() => {}} />);
	const card = (id: string) => document.querySelector<HTMLElement>(`[data-mm-step="${id}"]`);
	render(prices);
	await page.screen.findByText("total");
	assert.equal(card("total")?.dataset.status, "ready");
	assert.equal(card("total")?.dataset.state, "approval");
	assert.match(card("total")?.querySelector("button")?.textContent ?? "", /Awaiting integration approval.*02 prices/);
	assert.equal(card("summary")?.dataset.state, "ready");
	assert.equal(card("prices")?.dataset.state, "approval");

	render(orders, prices);
	await waitFor(() =>
		assert.match(card("total")?.querySelector("button")?.textContent ?? "", /01 orders · 02 prices/),
	);
	render({ ...prices, target: "[withheld]" }, { ...orders, runId: "older" }, { ...prices, action: "git.commit" });
	await waitFor(() => assert.equal(card("total")?.dataset.state, "ready"));
	assert.doesNotMatch(card("total")?.textContent ?? "", /Awaiting integration approval/);
});

it("never overrides the destination's own decision, intervention or newer activity with a pending integration", () => {
	const source = { ...step("source"), status: "passed" };
	const target = step("target", "source");
	const review = {
		taskId: source.id,
		action: "git.integrate",
		target: JSON.stringify([target.id, "workspace", "baseline", "branch"]),
	};
	const steps = [source, target];
	const waits = (update: Partial<typeof target> & { active?: number }) =>
		integrationWaits([source, { ...target, ...update }], [review]);
	assert.deepEqual(waits({ status: "blocked" }).get(target.id), [source.id]);
	for (const status of ["waiting", "queued", "stopping", "held", "needs_human", "running", "passed"])
		assert.equal(waits({ status }).size, 0);
	assert.equal(waits({ active: 1 }).size, 0);
	assert.equal(waits({ attempts: 1 }).size, 0);
	assert.equal(waits({ dependsOn: ["other"] }).size, 0);
	assert.equal(integrationWaits(steps, [review], [{ taskId: target.id, live: true }]).size, 0);
	assert.equal(integrationWaits(steps, [review, { taskId: target.id, action: "git.commit" }]).size, 0);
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

function visit(at: number, seat: Participant["seat"], status: Participant["status"], sequence = 1): Participant {
	return {
		key: String(at).padStart(64, "0"),
		task: "step-2",
		seat,
		kind: seat === "implementer" ? "implementation" : seat === "qc" ? "qc" : "consultation",
		sequence,
		model: "provider/model",
		at,
		status,
	};
}
it("shows every attempt, QC and advisor without adding tasks, changing edges or retargeting selection", async (t) => {
	const page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "micromanager.studio", facet: web }],
		},
		context,
	);
	t.after(() => page.close(context));
	const steps = Array.from({ length: 8 }, (_, index) =>
		step(`step-${index + 1}`, ...(index ? [`step-${index}`] : [])),
	);
	const items = [
		visit(1, "implementer", "tested"),
		visit(2, "qc", "fail"),
		visit(3, "implementer", "tested", 2),
		visit(4, "qc", "fail", 2),
		visit(5, "implementer", "testFailed", 3),
		visit(6, "architect", "advise"),
		visit(7, "implementer", "settled", 4),
		visit(8, "supervisor", "pause"),
	];
	const opened: string[] = [];
	page.render(<Dependencies steps={steps} participants={items} onOpen={(s) => opened.push(s.id)} />);
	await waitFor(() => assert.equal(document.querySelectorAll("[data-mm-agent]").length, 8));
	assert.equal(document.querySelectorAll("[data-mm-step]").length, 8);
	const chips = Array.from(document.querySelectorAll<HTMLElement>("[data-mm-step=step-2] [data-mm-agent]"));
	assert.deepEqual(
		chips.map((x) => [x.dataset.mmAgent, x.dataset.result]),
		items.map((x) => [x.seat, x.status]),
	);
	assert.equal(chips[4].title.includes("Rework 3"), true);
	assert.match(chips[6].title, /Run ended · result unverified/);
	assert.equal(chips[5].closest("[data-mm-step]")?.getAttribute("data-state"), "ready");
	assert.match(chips[5].closest("[data-mm-step]")?.textContent ?? "", /step-1/);
	await page.user.click(chips[1]);
	assert.deepEqual(opened, ["step-2"]);
});
it("keeps recent agents in view, supports earlier windows and refuses a torn history", async () => {
	const source = Array.from({ length: 521 }, (_, i) =>
		visit(521 - i, "implementer", i ? "tested" : "running", 521 - i),
	);
	const pull = async ({ offset, previous }: { offset: number; previous: string }) => {
		assert.equal(previous, source[offset - 1]?.key ?? "");
		return { items: source.slice(offset, offset + 128), more: offset + 128 < source.length, partial: false };
	};
	const first = await readParticipants(pull, 512, () => true);
	assert.equal(first.more, true);
	assert.equal(first.items[0].sequence, 10);
	assert.equal(first.items.at(-1)?.status, "running");
	const all = await readParticipants(pull, 1024, () => true);
	assert.equal(all.items.length, 521);
	assert.equal(all.more, false);
	await assert.rejects(
		readParticipants(
			async () => ({ items: [source[0], source[0]], more: false, partial: false }),
			512,
			() => true,
		),
	);
	await assert.rejects(
		readParticipants(
			async () => ({ items: [source[1], source[0]], more: false, partial: false }),
			512,
			() => true,
		),
	);
});
it("withdraws agent history on disconnection and ignores late arrivals from the previous revision", async (t) => {
	const page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "micromanager.studio", facet: web }],
		},
		context,
	);
	t.after(() => page.close(context));
	const old = Promise.withResolvers<void>();
	function View({ scope }: { scope: string | undefined }) {
		const roster = useParticipants(scope, async () => {
			if (scope === "old") await old.promise;
			return { items: [visit(1, "qc", scope === "old" ? "fail" : "pass")], more: false, partial: false };
		});
		return <output>{roster.data?.items[0]?.status ?? "withdrawn"}</output>;
	}
	page.render(<View scope="old" />);
	await page.screen.findByText("withdrawn");
	page.render(<View scope="new" />);
	await page.screen.findByText("pass");
	old.resolve();
	await old.promise;
	page.render(<View scope={undefined} />);
	await page.screen.findByText("withdrawn");
	assert.equal(page.screen.queryByText("fail"), null);
});
