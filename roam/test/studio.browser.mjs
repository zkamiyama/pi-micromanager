// Real Pi Roam, app registration, Chromium, the private bridge and Studio.
// Run with a fresh home provided by Pi's test server. No provider accounts, tokens or keys are needed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, LocaleChoice } from "@earendil-works/pi-roam/v1";
import { DESKTOP, openPage, owner, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { openStudio } from "../../studio/server.mjs";
import { mmPlugin } from "../plugin.ts";
import { captureSize, recordFrames, verifyJapaneseFont } from "./capture.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

test("Roam follows Studio, drops disconnected data and handles an owner decision on a phone", async (t) => {
	assert.ok(process.env.CHROMIUM_BIN, "Set CHROMIUM_BIN to a Chromium executable");
	// Match the release ZIP. The development SDK contains Pi's own plugins, which cannot nest inside ours.
	const release = await mkdtemp(join(tmpdir(), "mm-release-"));
	let page;
	const home = process.env.HOME;
	let studio;
	t.after(async () => {
		try {
			await studio?.close();
		} finally {
			if (home === undefined) delete process.env.HOME;
			else process.env.HOME = home;
			await page?.close(context);
			await rm(release, { recursive: true, force: true });
		}
	});
	const plugin = join(release, "roam");
	await cp(root, plugin, { recursive: true, filter: (path) => basename(path) !== "node_modules" });
	page = await openPage({ plugins: [plugin], as: owner, viewport: DESKTOP }, context);
	const { browser, server } = page;
	process.env.HOME = server.home;
	// The shell may follow Japanese device settings. The plugin uses English
	// until the person explicitly selects Japanese in Roam.
	await browser.call("Emulation.setUserAgentOverride", {
		userAgent: await browser.evaluate("navigator.userAgent"),
		acceptLanguage: "ja-JP,ja",
	});
	const chooseLanguage = (language) =>
		server.host.root(async (c) => (await c.get(LocaleChoice, {})).choose(language, c), context, {
			principal: page.as,
		});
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
	const inDashboard = (label) =>
		browser.wait(`document.querySelector("[data-mm-dashboard]")?.innerText.includes(${JSON.stringify(label)})`);
	assert.equal(await browser.evaluate("navigator.languages[0]"), "ja-JP");
	await browser.wait('document.documentElement.lang === "ja"');
	await inDashboard("Simulation");
	await inDashboard("QC passed");
	await inDashboard("Improve invoice printing");
	await has('[data-mm-dashboard][lang="en"]');
	await fits();
	await chooseLanguage("ja");
	await inDashboard("シミュレーション");
	await inDashboard("QC 合格");
	await inDashboard("請求書の印刷レイアウトを改善");
	await has('[data-mm-dashboard][lang="ja"]');
	await chooseLanguage(null);
	await inDashboard("Simulation");
	await inDashboard("Improve invoice printing");
	await chooseLanguage("en");
	await browser.wait('document.documentElement.lang === "en"');
	await inDashboard("Simulation");
	await chooseLanguage("ja");
	await inDashboard("シミュレーション");
	const verifyCanvas = async () => {
		await browser.settled("[data-mm-board]");
		const measured = await browser.evaluate(`(() => {
 const box=s=>document.querySelector(s).getBoundingClientRect();
 const g=box("[data-mm-graph]"), h=box("[data-mm-overlay]"), board=box("[data-mm-board]");
 return {bottom:g.bottom-box("[data-mm-dashboard]").bottom, overlay:g.top-h.top,
 x:(board.left+board.right-g.left-g.right)/2,
 y:board.top-Math.max(h.bottom,(g.bottom+g.top-board.height)/2),
 clip:board.bottom-g.bottom};
 })()`);
		assert.ok(Math.abs(measured.bottom) < 2 && Math.abs(measured.overlay) < 2, JSON.stringify(measured));
		assert.ok(Math.abs(measured.x) < 2 && Math.abs(measured.y) < 2 && measured.clip < 2, JSON.stringify(measured));
	};
	await verifyCanvas();
	const checkCards = async (scheme) => {
		await browser.colorScheme(scheme);
		await browser.settled("[data-mm-board]");
		const [passed, ready, blocked, running] = await browser.evaluate(`
			["schema","api","tests","ui"].map(id => {
				const card = document.querySelector('[data-mm-step="'+id+'"] button');
				return getComputedStyle(card).backgroundColor;
			})`);
		assert.equal(passed, blocked);
		assert.equal(ready, blocked);
		assert.notEqual(running, blocked);
		if (process.env.MM_ROAM_SHOTS)
			await browser.screenshot(join(process.env.MM_ROAM_SHOTS, `roam-${scheme}-states.png`));
		return blocked;
	};
	const light = await checkCards("light");
	assert.notEqual(await checkCards("dark"), light);
	await browser.click('[data-mm-step="schema"] button');
	await browser.wait('document.body.innerText.includes("demo-qc")');
	await browser.settled("[data-mm-node=close]");
	await browser.escape();
	await browser.wait('!document.querySelector("[data-mm-node=inspector]")');
	await browser.wait('document.activeElement.matches("[data-mm-step=schema] button")');
	await fits();

	// Use Chromium's keyboard and touch events. Focusing a live step moves the
	// graph itself and must never activate the card's inspector.
	const graph = "[data-mm-graph]";
	const arrow = async (key) => {
		await browser.evaluate('document.querySelector("[data-mm-graph]").focus()');
		for (const type of ["keyDown", "keyUp"]) {
			await browser.call("Input.dispatchKeyEvent", {
				type,
				key,
				code: key,
				windowsVirtualKeyCode: key === "ArrowRight" ? 39 : 37,
			});
		}
	};
	const focused = async (id) => {
		await has(id ? `${graph}[data-focus="${id}"]` : `${graph}:not([data-focus])`);
		await browser.settled(graph);
		assert.equal(await browser.evaluate('!!document.querySelector("[data-mm-node=inspector]")'), false);
	};
	const overview = async () => {
		await browser.click("[data-mm-focus=fit]");
		await focused();
	};
	// A parent transform changes painted text without changing computed fontSize.
	// Measure one glyph per label so a wider card can wrap the text differently.
	const glyphs = (id) =>
		browser.evaluate(`(() => {
		const button = document.querySelector('[data-mm-step="${id}"] button');
		const [identity, status] = button.firstElementChild.children;
		return [button.querySelector("strong").firstChild, identity.firstElementChild.firstChild, status.lastChild].map(text => {
			const range = document.createRange();
			range.setStart(text, 0);
			range.setEnd(text, 1);
			const {width, height} = range.getBoundingClientRect();
			return [width, height];
		});
	})()`);
	const sameTextSize = async (id, expected) => {
		const actual = await glyphs(id);
		for (const [i, label] of ["title", "step number", "status"].entries()) {
			assert.ok(
				actual[i].every((size, axis) => size > 0 && Math.abs(size - expected[i][axis]) < 0.5),
				`${id} ${label} changed from ${expected[i]} to ${actual[i]} px`,
			);
		}
	};
	await focused();
	const card = "[data-mm-step=ui] button";
	const before = await browser.box(card);
	const desktopText = await glyphs("ui");
	await arrow("ArrowRight");
	await focused("ui");
	await sameTextSize("ui", desktopText);
	const after = await browser.box(card);
	const center = await browser.evaluate(`(() => {
		const graph = document.querySelector("[data-mm-graph]");
		const rect = graph.getBoundingClientRect();
		return {
			x: rect.left + graph.clientLeft + graph.clientWidth / 2,
			y: rect.top + graph.clientTop + graph.clientHeight / 2,
		};
	})()`);
	assert.ok(Math.abs(after.x + after.width / 2 - center.x) < 2, "Focus should center the card horizontally");
	assert.ok(Math.abs(after.y + after.height / 2 - center.y) < 2, "Focus should center the card vertically");
	assert.ok(after.width > before.width + 1, "Desktop focus should enlarge the card");
	assert.ok(Math.abs(after.width / before.width - after.height / before.height) < 0.01, "Focus stretched the card");
	await overview();
	await sameTextSize("ui", desktopText);
	assert.ok(Math.abs((await browser.box(card)).width - before.width) < 1, "Fit should reset the zoom");

	// A normal Studio operation must reach Roam without a reload. The Studio bearer stays in this test process.
	const api = async (op, input) => {
		const result = await fetch(`http://${studio.authority}/api/${op}`, {
			method: "POST",
			headers: { "content-type": "application/json", authorization: `Bearer ${studio.secret}` },
			body: JSON.stringify(input),
		});
		const body = await result.json();
		assert.equal(result.status, 200, `${op} failed: ${body.error}`);
		return body;
	};
	const { workflow } = await api("snapshot", {});
	await api("act", {
		workflowId: workflow.definition.id,
		expectedRevision: workflow.revision,
		commandId: randomUUID(),
		action: { type: "start", taskId: "api" },
	});
	await has('[data-mm-step="api"][data-status="running"]');
	await arrow("ArrowRight");
	await focused("api");
	await arrow("ArrowRight");
	await focused("ui");
	await sameTextSize("ui", desktopText);
	await arrow("ArrowLeft");
	await focused("api");
	await overview();
	await captureSize(browser, PHONE);
	await focused();
	const phoneText = await glyphs("api");
	const phoneCard = "[data-mm-step=api] button";
	const phoneBefore = await browser.box(phoneCard);
	await verifyCanvas();
	if (process.env.MM_ROAM_SHOTS) await browser.screenshot(join(process.env.MM_ROAM_SHOTS, "roam-before-phone.png"));
	const swipe = async (forward) => {
		await browser.evaluate('document.querySelector("[data-mm-graph]").scrollIntoView({ block: "center" })');
		const { x, y, width, height } = await browser.box(graph);
		const mid = y + height / 2;
		await browser.swipe(x + width * (forward ? 0.78 : 0.22), mid, x + width * (forward ? 0.22 : 0.78), mid);
	};
	await swipe(true);
	await focused("api");
	await sameTextSize("api", phoneText);
	assert.ok((await browser.box(phoneCard)).width > phoneBefore.width + 1, "Phone focus should enlarge the card");
	if (process.env.MM_ROAM_SHOTS) await browser.screenshot(join(process.env.MM_ROAM_SHOTS, "roam-focus-phone.png"));
	await swipe(true);
	await focused("ui");
	await swipe(false);
	await focused("api");
	await sameTextSize("api", phoneText);
	await overview();
	await sameTextSize("api", phoneText);

	// Exercise real workflow transitions through Studio's demo host. Only the
	// first focus is manual. "ui" is running in parallel, not downstream.
	const act = async (action) => {
		const { workflow } = await api("snapshot", {});
		await api("act", {
			workflowId: workflow.definition.id,
			expectedRevision: workflow.revision,
			commandId: randomUUID(),
			action,
		});
	};
	const finish = (taskId) =>
		act({
			type: "implementation_finished",
			taskId,
			headSha: `demo-${taskId}`,
			criteriaRevision: 0,
			testsPassed: true,
		});
	const pass = (taskId) =>
		act({
			type: "qc_finalized",
			taskId,
			headSha: `demo-${taskId}`,
			criteriaRevision: 0,
			attempt: 1,
			runId: `review-${taskId}`,
			verdict: "pass",
		});
	if (process.env.MM_ROAM_FRAMES) {
		if (process.env.MM_ROAM_LANGUAGE !== "ja") {
			await chooseLanguage("en");
			await has('[data-mm-dashboard][lang="en"]');
		}
		if (process.env.MM_ROAM_RECORD_PHONE !== "1")
			await captureSize(browser, { ...DESKTOP, width: 1024, height: 590 });
		await focused();
		if (process.env.MM_ROAM_LANGUAGE === "ja") await verifyJapaneseFont(browser);
	}
	const stopRecording = await recordFrames(browser);
	try {
		if (process.env.MM_ROAM_FRAMES) await arrow("ArrowRight");
		else await browser.click("[data-mm-focus=next]");
		await focused("api");
		await finish("api");
		await has("[data-mm-step=api][data-status=awaiting_qc]");
		await focused("api");
		await pass("api");
		await has("[data-mm-step=api][data-status=passed]");
		await focused("api");
		await browser.evaluate(`(() => {
			const graph = document.querySelector("[data-mm-graph]");
			graph.addEventListener("transitionrun", (event) => {
				if (event.target.matches("[data-mm-board]") && event.propertyName === "transform")
					window.movedTo = graph.dataset.focus;
			});
		})()`);
		await finish("ui");
		await pass("ui");
		await act({ type: "start", taskId: "tests" });
		await focused("tests");
		assert.equal(await browser.evaluate("window.movedTo"), "tests");
		assert.equal(await browser.evaluate('document.activeElement.closest("[data-mm-step]")?.dataset.mmStep'), "tests");
		const target = await browser.box("[data-mm-step=tests] button");
		const meta = await browser.box("[data-mm-step=tests] [data-mm-step-meta]");
		assert.ok(meta.y >= target.y && meta.y + meta.height <= target.y + target.height, "Keep QC in view on handoff");
		await finish("tests");
		await pass("tests");
		await has("[data-mm-step=tests][data-status=passed]");
		await focused();
		await fits();
	} finally {
		await stopRecording();
	}
	if (process.env.MM_ROAM_FRAMES) {
		await chooseLanguage("ja");
		await has('[data-mm-dashboard][lang="ja"]');
	}
	await studio.close();
	studio = undefined;
	await has('[data-mm-dashboard="offline"]');
	assert.equal(await browser.evaluate('document.querySelector("[data-mm-step]") === null'), true);
	await captureSize(browser, PHONE);
	studio = await start();
	await has('[data-mm-dashboard="ready"] [data-mm-step="api"][data-status="ready"]');
	await browser.evaluate('document.querySelector("[data-mm-graph]").scrollIntoView({ block: "center" })');
	await focused();
	const { x, y, width, height } = await browser.box(graph);
	await browser.swipe(x + width * 0.75, y + height / 2, x + width * 0.25, y + height / 2);
	await focused("ui");
	await overview();
	await browser.click('[data-mm-step="tests"] button');
	await browser.wait('document.body.innerText.includes("QCに合格")');
	await fits();
	await browser.reload();
	await has('[data-mm-step="api"][data-status="ready"]');
	await studio.close();
	studio = undefined;
	await has('[data-mm-dashboard="offline"]');

	// A real local permission is consumed by the owner once, without launching a model.
	const project = join(server.home, "project");
	execFileSync("git", ["init", "-q", "-b", "main", project]);
	execFileSync("git", [
		"-C",
		project,
		"-c",
		"user.name=Demo",
		"-c",
		"user.email=demo@example.org",
		"commit",
		"--allow-empty",
		"-qm",
		"init",
	]);
	const model = { provider: "faux", model: "faux-1" };
	studio = await openStudio({ project, state: join(server.home, "state"), models: [model] }, 0, { roam: true });
	const scope = { workflowId: "verify" };
	await api("create", {
		id: scope.workflowId,
		title: "Verify code",
		maxQcRounds: 2,
		maxParallelByRole: { implementer: 1, planner: 1, architect: 1, reviewer: 1 },
		permissions: { default: "deny", actions: { "git.commit": "ask" } },
		tasks: [
			{
				id: "one",
				title: "First",
				kind: "implementation",
				role: "implementer",
				description: "Review carefully",
				acceptanceCriteria: ["Local test"],
				dependsOn: [],
			},
		],
	});
	const { generation } = await api("auto.configure", {
		...scope,
		expectedGeneration: null,
		config: {
			runtime: "durable",
			workspaces: {},
			managedWorktrees: true,
			models: { planner: model, implementer: model, qc: model, architect: model },
			test: { file: "node", args: ["--test"], timeoutMs: 10000, execution: "sandbox" },
			maxAttempts: 1,
		},
	});
	await api("auto.start", { ...scope, expectedGeneration: generation });
	await inDashboard("承認待ち");
	const graphTop = () => browser.evaluate('document.querySelector("[data-mm-graph]").getBoundingClientRect().top');
	const top = await graphTop();
	await browser.click("[data-mm-action=requests]");
	assert.equal(await graphTop(), top);
	await browser.click("[data-mm-action=requests]");
	assert.equal(await graphTop(), top);
	await browser.click("[data-mm-action=requests]");
	assert.equal(await graphTop(), top);
	await browser.click('[data-mm-action="decline"]');
	await has("[data-things-confirm-go]");
	assert.equal((await api("snapshot", scope)).permissions.approvals[0].state, "pending");
	await browser.click("[data-things-confirm-go]");
	await browser.wait(
		'!document.querySelector("[data-mm-action=decline]") && document.querySelector("[data-mm-step=one]")',
	);
	const state = await api("snapshot", scope);
	assert.equal(state.permissions.approvals[0].state, "rejected");
	assert.equal(await graphTop(), top);
	assert.deepEqual(state.runs, []);
	await fits();
	await browser.leave();
	assert.deepEqual(browser.errors, []);
	assert.deepEqual(server.errors, []);
	assert.deepEqual(server.pageErrors, []);
});
