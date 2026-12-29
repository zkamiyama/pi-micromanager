// One disposable first visit. Only the planner and agent responses are scripted.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { BACKGROUND_CONTEXT as context, LocaleChoice } from "@earendil-works/pi-roam/v1";
import { DESKTOP, openPage, owner, PHONE, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { regressionPath } from "../../dist/automation/quality.js";
import { openStudio } from "../../studio/server.mjs";
import { snapshot } from "../bridge.ts";
import { codingSession } from "./coding-session.mjs";

const goal = "請求書のタブ区切りデータを読み込み、空の入力にも対応してください。";
const source = "invoices.mjs";
const step = {
	title: "請求データを読み込む",
	resource: "portable",
	requirements: goal,
	constraints: "外部通信は不要",
	nonGoals: "公開",
	criteria: ["タブで分割する", "空の入力は空配列にする"],
	after: [],
};
const failure = "空の入力が空配列になりません。";
const success = "タブ区切りと空の入力を確認しました。";
function responses(first, workflowId) {
	const models = createModels(),
		faux = fauxProvider({ tokensPerSecond: 100000 });
	models.setProvider(faux.provider);
	models.getModel("faux", "faux-1").reasoning = true;
	let round = 1,
		writer = 0,
		reviewer = 0;
	const actions = [];
	const respond = async ({ messages }) => {
		const tools = new Set(
			messages
				.filter((m) => m.role === "system")
				.flatMap((m) => m.toolsAdded ?? [])
				.map((t) => t.name),
		);
		const calls = messages
			.filter((m) => m.role === "assistant")
			.flatMap((m) => m.content ?? [])
			.filter((c) => c.type === "toolCall");
		const called = (name, path) => calls.some((c) => c.name === name && (!path || c.arguments.path === path));
		// Rework may reuse the writer's conversation. Only advance the script
		// for the current attempt. Prior tool calls cannot satisfy its test contract.
		const file = regressionPath("node", workflowId(), "step-1", round);
		const use = (name, args) => {
			actions.push([round, name, args.path]);
			return fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
		};
		if (tools.has("mm_git_commit")) {
			await first.promise;
			const turn = writer++;
			const code =
				round === 1
					? 'export const read = text => text.split("\\t");'
					: 'export const read = text => text ? text.split("\\t") : [];';
			const testBody = [
				'import test from "node:test";',
				'import assert from "node:assert/strict";',
				'import {existsSync} from "node:fs";',
				'test("parse invoice", async () => {',
				'assert.ok(existsSync("invoices.mjs"));',
				'const {read}=await import("../invoices.mjs");',
				'assert.deepEqual(read("B\\t5"),["B","5"]);',
				round === 2 ? 'assert.deepEqual(read(""),[]);' : "",
				"});",
			].join("\n");
			if (turn === 0) return use("write", { path: file, content: `${testBody}\n` });
			if (turn === 1) return use("mm_red", {});
			if (turn === 2) return use("write", { path: source, content: `${code}\n` });
			if (turn === 3)
				return use("mm_git_commit", { message: round === 1 ? "Parse invoice fields" : "Handle empty invoices" });
		} else if (tools.has("mm_plan_intervention")) {
			if (!called("mm_plan_intervention"))
				return use("mm_plan_intervention", {
					summary: "空の入力を調べます。",
					agents: [{ id: "audit", title: "空欄を確認", role: "architect", model: "faux/faux-1" }],
				});
		} else if (tools.has("mm_qc_report")) {
			const turn = reviewer++;
			if (turn < 2) return use("read", { path: turn === 0 ? source : file });
			if (turn === 2) {
				const ok = round === 2;
				return use("mm_qc_report", {
					verdict: ok ? "pass" : "fail",
					summary: ok ? success : failure,
					counterexample: ok ? 'read("") returns []' : 'read("") returns [""]',
					checks: [
						"Splits on tabs",
						ok ? "Returns an empty array" : "Returns an array with one empty string",
						"No network calls",
					].map((evidence, i) => ({
						id: i + 1,
						file: source,
						line: 1,
						evidence,
						verdict: i === 1 && !ok ? "fail" : "pass",
					})),
				});
			}
		} else if (tools.has("mm_task_report")) {
			if (!called("mm_task_report"))
				return use("mm_task_report", { summary: "入力が空なら分割前に空配列を返してください。" });
		} else throw Error("Unexpected tool set");
		return fauxAssistantMessage("確認しました。");
	};
	faux.setResponses(Array.from({ length: 60 }, () => respond));
	return {
		models,
		rework() {
			round = 2;
			writer = 0;
			reviewer = 0;
		},
		actions,
	};
}

test("From a Coding goal through investigation, failed QC and corrected files in Roam", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "mm-first-")),
		project = join(root, "invoices"),
		plugin = join(root, "roam");
	const before = process.env.HOME,
		original = ModelRuntime.create;
	let workflowId;
	const first = Promise.withResolvers(),
		script = responses(first, () => workflowId);
	let studio,
		page,
		plans = 0;
	t.after(async () => {
		first.resolve();
		try {
			await studio?.close();
		} finally {
			ModelRuntime.create = original;
			if (before === undefined) delete process.env.HOME;
			else process.env.HOME = before;
			await page?.close(context);
			await rm(root, { recursive: true, force: true });
		}
	});
	await cp(fileURLToPath(new URL("../", import.meta.url)), plugin, {
		recursive: true,
		filter: (p) => basename(p) !== "node_modules",
	});
	execFileSync("git", ["init", "-q", "-b", "main", project]);
	const git = (...args) => execFileSync("git", ["-C", project, ...args], { encoding: "utf8" });
	git("-c", "user.name=Demo", "-c", "user.email=demo@example.org", "commit", "--allow-empty", "-qm", "init");
	page = await openPage(
		{ plugins: [plugin, TEST_MODEL_PROVIDER], as: owner, viewport: { ...PHONE, width: 320, height: 720 } },
		context,
	);
	process.env.HOME = page.server.home;
	await page.server.host.root(async (c) => (await c.get(LocaleChoice, {})).choose("ja", c), context, {
		principal: page.as,
	});
	ModelRuntime.create = async () =>
		plans
			? script.models
			: {
					getModel: (provider, id) => ({ provider, id, input: ["text"] }),
					async completeSimple(model, turn) {
						const request = JSON.parse(turn.messages[0].content).request;
						assert.equal(request, goal);
						plans++;
						return {
							role: "assistant",
							provider: model.provider,
							model: model.id,
							stopReason: "stop",
							content: [
								{
									type: "text",
									text: JSON.stringify({
										message: "準備ができました",
										tasks: [{ project: "invoices", goal, steps: [step] }],
									}),
								},
							],
						};
					},
				};
	studio = await openStudio(
		{
			projects: { invoices: project },
			state: join(root, "state"),
			semanticMemory: false,
			models: [{ provider: "faux", model: "faux-1" }],
		},
		0,
		{ roam: true },
	);
	const b = page.browser;
	const has = async (selector, ms = 18000) => {
		const until = Date.now() + ms;
		while (!(await b.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`))) {
			if (Date.now() > until) assert.fail(`Missing ${selector}`);
			await delay(150);
		}
	};
	const click = async (selector) => {
		await has(selector);
		await b.evaluate(
			`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center',behavior:'instant'})`,
		);
		await b.settled(selector);
		await b.click(selector);
	};
	const observe = async (stage) => {
		console.log("VISIT", stage, await b.evaluate("document.body.innerText.slice(-1350)"));
	};
	const confirm = "[data-things-confirm-go]",
		node = "[data-mm-step=step-1]",
		details = "[data-mm-node=inspector]";
	const approve = async (rework = false) => {
		await has("[data-mm-action=approve]:enabled");
		if (!(await b.evaluate("document.querySelector('[data-mm-action=requests]').parentElement.open")))
			await click("[data-mm-action=requests]");
		if (rework) {
			await has("[data-mm-rework='2']");
			assert.ok((await b.text("[data-mm-rework='2']")).includes(failure));
		} else assert.ok(!(await b.evaluate("!!document.querySelector('[data-mm-rework]')")));
		await click("[data-mm-action=approve]");
		await has(confirm);
		const dialog = await b.evaluate(
			"document.querySelector('[data-things-confirm-go]').closest('[role=dialog],[role=alertdialog]').innerText",
		);
		assert.equal(dialog.includes(failure), rework);
		await observe("approval");
		await click(confirm);
	};
	try {
		const chat = await codingSession(page, "請求書", ["Received a verified graph event."]);
		await page.open(chat);
		const meter = "[data-coding-session] [data-mm-chat=runs][data-state=idle]";
		await has(meter);
		assert.match(await b.text(meter), /実行中\s*0\s*\/\s*32/);
		assert.ok(
			await b.evaluate(`(() => {
			const box = document.querySelector('${meter}').getBoundingClientRect();
			return box.width > 0 && box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
		})()`),
		);
		await click("[data-coding-session] [data-mm-chat=goal]");
		await has("[data-mm-goal=project]");
		assert.equal(await b.evaluate('!!document.querySelector("[data-mm-goal=send],[data-mm-yolo]")'), false);
		await click("[data-mm-goal=project]");
		await click('[data-pick-option="invoices"]');
		await b.wait('!document.querySelector("[data-pick-option]")');

		await b.settled("[data-mm-goal=text]");
		await b.type("[data-mm-goal=text]", goal);
		await has("[data-mm-goal=send]:enabled");
		await has("[data-mm-goal=permissions]");
		assert.match(await b.text("[data-mm-goal=permissions]"), /承認が必要/);
		await observe("new goal");
		await b.settled("[data-mm-goal=manual]");
		for (const setting of ["manual", "updates"]) {
			const visible = await b.evaluate(`(() => {
				const field = document.querySelector('[data-mm-goal=${setting}]');
				const label = document.getElementById(field.getAttribute("aria-labelledby"));
				return label.clientWidth > 0 && label.scrollWidth <= label.clientWidth + 1 &&
					label.scrollHeight <= label.clientHeight + 1;
			})()`);
			assert.ok(visible, `Clipped ${setting} choice on a narrow phone`);
		}
		await click("[data-mm-goal=manual]");
		await click("[data-mm-goal=send]:enabled");
		await click("[data-mm-notice=review] button");
		await has("[data-mm-edit=title]");
		assert.match(await b.text("[data-mm-goal=permissions]"), /承認が必要/);
		await observe("review");
		// Keep conversation updates enabled for this goal.
		await click("[data-mm-goal=start]:enabled");
		await has("[data-mm-open]");
		workflowId = await b.evaluate("document.querySelector('[data-mm-open]').dataset.mmOpen");
		await click("[data-mm-open]");
		await has(node);
		await b.size(DESKTOP);
		assert.ok(await b.evaluate("!document.querySelector('[data-mm-notice=review],[data-mm-goal=start]')"));
		await observe("start");
		await approve();
		await has(`${node}[data-status=running]`);
		await click(`${node} button`);
		await click("[data-mm-node=investigate]");
		await b.type("[data-mm-node=question]", "空欄の場合を追加で確認してください。");
		await click("[data-mm-node=review]:enabled");
		await click(confirm);
		await has("[data-mm-node=cancel]");
		await observe("investigation");
		// The first writer is blocked inside the model until we release it.
		assert.deepEqual((await snapshot(page.server.home))?.runUsage, { running: 1, uncertain: 0, limit: 32 });
		first.resolve();
		await has("[data-mm-node=rework]:enabled", 50000);
		await b.size(PHONE);
		// The decision may appear before scheduling has stopped. Review the
		// paused generation, never silently re-submit an obsolete decision.
		await has("[data-mm-action=resume]:enabled");
		await has("[data-mm-node=rework]:enabled");
		await b.settled("[data-mm-node=rework]");
		await has("[data-mm-node=results]");
		await has("[data-mm-node=investigation-status][data-state=decision]");
		const originalReview = await b.text("[data-mm-node=results]");
		assert.ok(originalReview.includes(failure));
		const failedCommit = await b.text("[data-mm-node=results] > code");
		assert.match(failedCommit, /^[a-f0-9]{40}$/);
		await observe("failure");
		await click("[data-mm-attempt=open]");
		await click("[data-mm-next-effort=implementer]");
		await click("[data-pick-option=high]");
		await click("[data-mm-attempt=auto]");
		await click("[data-mm-attempt=save]");
		await has("[data-mm-attempt=open]");
		await click("[data-mm-attempt=open]");
		await has('[data-mm-attempt=auto][aria-pressed="true"]');
		assert.match(await b.text("[data-mm-next-effort=implementer]"), /high/);
		await click("[data-mm-attempt=save]");
		await has("[data-mm-attempt=open]");
		script.rework();
		await click("[data-mm-node=rework]");
		await has("[data-mm-node=rework-confirm]");
		assert.match(await b.text("[data-mm-node=rework-confirm]"), /再開/);
		await click(confirm);
		await has("[data-mm-node=resume-hint][data-can-resume=true]");
		assert.match(await b.text("[data-mm-node=resume-hint]"), /再開/);
		assert.doesNotMatch(await b.text(details), /再接続を待って|The full requirements/);
		await has("[data-mm-node-receipt=accepted][data-action=rework] button");
		assert.match(await b.text("[data-mm-node-receipt=accepted] button"), /通知を閉じる/);
		await click("[data-mm-node=close]");
		await b.wait(`!document.querySelector('${details}')`);
		await has(`${node}[data-status=ready]`);
		await observe("rework");
		await click("[data-mm-action=resume]:enabled");
		await click(confirm);
		await approve(true);
		await has(`${node}[data-status=passed],${node}[data-status=integrated]`, 35000);
		await click(`${node} button`);
		await has("[data-mm-node=results]");
		const fixedCommit = await b.text("[data-mm-node=results] > code");
		assert.match(fixedCommit, /^[a-f0-9]{40}$/);
		assert.notEqual(fixedCommit, failedCommit);
		const findings = await b.text("[data-mm-node=results]");
		const scope = await b.text("[data-mm-node=details] details");
		assert.equal(scope.split(goal).length - 1, 1, scope);
		assert.match(scope, /外部通信は不要/);
		assert.ok(findings.includes(success) && findings.includes(source) && !findings.includes(failure), findings);
		assert.ok(findings.includes(regressionPath("node", workflowId, "step-1", 2)));
		assert.ok(!findings.includes(regressionPath("node", workflowId, "step-1", 1)));
		assert.match(git("show", `${fixedCommit}:${source}`), /text \? text\.split/);
		await observe("results");
		const db = new DatabaseSync(join(root, "state", "host-invoices", "autopilot.sqlite"), { readOnly: true });
		try {
			const launches = db
				.prepare("SELECT job_json FROM autopilot_launches ORDER BY rowid")
				.all()
				.map((x) => JSON.parse(x.job_json))
				.filter((j) => j.taskId === "step-1");
			const session = (j) =>
				db.prepare("SELECT receipt FROM quality_receipts WHERE stage='pi-root' AND run_id=?").get(j.runId)?.receipt;
			// The investigation planner runs concurrently with the first implementation.
			// Its row can land on either side of the worker launch and has no Pi root.
			assert.deepEqual(
				launches.filter((j) => j.seat === "planner").map((j) => j.model.effort),
				[undefined],
			);
			const jobs = launches.filter((j) => j.seat !== "planner");
			assert.deepEqual(
				jobs.map((j) => [j.seat, j.model.effort]),
				[
					["implementer", undefined],
					["qc", undefined],
					["implementer", "high"],
					["qc", undefined],
				],
			);
			for (const job of jobs) assert.ok(session(job), job.runId);
			assert.equal(session(jobs[0]), session(jobs[2]));
			assert.notEqual(session(jobs[0]), session(jobs[1]));
			assert.notEqual(session(jobs[2]), session(jobs[3]));
		} finally {
			db.close();
		}
		await click("[data-mm-node=close]");
		await observe("graph after QC");
		await has("[data-mm-action=approve]:enabled,[data-mm-overlay] [data-state=completed]", 24000);
		if (await b.evaluate("!!document.querySelector('[data-mm-action=approve]:enabled')")) await approve();
		await has("[data-mm-overlay] [data-state=completed]", 20000);
		await observe("complete");
		await has(`${node} [data-mm-agent=qc][data-result=pass]`);
		assert.deepEqual(
			await b.evaluate(
				`Array.from(document.querySelectorAll('${node} [data-mm-agent]'), el => el.dataset.mmAgent).filter(x=>x!=="planner")`,
			),
			["implementer", "qc", "implementer", "qc"],
		);
		await has(`${node} [data-mm-agent=qc][data-result=fail]`);
		await has(`${node} [data-mm-agent=planner]`);
		await click("[data-mm-participants=open]");
		await has("[data-mm-visit=architect]");
		const roster = await b.text("[data-mm-participants=list]");
		assert.match(roster, /再実装 2/);
		assert.match(roster, /faux\/faux-1/);
		assert.match(roster, /不合格/);
		await observe("participants");
		await page.open(chat);
		await b.wait('document.body.innerText.includes("Received a verified graph event.")');
		await observe("agent delivery");
		await click("[data-mm-home=transcript] [data-mm-home=results]");
		await has("[data-mm-home=verified]");
		assert.ok((await b.text("[data-mm-home=verified]")).includes(fixedCommit));
		await observe("report");
		await click("[data-mm-home=open]");
		await click("[data-mm-home=archive-review]");
		await click(confirm);
		await b.wait('!document.querySelector("[data-mm-home=open]")');
		await page.open(chat);
		await click("[data-mm-home=archive]");
		await click("[data-mm-home=archive-history] summary");
		const history = await b.text("[data-mm-home=archive-history]");
		assert.match(history, /完了/);
		assert.ok(history.includes(fixedCommit));
		await observe("archive");
		console.log("FILES", git("log", "--all", "--format=%s", "--name-only"));
		assert.equal(plans, 1);
	} catch (e) {
		t.diagnostic(JSON.stringify(script.actions));
		await observe("stopped");
		console.log("History", git("log", "--all", "--format=%s", "--name-only"));
		throw e;
	}
});
