// Real Roam, the Studio socket, two Git projects and a live workspace. Only the model response is scripted.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { DESKTOP, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { openStudio } from "../../studio/server.mjs";

const step = {
	title: "Read invoices",
	resource: "portable",
	requirements: "Read local invoices",
	constraints: "Local only",
	nonGoals: "No publishing",
	criteria: ["Read input", "Do not publish"],
	after: [],
};

function repositories(home) {
	const projects = {};
	for (const id of ["alpha", "bravo"]) {
		const dir = join(home, id);
		execFileSync("git", ["init", "-q", "-b", "main", dir]);
		execFileSync("git", [
			"-C",
			dir,
			"-c",
			"user.name=Demo",
			"-c",
			"user.email=demo@example.org",
			"commit",
			"--allow-empty",
			"-qm",
			"init",
		]);
		projects[id] = dir;
	}
	return projects;
}

test("A Roam owner selects a Planner, recalls a project note, launches once and edits the paused DAG", async (t) => {
	assert.ok(process.env.CHROMIUM_BIN, "Set CHROMIUM_BIN to a Chromium executable");
	const release = await mkdtemp(join(tmpdir(), "mm-roam-workspace-"));
	const before = process.env.HOME;
	const original = ModelRuntime.create;
	const planner = Promise.withResolvers();
	let page;
	let studio;
	t.after(async () => {
		planner.resolve();
		try {
			await studio?.close();
		} finally {
			ModelRuntime.create = original;
			if (before === undefined) delete process.env.HOME;
			else process.env.HOME = before;
			await page?.close(context);
			await rm(release, { recursive: true, force: true });
		}
	});
	const plugin = join(release, "roam");
	await cp(fileURLToPath(new URL("../", import.meta.url)), plugin, {
		recursive: true,
		filter: (path) => basename(path) !== "node_modules",
	});
	page = await openPage({ plugins: [plugin], as: owner, viewport: DESKTOP }, context);
	const { browser, server } = page;
	process.env.HOME = server.home;
	const calls = [];
	ModelRuntime.create = async () => ({
		getModel(provider, id) {
			return { provider, id, input: ["text"], reasoning: id === "faux-2", thinkingLevelMap: { minimal: null } };
		},
		async completeSimple(model, request, options) {
			const input = JSON.parse(request.messages[0].content);
			calls.push({ model: model.id, input, reasoning: options.reasoning });
			await planner.promise;
			const answer =
				input.request === "Missing scope"
					? { message: "Specify the desired change", tasks: [] }
					: { message: "Ready", tasks: [{ project: input.current, goal: input.request, steps: [step] }] };
			return {
				role: "assistant",
				provider: model.provider,
				model: model.id,
				stopReason: "stop",
				content: [{ type: "text", text: JSON.stringify(answer) }],
			};
		},
	});
	studio = await openStudio(
		{
			projects: repositories(server.home),
			newProjectRoot: join(server.home, "fresh"),
			state: join(server.home, "state"),
			semanticMemory: false,
			models: ["faux-1", "faux-2"].map((model) => ({ provider: "faux", model })),
		},
		0,
		{ roam: true },
	);

	// The assertions read Studio independently. All writes must come from Roam.
	async function read(op, input) {
		const response = await fetch(`http://${studio.authority}/api/${op}`, {
			method: "POST",
			headers: { "content-type": "application/json", authorization: `Bearer ${studio.secret}` },
			body: JSON.stringify(input),
		});
		const body = await response.json();
		assert.equal(response.status, 200, `${op} failed: ${body.error}`);
		return body;
	}
	async function observe(label, action) {
		let timer;
		try {
			const timeout = new Promise((_, reject) => {
				timer = setTimeout(() => reject(Error(`Timed out: ${label}`)), 20000);
			});
			return await Promise.race([action(), timeout]);
		} catch (error) {
			t.diagnostic(`Waiting for ${label}. Planner calls: ${calls.length}`);
			t.diagnostic(await browser.evaluate("document.body.innerText.slice(-1500)").catch(() => "Page unavailable"));
			t.diagnostic(JSON.stringify([browser.errors, server.errors, server.pageErrors]).slice(0, 1400));
			throw error;
		} finally {
			clearTimeout(timer);
		}
	}
	const click = (selector) => observe(selector, () => browser.click(selector));
	const type = (selector, text) => observe(selector, () => browser.type(selector, text));
	const wait = (expression) => observe(expression, () => browser.wait(expression));
	const has = (selector) => wait(`document.querySelector(${JSON.stringify(selector)})`);
	const project = "alpha";
	// The picker's label can change before its menu finishes returning focus.
	// Verify the keystrokes reached the new editor before testing a cold load.
	const enterGoal = async (value) => {
		await wait('!document.querySelector("[data-pick-option]")');
		await has("[data-mm-goal=manual]");
		await browser.settled("[data-mm-goal=text]");
		await type("[data-mm-goal=text]", value);
		assert.equal(
			await browser.evaluate('document.querySelector("[data-mm-goal=text]").value'),
			value,
			"before reload",
		);
	};
	const draft = async (project, expected) => {
		await has("[data-mm-scope]");
		const scope = `[data-mm-scope="${project}"]`;
		if (!(await browser.evaluate(`!!document.querySelector(${JSON.stringify(scope)})`))) {
			await click("[data-mm-scope] button");
			await click(`[data-pick-option="${project}"]`);
			await has(scope);
		}
		await wait('!document.querySelector("[data-pick-option]")');
		await has("[data-mm-goal=manual]");
		assert.equal(await browser.evaluate('document.querySelector("[data-mm-goal=text]").value'), expected);
	};
	await page.open("/?app=pi.coding.app");
	await click("[data-mm-chat=goal]");
	await has("[data-mm-goal=project]");
	assert.equal(await browser.evaluate('!!document.querySelector("[data-mm-goal=send]")'), false);
	const sheetProject = "[data-mm-goal=project]";
	const fromCoding = "Draft from the Coding start screen";
	await browser.settled(sheetProject);
	await click(sheetProject);
	await click('[data-pick-option="bravo"]');
	await wait('document.querySelector("[data-mm-goal=project]").textContent.includes("bravo")');
	await enterGoal(fromCoding);
	await browser.back();
	await wait('!document.querySelector("[data-mm-goal=sheet]")');
	await browser.reload();
	await click("[data-mm-chat=goal]");
	await has("[data-mm-goal=manual]");
	assert.match(await browser.text(sheetProject), /bravo/);
	assert.equal(await browser.evaluate('document.querySelector("[data-mm-goal=text]").value'), fromCoding);
	await browser.settled(sheetProject);
	await click(sheetProject);
	await click('[data-pick-option="alpha"]');
	await wait('document.querySelector("[data-mm-goal=project]").textContent.includes("alpha")');
	await wait('!document.querySelector("[data-pick-option]")');
	assert.equal(await browser.evaluate('document.querySelector("[data-mm-goal=text]").value'), "");
	assert.equal(calls.length, 0);
	// The sheet can still be sliding in when the form first appears.
	await wait(`(() => {
		const button = document.querySelector("[data-mm-goal=workspace]");
		return button && !document.getAnimations().some(a => a.effect?.target?.contains(button));
	})()`);
	await click("[data-mm-goal=workspace]");
	await click("[data-mm-view=models]");
	await click("[data-mm-role=planner]");
	await click('[data-pick-option="planner-1"]');
	await browser.settled("[data-mm-effort=planner]");
	await click("[data-mm-effort=planner]");
	await has('[data-pick-option="high"]');
	assert.equal(await browser.evaluate('!!document.querySelector("[data-pick-option=minimal]")'), false);
	await click('[data-pick-option="high"]');
	await click("[data-mm-roles-save]");
	await click("[data-things-confirm-go]");
	await has("[data-mm-roles-saved=saved]");
	assert.equal((await read("pi.models", { project })).roles.planner, 1);
	assert.equal((await read("pi.models", { project: "bravo" })).roles.planner, 0);

	const note = "Keep invoice reports local";
	await click("[data-mm-view=memory]");
	await click("[data-mm-memory=add]");
	await type("[data-mm-memory=text]", note);
	await click("[data-mm-memory=pin]");
	await click("[data-mm-memory=save]");
	await has("[data-mm-memory=edit]");
	assert.equal((await read("memory.list", { project })).items[0].pinned, true);
	assert.deepEqual((await read("memory.list", { project: "bravo" })).items, []);
	// An empty workspace must search both mounted repositories without inventing a match.
	await type("[data-mm-evidence=query]", "bravo");
	await click("[data-mm-evidence=search]");
	await wait("/No matching evidence|一致する記録はありません/.test(document.body.innerText)");
	assert.equal(calls.length, 0);

	await click("[data-mm-view=goal]");
	const request = "Read local invoices";
	const other = "  未送信の目標\nKeep the formatting.  ";
	await draft(project, "");
	await enterGoal(request);
	await draft("bravo", "");
	await enterGoal(other);
	// Reload immediately, before note retrieval finishes. Neither draft may trigger planning.
	await browser.reload();
	await click("[data-mm-view=goal]");
	await draft("bravo", other);
	await draft(project, request);
	assert.equal(calls.length, 0);
	await wait(`document.body.innerText.includes(${JSON.stringify(note)})`);
	await click("[data-mm-goal=send]");
	await has("[data-mm-notice=planning]");
	// The app must keep following this exact request when the goal form is no longer mounted.
	await click("[data-mm-view=overview]");
	await wait('!document.querySelector("[data-mm-goal=text]")');
	await has("[data-mm-notice=planning]");
	await browser.reload();
	await has("[data-mm-notice=planning]");
	planner.resolve();
	await has("[data-mm-open]");
	const workflowId = await browser.evaluate('document.querySelector("[data-mm-open]").getAttribute("data-mm-open")');
	assert.equal(calls.length, 1);
	assert.equal(calls[0].input.intent, "new-goal");
	assert.equal(calls[0].input.current, project);
	assert.equal(calls[0].input.request, request);
	assert.equal(calls[0].input.projectMemory[0].text, note);
	assert.equal(calls[0].model, "faux-2");
	assert.equal(calls[0].reasoning, "high");

	await click("[data-mm-open]");
	await has('[data-mm-step="step-1"]');
	// The submission was acknowledged after a reload. Only its original draft is consumed.
	await browser.reload();
	await click("[data-mm-view=goal]");
	await draft(project, "");
	await draft("bravo", other);
	assert.equal(calls.length, 1);
	await click("[data-mm-view=overview]");
	await click("[data-mm-flow]");
	const automatic = async (id) =>
		(await read("overview", { activity: {} })).projects
			.flatMap((p) => p.tasks)
			.find((t) => t.workflow.definition.id === id)
			.home.posts.find((p) => p.kind === "permission")?.automatic;
	await has("[data-mm-action=approve]");
	assert.equal(await automatic(workflowId), false);
	await click("[data-mm-action=pause]");
	await click("[data-things-confirm-go]");
	await has("[data-mm-action=resume]");
	// A pending request must not hide the pause when the owner leaves the graph.
	await click("[data-mm-view=overview]");
	await has("[data-mm-flow]");
	const summary = await browser.evaluate('document.querySelector("[data-mm-flow]").textContent');
	assert.match(summary, /Approvals 1.*Scheduling paused/);
	await click("[data-mm-flow]");
	await has("[data-mm-action=resume]");
	await click("[data-mm-action=edit]");
	await click("[data-mm-dag=add]");
	for (const [name, value] of Object.entries({
		title: "Verify totals",
		requirements: "Read the output",
		constraints: "Offline",
		nonGoals: "No release",
		criteria: "Check the sum\nTest rounding",
		reason: "Cover invoice totals",
	}))
		await type(`[data-mm-dag="${name}"]`, value);
	await click("[data-mm-dag=preview]");
	await click("[data-mm-dag=apply]");
	await has("[data-mm-dag=saved]");
	await click("[data-mm-dag=close]");
	await has('[data-mm-step="step-2"]');
	// A paused workflow must record the barrier without starting a planner.
	await click('[data-mm-step="step-1"] button');
	await click("[data-mm-node=investigate]");
	await type("[data-mm-node=question]", "Check rounding at the edge");
	await click("[data-mm-node=review]");
	await click("[data-things-confirm-go]");
	await has("[data-mm-node=cancel]");
	assert.ok((await read("dag.info", { project, workflowId })).barrier);
	await click("[data-mm-node=cancel]");
	await click("[data-things-confirm-go]");
	await has("[data-mm-node=investigate]");
	await click("[data-mm-node=close]");
	const info = await read("dag.info", { project, workflowId });
	assert.ok(!info.barrier);
	assert.equal(info.enabled, false);
	assert.deepEqual(
		info.tasks.map((task) => task.title),
		[step.title, "Verify totals"],
	);
	assert.equal(info.changes.length, 1);
	assert.equal(calls.length, 1);
	// Review is opt-in here. Leaving the app section must not discard edits or start the plan.
	await click("[data-mm-view=goal]");
	await type("[data-mm-goal=text]", "Reconcile invoices");
	await click("[data-mm-goal=manual]");
	await click("[data-mm-goal=send]");
	await click("[data-mm-notice=review] button");
	await type("[data-mm-edit=title]", " monthly ");
	await click("[data-mm-view=overview]");
	assert.equal(await browser.evaluate('document.querySelectorAll("[data-mm-flow]").length'), 1);
	await click("[data-mm-view=goal]");
	await has("[data-mm-edit=title]");
	const title = await browser.evaluate('document.querySelector("[data-mm-edit=title]").value.trim()');
	assert.ok(title.includes("monthly"));
	await browser.reload();
	await click("[data-mm-notice=review] button");
	await has("[data-mm-edit=title]");
	assert.equal(await browser.evaluate('document.querySelector("[data-mm-edit=title]").value.trim()'), title);
	assert.equal(calls.length, 2);
	assert.equal(await browser.evaluate('!!document.querySelector("[data-mm-goal=updates]")'), false);
	await click("[data-mm-goal=start]");
	await has("[data-mm-open]");
	const next = await browser.evaluate('document.querySelector("[data-mm-open]").getAttribute("data-mm-open")');
	assert.notEqual(next, workflowId);
	assert.equal((await read("dag.info", { project, workflowId: next })).tasks[0].title, title);
	assert.equal(calls.length, 2);
	assert.equal(calls[1].input.intent, "new-goal");
	await click("[data-mm-open]");
	await has("[data-mm-action=approve]");
	assert.equal(await automatic(next), false);
	await browser.reload();
	await click("[data-mm-view=goal]");
	await draft(project, "");
	assert.equal(calls.length, 2);
	await type("[data-mm-goal=text]", "Missing scope");
	await click("[data-mm-goal=send]");
	await click("[data-mm-notice=answer] button");
	await click("[data-mm-goal=revise]");
	await has("[data-mm-goal=text]");
	assert.equal(await browser.evaluate('document.querySelector("[data-mm-goal=text]").value'), "Missing scope");
	assert.equal(calls.length, 3);
	await page.open("/?app=pi.coding.app");
	await click("[data-mm-chat=goal]");
	// settled() checks descendants. An animated sheet or menu ancestor can
	// still move the target between measuring its centre and mouse release.
	const clickStationary = async (selector) => {
		await browser.settled(selector);
		await wait(`(() => {
			const target = document.querySelector(${JSON.stringify(selector)});
			return target && !document.getAnimations().some(a => a.effect?.target?.contains(target));
		})()`);
		await click(selector);
	};
	await has("[data-mm-goal=manual]");
	await clickStationary(sheetProject);
	await clickStationary('[data-pick-option="+"]');
	await has("[data-mm-create=name]");
	await browser.settled("[data-mm-create=name]");
	await type("[data-mm-create=name]", "sample");
	await click("[data-mm-create=submit]");
	await wait('document.querySelector("[data-mm-goal=project]").textContent.includes("sample")');
	await has("[data-mm-goal=text]");
	assert.equal(calls.length, 3);
	await browser.leave();
	assert.deepEqual(browser.errors, []);
	assert.deepEqual(server.errors, []);
	assert.deepEqual(server.pageErrors, []);
});
