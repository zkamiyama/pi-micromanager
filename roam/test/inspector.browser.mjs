// Real Roam, Chromium, Studio, Pi Durable and disposable Git worktrees.
// Only model responses are scripted. Requires Linux with Bubblewrap.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { BACKGROUND_CONTEXT as context, LocaleChoice } from "@earendil-works/pi-roam/v1";
import { DESKTOP, openPage, owner, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { openStudio } from "../../studio/server.mjs";

const request = "請求書の PDF 出力に対応し、印刷プレビューと自動テストを追加してください。";
const instruction = "長い会社名と空欄の住所もテストしてください。";
const step = (title, requirements, after) => ({
	title,
	requirements,
	after,
	constraints: "既存の API を維持する",
	nonGoals: "外部サービスへの送信",
	criteria: ["既存テストが通る", "新しい入力例を検証する"],
});
const steps = [
	step("請求データを整える", "日付と金額の形式を統一する", []),
	step("PDF を生成する", "請求明細を A4 に収める", [1]),
	step("印刷プレビューを追加", "ブラウザで仕上がりを確認できるようにする", [1]),
	step("出力結果をまとめて検証", "両方の画面で金額と宛先を照合する", [2, 3]),
];

test("An owner opens the goal sheet over Coding, follows the graph and steers the selected worker on desktop and phone", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "mm-node-browser-"));
	const plugin = join(root, "roam"),
		project = join(root, "invoices");
	const home = process.env.HOME;
	const previous = ModelRuntime.create;
	const first = Promise.withResolvers(),
		finish = Promise.withResolvers(),
		planning = Promise.withResolvers();
	let studio, page;
	t.after(async () => {
		first.resolve();
		finish.resolve();
		planning.resolve();
		try {
			await studio?.close();
		} finally {
			if (home === undefined) delete process.env.HOME;
			else process.env.HOME = home;
			ModelRuntime.create = previous;
			await page?.close(context);
			await rm(root, { recursive: true, force: true });
		}
	});
	await cp(fileURLToPath(new URL("../", import.meta.url)), plugin, {
		recursive: true,
		filter: (p) => basename(p) !== "node_modules",
	});
	execFileSync("git", ["init", "-q", "-b", "main", project]);
	await writeFile(join(project, "invoice.txt"), "2026-12-23, A-101, 3500\n");
	execFileSync("git", ["-C", project, "add", "invoice.txt"]);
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
	page = await openPage({ plugins: [plugin], as: owner, viewport: DESKTOP }, context);
	const b = page.browser;
	process.env.HOME = page.server.home;
	await page.server.host.root(async (c) => (await c.get(LocaleChoice, {})).choose("ja", c), context, {
		principal: page.as,
	});
	const models = createModels(),
		faux = fauxProvider({ tokensPerSecond: 3, tokenSize: { min: 1, max: 1 } });
	models.setProvider(faux.provider);
	let transcript = "";
	const progress =
		"請求書の日付と金額を読み取りました。通貨の表記をそろえ、PDF と印刷プレビューで同じ形式になるか、空欄を含むデータで確かめています。";
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("read", { path: "invoice.txt" })], { stopReason: "toolUse" }),
		async () => {
			await first.promise;
			return fauxAssistantMessage(progress);
		},
		async ({ messages }) => {
			transcript = JSON.stringify(messages.filter((m) => m.role === "user"));
			await finish.promise;
			return fauxAssistantMessage("確認しました。");
		},
	]);
	let plans = 0;
	ModelRuntime.create = async () =>
		plans
			? models
			: {
					getModel: (provider, id) => ({ provider, id, input: ["text"] }),
					async completeSimple(model, turn) {
						const input = JSON.parse(turn.messages[0].content);
						assert.equal(input.request, request);
						await planning.promise;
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
										message: "計画しました",
										tasks: [{ goal: "請求書の PDF 出力と印刷プレビュー", project: "invoices", steps }],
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
	const has = (selector) => b.wait(`document.querySelector(${JSON.stringify(selector)})`);
	const click = (selector) => b.click(selector);
	const capture = async (name) => {
		await b.evaluate("document.fonts.ready.then(()=>true)");
		await delay(320);
		const overflow = await b.evaluate(
			'document.documentElement.scrollWidth>window.innerWidth+1||Array.from(document.querySelectorAll("[data-mm-dashboard],[data-mm-node=details]")).some(e=>e.scrollWidth>e.clientWidth+1)',
		);
		if (process.env.MM_ROAM_SHOTS) await b.screenshot(join(process.env.MM_ROAM_SHOTS, `${name}.png`));
		assert.equal(overflow, false, name);
	};
	try {
		await page.open("/?app=pi.coding.app");
		await b.settled("[data-mm-chat=goal]");
		await capture("roam-chat");
		await click("[data-mm-chat=goal]");
		await has("[data-mm-goal=sheet] [data-mm-goal=text]");
		await b.type("[data-mm-goal=text]", request);
		await has("[data-mm-goal=send]:enabled");
		await capture("roam-new-goal");
		await click("[data-mm-goal=send]");
		await has("[data-mm-notice=planning]");
		await b.wait('!document.querySelector("[data-mm-goal=sheet]")');
		planning.resolve();
		await has("[data-mm-open]");
		await click("[data-mm-open]");
		await has('[data-mm-step="step-4"]');
		await click("[data-mm-action=approve]");
		await click("[data-things-confirm-go]");
		await has('[data-mm-step="step-1"][data-status=running]');
		const card = '[data-mm-step="step-1"] ';
		const delta = `${card}[data-mm-event=message_delta] bdi`;
		await has(`${card}[data-mm-event=tool_finished]`);
		first.resolve();
		await has(delta);
		const early = await b.evaluate(`document.querySelector('${delta}').textContent`);
		assert.ok(early.length > 0 && progress.startsWith(early) && early !== progress);
		await b.wait(`document.querySelector('${delta}')?.textContent.length>=${Math.max(24, early.length + 1)}`);
		const later = await b.evaluate(`document.querySelector('${delta}').textContent`);
		assert.ok(later.length > early.length && progress.startsWith(later));
		assert.equal(
			await b.evaluate('document.querySelectorAll("[data-mm-step] [data-mm-event=message_delta]").length'),
			1,
		);
		await capture("live-desktop");
		const direction = () => b.evaluate("getComputedStyle(document.querySelector('[data-mm-board]')).flexDirection");
		assert.equal(await direction(), "row");
		await click('[data-mm-step="step-1"] button');
		await has("[data-mm-node=message]");
		await b.type("[data-mm-node=message]", instruction);
		await has("[data-mm-node=details] [data-mm-stream]");
		await capture("live-inspector");
		await click("[data-mm-node=send]");
		await has("[data-mm-node-receipt=accepted]");
		for (let i = 0; i < 150 && !transcript; i++) await delay(100);
		assert.equal(transcript.split(instruction).length, 2);
		await click("[data-mm-node=close]");
		await b.wait(
			`document.querySelector('${card}[data-mm-event=message_completed] bdi')?.textContent===${JSON.stringify(progress)}`,
		);
		assert.ok(!(await b.evaluate(`document.querySelector('${delta}')!==null`)));
		await capture("live-completed");
		await b.size(PHONE);
		await capture("live-phone");
		assert.equal(await direction(), "column");
		await click('[data-mm-step="step-1"] button');
		await has("[role=dialog] [data-mm-node=message]");
		await click("[data-mm-node=followUp]");
		await b.type("[data-mm-node=message]", "郵便番号の先頭の 0 を保持してください。");
		await capture("live-panel-phone");
		await click("[data-mm-node=abort]");
		await has("[data-things-confirm-go]");
		await capture("roam-abort-phone");
		await click("[data-things-confirm-go]");
		// Unblock the scripted provider only once the engine has started stopping.
		await has('[data-mm-step="step-1"][data-status=stopping]');
		finish.resolve();
		await has("[data-mm-node-receipt=accepted]");
		await b.wait('!document.querySelector("[data-mm-node=message]")');
		await b.size(DESKTOP);
		await click("[data-mm-view=models]");
		await has("[data-mm-role=planner]");
		await capture("roam-models");
		await click("[data-mm-view=memory]");
		await has("[data-mm-memory=add]");
		await capture("roam-memory");
		assert.equal(plans, 1);
		await b.leave();
		assert.deepEqual([b.errors, page.server.errors, page.server.pageErrors], [[], [], []]);
	} catch (e) {
		t.diagnostic(await b.evaluate("document.body.innerText.slice(-1500)").catch(() => "no page"));
		t.diagnostic(JSON.stringify([b.errors, page.server.errors, page.server.pageErrors]).slice(0, 700));
		throw e;
	}
});
