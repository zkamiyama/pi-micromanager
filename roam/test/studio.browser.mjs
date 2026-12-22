// Real Pi Roam, app registration, Chromium, the private bridge and Studio's in-memory demo.
// Run with a fresh home provided by Pi's test server. No provider accounts, tokens or keys are needed.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { DESKTOP, openPage, owner, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { openStudio } from "../../studio/server.mjs";
import { mmPlugin } from "../plugin.ts";

const root = fileURLToPath(new URL("../", import.meta.url));

test("The Roam app follows one running Studio, drops disconnected data and recovers on a phone", async (t) => {
	assert.ok(process.env.CHROMIUM_BIN, "Set CHROMIUM_BIN to a Chromium executable");
	const page = await openPage({ plugins: [root], as: owner, viewport: DESKTOP }, context);
	const { browser, server } = page;
	const home = process.env.HOME;
	let studio;
	t.after(async () => {
		try {
			await studio?.close();
		} finally {
			if (home === undefined) delete process.env.HOME;
			else process.env.HOME = home;
			await page.close(context);
		}
	});
	process.env.HOME = server.home;
	const start = () => openStudio({}, 0, { roam: true });
	const has = (selector) => browser.wait(`document.querySelector(${JSON.stringify(selector)})`);
	const fits = async () => {
		const width = await browser.evaluate(`(() => {
			const view = document.querySelector("[data-mm-dashboard]");
			return view.scrollWidth - view.clientWidth;
		})()`);
		assert.ok(width <= 1, `Dashboard overflowed by ${width}px`);
	};
	studio = await start();
	await page.open(`/?app=${mmPlugin.app("app")}`);
	await has('[data-mm-dashboard="ready"] [data-mm-step="api"][data-status="ready"]');
	assert.equal(await browser.evaluate('document.querySelectorAll("[data-mm-step]").length'), 4);
	await browser.click('[data-mm-step="schema"] button');
	await browser.wait('document.body.innerText.includes("demo-qc")');
	await fits();

	// A normal Studio operation must reach Roam without a reload. The Studio bearer stays in this test process.
	const api = async (op, input) => {
		const result = await fetch(`http://${studio.authority}/api/${op}`, {
			method: "POST",
			headers: { "content-type": "application/json", authorization: `Bearer ${studio.secret}` },
			body: JSON.stringify(input),
		});
		assert.equal(result.status, 200);
		return result.json();
	};
	const { workflow } = await api("snapshot", {});
	await api("act", {
		workflowId: workflow.definition.id,
		expectedRevision: workflow.revision,
		commandId: randomUUID(),
		action: { type: "start", taskId: "api" },
	});
	await has('[data-mm-step="api"][data-status="running"]');
	await studio.close();
	studio = undefined;
	await has('[data-mm-dashboard="offline"]');
	assert.equal(await browser.evaluate('document.querySelector("[data-mm-step]") === null'), true);
	await browser.size(PHONE);
	studio = await start();
	await has('[data-mm-dashboard="ready"] [data-mm-step="api"][data-status="ready"]');
	await browser.click('[data-mm-step="tests"] button');
	await browser.wait('document.body.innerText.includes("QCに合格")');
	await fits();
	await browser.reload();
	await has('[data-mm-step="api"][data-status="ready"]');
	await browser.leave();
	assert.deepEqual(browser.errors, []);
	assert.deepEqual(server.errors, []);
	assert.deepEqual(server.pageErrors, []);
});
