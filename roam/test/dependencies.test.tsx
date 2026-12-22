import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor } from "@testing-library/dom";
import { Dependencies } from "../dependencies.tsx";
import web from "../web.tsx";

it("routes edges around wrapped parallel cards on both sides of a level", async (t) => {
	const page: PageStandIns = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "micromanager.studio", facet: web }],
		},
		context,
	);
	t.after(() => page.close(context));
	const step = (id: string, ...dependsOn: string[]) => ({
		id,
		title: id,
		role: "implementer",
		status: "ready",
		attempts: 0,
		qcRounds: 0,
		dependsOn,
	});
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
