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
import { BACKGROUND_CONTEXT as context, LocaleChoice, RequestInbox, until } from "@earendil-works/pi-roam/v1";
import {
	callAnswer,
	DESKTOP,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { openStudio } from "../../studio/server.mjs";
import { Reminder } from "../inbox.ts";
import { captureSize, verifyJapaneseFont } from "./capture.mjs";
import { codingSession as openCoding } from "./coding-session.mjs";

const japanese = process.env.MM_ROAM_LANGUAGE === "ja";
const copy = (en, ja) => (japanese ? ja : en);
const request = copy(
	"Let customers preview and download invoices as PDFs. Add tests for both outputs.",
	"請求書の PDF 出力に対応し、印刷プレビューと自動テストを追加してください。",
);
const instruction = copy(
	"Test long company names and missing addresses too.",
	"長い会社名と空欄の住所もテストしてください。",
);
const step = (title, requirements, after) => ({
	title,
	requirements,
	after,
	constraints: copy("Keep the existing API.", "既存の API を維持する"),
	nonGoals: copy("Sending data to external services.", "外部サービスへの送信"),
	criteria: [
		copy("Existing tests pass.", "既存テストが通る"),
		copy("New tests cover the sample invoice.", "新しい入力例を検証する"),
	],
});
const plannerStep = (item) => ({ ...item, resource: "portable" });
const steps = [
	step(
		copy("Format invoice data", "請求データを整える"),
		copy("Use consistent dates and currency amounts.", "日付と金額の形式を統一する"),
		[],
	),
	step(
		copy("Generate the PDF", "PDF を生成する"),
		copy("Fit line items within A4 margins.", "請求明細を A4 に収める"),
		[1],
	),
	step(
		copy("Add a print preview", "印刷プレビューを追加"),
		copy("Show the final layout in the browser.", "ブラウザで仕上がりを確認できるようにする"),
		[1],
	),
	step(
		copy("Verify both outputs", "出力結果をまとめて検証"),
		copy("Compare totals and addresses across both formats.", "両方の画面で金額と宛先を照合する"),
		[2, 3],
	),
];

const codingSession = (page, script) => openCoding(page, copy("Invoice export", "請求書の改善"), script);

// Read the owner's native Inbox independently of the transcript component.
async function reminder(page, pending) {
	return page.server.host.root(
		async (ctx) => {
			const inbox = await ctx.get(RequestInbox, {});
			for (;;) {
				const before = inbox.revision.value;
				const { rows } = await inbox.page({ closed: false, limit: 100 }, ctx);
				const matches = rows.filter((r) => r.type === Reminder.name && r.input.kind === "permission");
				assert.ok(matches.length <= 1, "Duplicate approval reminder");
				if (Boolean(matches.length) === pending) return matches[0]?.request;
				await until(inbox.revision, (v) => v !== before, within("Micromanager Inbox change", ctx));
			}
		},
		context,
		{ principal: page.as },
	);
}

// Another Studio client revises the future work while the first worker is still running.
async function extendPlan(studio, workflowId) {
	const dag = async (op, input = {}) => {
		const res = await fetch(`http://${studio.authority}/api/dag.${op}`, {
			method: "POST",
			headers: { "content-type": "application/json", authorization: `Bearer ${studio.secret}` },
			body: JSON.stringify({ project: "invoices", workflowId, ...input }),
		});
		const result = await res.json();
		assert.ok(res.ok, result.error);
		return result;
	};
	const { revision, generation } = await dag("info");
	const { ticket } = await dag("preview", {
		revision,
		generation,
		change: {
			kind: "revise",
			reason: copy("Check page breaks before comparing outputs.", "印刷時の改ページを確認する"),
			add: [
				{
					id: "step-5",
					...step(
						copy("Check page breaks", "改ページを確認"),
						copy("Verify headings on each page of a long invoice.", "複数ページの請求書で見出しを照合する"),
						["step-2", "step-3"],
					),
				},
			],
			remove: [],
			rewire: [{ id: "step-4", after: ["step-5"] }],
		},
	});
	await dag("apply", { ticket });
}

test("An owner approves in the original Coding chat and steers the worker on desktop and phone", async (t) => {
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
	page = await openPage({ plugins: [plugin, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	const b = page.browser;
	await captureSize(b, DESKTOP);
	process.env.HOME = page.server.home;
	if (japanese)
		await page.server.host.root(async (c) => (await c.get(LocaleChoice, {})).choose("ja", c), context, {
			principal: page.as,
		});
	const models = createModels(),
		faux = fauxProvider({ tokensPerSecond: 3, tokenSize: { min: 1, max: 1 } });
	models.setProvider(faux.provider);
	let transcript = "";
	const progress = copy(
		"I read the invoice. I’m checking currency and date formats in both outputs, including missing fields.",
		"請求書の日付と金額を読み取りました。通貨の表記をそろえ、PDF と印刷プレビューで同じ形式になるか、空欄を含むデータで確かめています。",
	);
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("read", { path: "invoice.txt" })], { stopReason: "toolUse" }),
		async () => {
			await first.promise;
			return fauxAssistantMessage(progress);
		},
		async ({ messages }) => {
			transcript = JSON.stringify(messages.filter((m) => m.role === "user"));
			await finish.promise;
			return fauxAssistantMessage(copy("Checked.", "確認しました。"));
		},
	]);
	const question = copy("What should I check before approving?", "この工程で確認することは？");
	const explanation = copy(
		"Check the date and currency formats. This allows a local edit and commit for this step. The API must stay the same.",
		"日付と金額の表記を揃えます。既存 API は変更しません。今回は編集とコミットだけが対象です。",
	);
	let consultations = 0;
	let plans = 0;
	ModelRuntime.create = async () =>
		plans
			? models
			: {
					getModel: (provider, id) => ({ provider, id, input: ["text"] }),
					async completeSimple(model, turn) {
						const input = JSON.parse(turn.messages[0].content);
						if (input.supervisorUpdate) {
							assert.equal(input.ownerReply, question);
							assert.equal(input.supervisorUpdate.operation, "git.commit");
							assert.deepEqual(input.discussion, []);
							consultations++;
							return {
								role: "assistant",
								provider: model.provider,
								model: model.id,
								stopReason: "stop",
								content: [
									{ type: "text", text: JSON.stringify({ message: explanation, recommend: "approved" }) },
								],
							};
						}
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
										message: copy("The plan is ready.", "計画しました"),
										tasks: [
											{
												goal: copy(
													"Add PDF export and print preview to invoices",
													"請求書の PDF 出力と印刷プレビュー",
												),
												project: "invoices",
												steps: steps.map(plannerStep),
											},
										],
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
	const dialog = "[role=dialog][data-mm-node=inspector]";
	const closed = () => b.wait(`!document.querySelector('${dialog}')`);
	const fullScreen = async () => {
		const { x, y, width, height } = await b.box(dialog);
		assert.deepEqual([x, y, width, height], await b.evaluate("[0,0,innerWidth,innerHeight]"));
	};
	const capture = async (name) => {
		await b.evaluate("document.fonts.ready.then(()=>true)");
		await delay(320);
		const overflow = await b.evaluate(
			'document.documentElement.scrollWidth>window.innerWidth+1||Array.from(document.querySelectorAll("[data-mm-dashboard],[data-mm-node=details],[data-mm-home=card]")).some(e=>e.scrollWidth>e.clientWidth+1)',
		);
		if (process.env.MM_ROAM_SHOTS) await b.screenshot(join(process.env.MM_ROAM_SHOTS, `${name}.png`));
		assert.equal(overflow, false, name);
	};
	try {
		const pending = copy("A local commit needs approval.", "ローカルコミットの承認が必要です。");
		const rejected = callAnswer("micromanager_dispatch", {
			basis: "direct",
			mode: "default",
			intent: "run_now",
			target: "task_graph",
			project: "invoices",
			context: "",
			evidence: "git.commit",
		});
		await page.open(await codingSession(page, [rejected, pending, explanation]));
		const goal = "[data-coding-session] [data-mm-chat=goal]";
		await b.settled(goal);
		assert.equal(
			await b.evaluate('document.querySelector("[data-mm-chat=goal]").getAttribute("aria-label")'),
			copy("New goal", "新しい目標"),
		);
		await capture("roam-chat");
		await click(goal);
		await has("[data-mm-goal=project]");
		assert.equal(await b.evaluate('!!document.querySelector("[data-mm-goal=send],[data-mm-yolo]")'), false);
		await click("[data-mm-goal=project]");
		await click('[data-pick-option="invoices"]');
		await b.wait('!document.querySelector("[data-pick-option]")');

		await has("[data-mm-goal=sheet] [data-mm-goal=text]");
		await b.settled("[data-mm-goal=text]");
		await b.type("[data-mm-goal=text]", request);
		assert.equal(await b.evaluate('document.querySelector("[data-mm-goal=text]").value'), request);
		await b.back();
		await b.wait('!document.querySelector("[data-mm-goal=sheet]")');
		await b.reload();
		await b.settled(goal);
		await click(goal);
		await has("[data-mm-goal=sheet] [data-mm-goal=manual]");
		assert.equal(await b.evaluate('document.querySelector("[data-mm-goal=text]").value'), request);
		assert.equal(plans, 0);
		await has("[data-mm-goal=send]:enabled");
		await capture("roam-new-goal");
		if (process.env.MM_ROAM_SHOTS) {
			await captureSize(b, PHONE);
			await has("[data-mm-goal=send]:enabled");
			await b.settled("[data-mm-goal=send]");
			await b.colorScheme("dark");
			if (japanese) await verifyJapaneseFont(b);
			await capture("roam-new-goal-phone");
			await b.colorScheme("light");
			await captureSize(b, DESKTOP);
		}
		await has("[data-mm-goal=send]:enabled");
		await click("[data-mm-goal=send]");
		await has("[data-mm-notice=planning]");
		await b.wait('!document.querySelector("[data-mm-goal=sheet]")');
		planning.resolve();
		await has("[data-mm-open]");
		const workflowId = await b.evaluate('document.querySelector("[data-mm-open]").dataset.mmOpen');
		await click("[data-mm-open-card]");
		await has("[role=dialog] [data-mm-reply=approved]");
		await b.back();
		await b.wait('!document.querySelector("[role=dialog] [data-mm-reply=approved]")');
		await b.wait('!document.querySelector("[data-mm-notice]")');
		const homeCard = "[data-mm-home=transcript]";
		const approval = `${homeCard} [data-mm-reply=approved]`;
		await has(approval);
		const notice = await reminder(page, true);
		await b.reload();
		await has(approval);
		assert.equal(await reminder(page, true), notice);
		assert.equal(await b.evaluate(`document.querySelectorAll("${homeCard}").length`), 1);
		await click(goal);
		await has("[data-mm-goal=sheet] [data-mm-goal=manual]");
		assert.equal(await b.evaluate('document.querySelector("[data-mm-goal=text]").value'), "");
		await b.back();
		await b.wait('!document.querySelector("[data-mm-goal=sheet]")');
		assert.equal(plans, 1);
		assert.ok((await b.text(homeCard)).includes(steps[0].title));
		await capture("roam-home-approval");
		if (process.env.MM_ROAM_SHOTS) {
			await b.colorScheme("dark");
			await captureSize(b, PHONE);
			await b.settled(approval);
			await capture("roam-approval-phone");
			await captureSize(b, DESKTOP);
			await b.colorScheme("light");
		}
		assert.equal(consultations, 0);
		assert.equal(await b.evaluate('!!document.querySelector("[data-mm-home=discuss]")'), false);
		const waitForText = async (text) => b.wait(`document.body.innerText.includes(${JSON.stringify(text)})`);
		await waitForText(pending);
		await b.reload();
		await has(approval);
		await waitForText(pending);
		const composer = "[data-composer-field] [contenteditable=true]";
		await b.settled(composer);
		await b.type(composer, question);
		await b.click("[data-composer-send]");
		await waitForText(explanation);
		assert.equal(await b.evaluate(`document.body.innerText.split(${JSON.stringify(pending)}).length`), 2);
		assert.equal(plans, 1);
		assert.equal(consultations, 0);
		assert.equal(await reminder(page, true), notice);
		await b.colorScheme("dark");
		await capture("roam-home-discussion");
		await captureSize(b, PHONE);
		await has(approval);
		await capture("roam-home-phone");
		await captureSize(b, DESKTOP);
		await b.colorScheme("light");
		await b.evaluate('document.querySelector("[data-mm-reply=approved]").scrollIntoView({block:"center"})');
		await b.settled(approval);
		await click(approval);
		await click("[data-things-confirm-go]");
		await b.wait(`!document.querySelector("${approval}")`);
		await reminder(page, false);
		await page.server.host.root(
			async (ctx) => {
				const closed = await (await ctx.get(RequestInbox, {})).page({ closed: true, limit: 100 }, ctx);
				assert.ok(
					closed.rows.find((row) => row.request === notice)?.youAnswered,
					"Verified owner decision answers its reminder",
				);
			},
			context,
			{ principal: page.as },
		);
		// Closing the confirmation precedes both the receipt and the live
		// worker update. Each can resize the transcript under a pointer.
		await waitForText(copy("Decision recorded", "受け付けました"));
		await has(`${homeCard} [data-mm-home=pause]:enabled`);
		const working = `${copy("Working on", "作業中")} · ${steps[0].title}`;
		await b.wait(`document.querySelector("${homeCard}")?.innerText.includes(${JSON.stringify(working)})`);
		const graphButton = `${homeCard} [data-mm-home=dag]`;
		await b.evaluate(`document.querySelector("${graphButton}").scrollIntoView({block:"center"})`);
		await b.settled(graphButton);
		await click(graphButton);
		await has('[data-mm-step="step-4"]');
		await has('[data-mm-step="step-1"][data-status=running]');
		const card = '[data-mm-step="step-1"] ';
		const delta = `${card}[data-mm-event=message_delta] bdi`;
		await has(`${card}[data-mm-event=tool_finished]`);
		await capture("roam-light-dag");
		await b.colorScheme("dark");
		await capture("roam-dark-before");
		// Observe the first frame in the page. A poll from the driver can miss the entire transition.
		await b.evaluate(`(() => {
			const board = document.querySelector("[data-mm-board]");
			const worker = board.querySelector("[data-mm-step=step-1]");
			const height = worker.offsetHeight;
			const observer = new MutationObserver(() => {
				if (!board.querySelector("[data-mm-step=step-5]")) return;
				observer.disconnect();
				window.workerHeightChange = worker.offsetHeight - height;
				const targets = board.getAnimations({subtree:true}).map(a => a.effect.target);
				window.graphUpdate = ["[data-mm-step=step-5] button","[data-mm-step=step-4] button","path[data-active]"]
					.every(selector => targets.some(target => target.matches(selector)));
			});
			observer.observe(board, {childList:true, subtree:true});
		})()`);
		await extendPlan(studio, workflowId);
		await has('[data-mm-step="step-5"]');
		assert.equal(await b.evaluate("window.graphUpdate"), true);
		assert.ok(await b.evaluate("window.workerHeightChange >= -1"), "Reloading activity collapsed the running card");
		await has(`${card}[data-mm-event=tool_finished]`);
		await capture("roam-dark-after");
		assert.equal(await b.evaluate('document.querySelectorAll("[data-mm-board] path[data-active]").length'), 5);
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
		await capture("roam-dark-dag");
		const direction = () => b.evaluate("getComputedStyle(document.querySelector('[data-mm-board]')).flexDirection");
		assert.equal(await direction(), "row");
		await click('[data-mm-step="step-1"] button');
		await has(`${dialog} [data-mm-node=message]`);
		await click("[data-mm-incidents] summary");
		await b.wait(
			'document.querySelector("[data-mm-incidents]")?.open && !document.querySelector("[data-mm-incidents] output") && !!document.querySelector("[data-mm-incidents] div")',
		);
		await click("[data-mm-incidents] summary");
		await b.type("[data-mm-node=message]", instruction);
		// Plain arrow keys belong to the instruction field. Visiting another step
		// must neither transfer the draft nor send it to the live worker.
		for (const [key, offset] of [
			["ArrowLeft", 1],
			["ArrowRight", 0],
		]) {
			for (const type of ["keyDown", "keyUp"]) {
				await b.call("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: offset ? 37 : 39 });
			}
			assert.ok(await b.evaluate('document.activeElement.matches("[data-mm-node=message]")'));
			assert.equal(await b.evaluate("document.activeElement.selectionStart"), instruction.length - offset);
			assert.equal(await b.evaluate('document.querySelector("[data-mm-graph]").dataset.mmGraph'), "fit");
		}
		await click("[data-mm-node=close]");
		await closed();
		await click('[data-mm-step="step-2"] button');
		await has(`${dialog} [data-mm-node=details]`);
		assert.equal(
			await b.evaluate(`document.querySelector('${dialog}').textContent.includes(${JSON.stringify(instruction)})`),
			false,
		);
		await click("[data-mm-node=close]");
		await closed();
		await click('[data-mm-step="step-1"] button');
		await has(`${dialog} [data-mm-node=message]`);
		assert.equal(await b.evaluate('document.querySelector("[data-mm-node=message]").value'), instruction);
		assert.equal(transcript, "");
		await has("[data-mm-node=details] [data-mm-stream]");
		await capture("roam-dark-inspector");
		await fullScreen();
		await click("[data-mm-node=send]");
		await has("[data-mm-node-receipt=accepted]");
		for (let i = 0; i < 150 && !transcript; i++) await delay(100);
		assert.equal(transcript.split(instruction).length, 2);
		await click("[data-mm-node=close]");
		await closed();
		await b.wait(
			`document.querySelector('${card}[data-mm-event=message_completed] bdi')?.textContent===${JSON.stringify(progress)}`,
		);
		assert.ok(!(await b.evaluate(`document.querySelector('${delta}')!==null`)));
		await capture("live-completed");
		if (process.env.MM_ROAM_SHOTS) {
			await b.colorScheme("light");
			await captureSize(b, { ...DESKTOP, width: 1280, height: 504 });
			await b.settled("[data-mm-board]");
			await capture("roam-workflow");
			await captureSize(b, { ...DESKTOP, width: 1280, height: 820 });
		}
		await b.settled("[data-mm-graph]");
		const logSize = () =>
			b.evaluate(`(() => {
				const text = document.querySelector('${card}[data-mm-event=message_completed] bdi').firstChild;
				const range = document.createRange();
				range.setStart(text, 0);
				range.setEnd(text, 1);
				const {width, height} = range.getBoundingClientRect();
				return [width, height];
			})()`);
		const normal = await logSize();
		const checkFocusedLog = async (name) => {
			await click("[data-mm-focus=next]");
			await has('[data-mm-graph][data-focus="step-1"]');
			await b.settled("[data-mm-graph]");
			const focused = await logSize();
			assert.ok(
				focused.every((size, axis) => size > 0 && Math.abs(size - normal[axis]) < 0.5),
				`Log glyph changed from ${normal} to ${focused} px`,
			);
			if (process.env.MM_ROAM_SHOTS) console.log(name, "Log glyph (px)", normal, focused);
			const log = await b.box(`${card}[data-mm-event=message_completed] bdi`);
			const button = await b.box(`${card}button`);
			assert.ok(log.y >= button.y && log.y + log.height <= button.y + button.height, "Activity must be visible");
			await capture(name);
			await click("[data-mm-focus=fit]");
			await b.settled("[data-mm-graph]");
		};
		await checkFocusedLog("roam-focused");
		if (process.env.MM_ROAM_SHOTS) await b.colorScheme("dark");
		await captureSize(b, { ...PHONE, width: 320, height: 720 });
		await capture("roam-compact");
		await captureSize(b, PHONE);
		await capture("roam-dark-phone");
		await checkFocusedLog("roam-focused-phone");
		assert.equal(await direction(), "column");
		await click('[data-mm-step="step-1"] button');
		await has("[role=dialog] [data-mm-node=message]");
		await click("[data-mm-node=followUp]");
		await b.type(
			"[data-mm-node=message]",
			copy("Keep leading zeros in postal codes.", "郵便番号の先頭の 0 を保持してください。"),
		);
		await capture("roam-dark-inspector-phone");
		await fullScreen();
		await click("[data-mm-node=abort]");
		await has("[data-things-confirm-go]");
		await b.escape();
		await b.wait('!document.querySelector("[data-things-confirm-go]")');
		await has(`${dialog} [data-mm-node=abort]`);
		await click("[data-mm-node=abort]");
		await has("[data-things-confirm-go]");
		await capture("roam-abort-phone");
		await click("[data-things-confirm-go]");
		// Unblock the scripted provider only once the engine has started stopping.
		await has('[data-mm-step="step-1"][data-status=stopping]');
		finish.resolve();
		await has("[data-mm-node-receipt=accepted]");
		await b.wait('!document.querySelector("[data-mm-node=message]")');
		await b.back();
		await closed();
		await captureSize(b, DESKTOP);
		await click("[data-mm-history=open]");
		await has("[data-mm-chain] li:nth-child(2)");
		assert.ok(
			await b.evaluate(
				'Array.from(document.querySelectorAll("[data-mm-chain] li:nth-child(2)")).some(el=>el.textContent.includes("#1 →"))',
			),
		);
		await b.back();
		await b.wait('!document.querySelector("[data-mm-chain]")');
		await click("[data-mm-view=models]");
		await has("[data-mm-role=planner]");
		await capture("roam-models");
		if (process.env.MM_ROAM_SHOTS) {
			await captureSize(b, PHONE);
			await capture("roam-models-phone");
			await captureSize(b, DESKTOP);
		}
		await click("[data-mm-view=memory]");
		await has("[data-mm-memory=add]");
		await capture("roam-memory");
		if (process.env.MM_ROAM_SHOTS) {
			await captureSize(b, PHONE);
			await capture("roam-memory-phone");
			await click("[data-mm-view=overview]");
			await capture("roam-overview-phone");
		}
		assert.equal(plans, 1);
		assert.equal(consultations, 0);
		await b.leave();
		assert.deepEqual([b.errors, page.server.errors, page.server.pageErrors], [[], [], []]);
	} catch (e) {
		t.diagnostic(await b.evaluate("document.body.innerText.slice(-1500)").catch(() => "no page"));
		t.diagnostic(JSON.stringify([b.errors, page.server.errors, page.server.pageErrors]).slice(0, 700));
		throw e;
	}
});

test("Coding dispatches once for a scripted run-now graph decision with evidence from the current owner turn", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "mm-chat-orders-")),
		plugin = join(root, "roam"),
		project = join(root, "invoices");
	const previous = ModelRuntime.create,
		home = process.env.HOME;
	let page, studio;
	t.after(async () => {
		ModelRuntime.create = previous;
		if (home === undefined) delete process.env.HOME;
		else process.env.HOME = home;
		await studio?.close();
		await page?.close(context);
		await rm(root, { recursive: true, force: true });
	});
	await cp(fileURLToPath(new URL("../", import.meta.url)), plugin, {
		recursive: true,
		filter: (p) => basename(p) !== "node_modules",
	});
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
	page = await openPage({ plugins: [plugin, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	process.env.HOME = page.server.home;
	const plans = [];
	ModelRuntime.create = async () => ({
		getModel: (provider, id) => ({ provider, id, input: ["text"] }),
		async completeSimple(_model, turn) {
			const goal = JSON.parse(turn.messages[0].content).request;
			plans.push(goal);
			if (goal.includes("invalid response fixture"))
				return { stopReason: "length", content: [{ type: "text", text: "PRIVATE diagnostics" }] };
			const work = goal.includes("受注")
				? [
						step("受注の読込", "受注ファイルを読み込む", []),
						step("単価の読込", "単価ファイルを読み込む", []),
						step("請求額の集計", "数量と単価の積を合計する", [1, 2]),
					]
				: goal.includes("broken dependency fixture")
					? [step("PRIVATE title", "PRIVATE description", [1])]
					: steps;
			return {
				role: "assistant",
				provider: "faux",
				model: "faux-1",
				stopReason: "stop",
				content: [
					{
						type: "text",
						text: JSON.stringify({
							message: "Ready",
							tasks: [{ project: "invoices", goal, steps: work.map(plannerStep) }],
						}),
					},
				],
			};
		},
	});
	studio = await openStudio(
		{
			projects: { invoices: project },
			newProjectRoot: join(root, "managed"),
			state: join(root, "state"),
			semanticMemory: false,
			models: [{ provider: "faux", model: "faux-1" }],
		},
		0,
		{ roam: true },
	);
	const b = page.browser;
	// Coding decides meaning. The host checks the decision, quote and current turn.
	const dispatch = (intent, evidence, target = "task_graph") =>
		callAnswer("micromanager_dispatch", { target, intent, basis: "direct", mode: "default", evidence, context: "" });
	const english = `Create a task graph and run this with multiple agents. ${request}`;
	await page.open(
		await codingSession(page, [
			dispatch("no_order", "How do I run a task graph?"),
			"No action taken.",
			dispatch("no_order", "中止してください"),
			"No new job.",
			dispatch("deferred", "タスクグラフを実行して"),
			"Waiting for approval.",
			dispatch("run_now", "Create a task graph and run this with multiple agents"),
			"Check Home.",
		]),
	);
	const send = async (text) => {
		const s = "[data-composer-field] [contenteditable=true]";
		await b.settled(s);
		await b.type(s, text);
		await b.click("[data-composer-send]");
	};
	await send("How do I run a task graph?");
	await b.wait('document.body.innerText.includes("No action taken.")');
	assert.equal(plans.length, 0);
	await send("DAGの実行を中止してください");
	await b.wait('document.body.innerText.includes("No new job.")');
	assert.equal(plans.length, 0);
	await send("確認を取ってからタスクグラフを実行して");
	await b.wait('document.body.innerText.includes("Waiting for approval.")');
	assert.equal(plans.length, 0);
	await send(english);
	await b.wait('document.body.innerText.includes("Check Home.")');
	assert.deepEqual(plans, []);
	assert.equal(await b.evaluate('document.querySelectorAll("[data-mm-home=transcript]").length'), 0);
	await page.open(
		await openCoding(
			page,
			"Scoped invoices",
			[dispatch("run_now", "Create a task graph and run this with multiple agents"), "Scoped order received."],
			project,
		),
	);
	const toggle = "[data-mm-chat=bar] [data-mm-yolo=invoices]";
	await b.wait(`document.querySelector('${toggle}')?.getAttribute('aria-checked')==='false'`);
	await b.click(toggle);
	await b.wait(`document.querySelector('${toggle}')?.getAttribute('aria-checked')==='true'`);
	await b.click("[data-mm-chat=dag]");
	await b.wait('document.querySelector("[data-mm-order=project]")?.textContent.includes("invoices")');
	await b.click("[data-mm-order=back]");
	await send(english);
	await b.wait('document.querySelector("[data-mm-home=transcript] [data-mm-home=dag]")');
	const { snapshot: modeSnapshot } = await import("../bridge.ts");
	assert.equal((await modeSnapshot(page.server.home)).localModes.find((m) => m.project === "invoices").enabled, true);
	assert.equal(plans.length, 1);
	assert.equal(await b.evaluate('document.querySelectorAll("[data-mm-home=transcript]").length'), 1);

	const imperative = "タスクグラフを実行してください";
	const run = dispatch("run_now", imperative);
	const deferred = dispatch("deferred", imperative);
	const withheld = [
		["タスクグラフを実行してよいか教えてください。", dispatch("no_order", "教えてください")],
		["タスクグラフを実行してください、ただし承認を得てからです。", deferred],
		["両方が完了したらタスクグラフを実行してください。", deferred],
		["今の進捗を教えてください。", run], // The quote belongs to the previous turn.
		["単体テストを実行してください。", dispatch("run_now", "単体テストを実行してください", "other")],
	];
	const script = withheld.flatMap(([, tool], i) => [tool, `No dispatch ${i}.`]);
	await page.open(await openCoding(page, "受注集計", [...script, run, run, "Order received."], project));
	for (const [i, [words]] of withheld.entries()) {
		await send(words);
		await b.wait(`document.body.innerText.includes("No dispatch ${i}.")`);
		assert.equal(plans.length, 1, words);
	}
	assert.equal(await b.evaluate('document.querySelectorAll("[data-mm-home=transcript]").length'), 0);
	// A short quote and a retry must deliver the entire request exactly once.
	const order =
		"受注と単価の読込を並行に作り、両方が完了したら集計するタスクグラフを実行してください。外部公開は不要です。";
	await send(order);
	await b.wait('document.body.innerText.includes("Order received.")');
	await b.wait('document.querySelector("[data-mm-home=transcript] [data-mm-home=dag]")');
	assert.deepEqual(plans, [english, order]);
	assert.equal(await b.evaluate('document.querySelectorAll("[data-mm-home=transcript]").length'), 1);

	const direct = callAnswer("micromanager_dispatch", {
		basis: "direct",
		target: "task_graph",
		intent: "run_now",
		project: "invoices",
		evidence: "ディスパッチしてみて",
		context: "Check the invoice parser.",
		mode: "yolo",
		modeEvidence: "YOLOで",
	});
	await page.open(
		await codingSession(page, [
			"Understood.",
			direct,
			direct,
			"Named order received.",
			callAnswer("micromanager_status", { evidence: "進捗を確認" }),
			"Checked progress.",
		]),
	);
	await send("Invoicesで請求書パーサのテストをしたい。");
	await b.wait('document.body.innerText.includes("Understood.")');
	const follow = "プロジェクト作った。YOLOでディスパッチしてみて。";
	await send(follow);
	await b.wait('document.body.innerText.includes("Named order received.")');
	assert.deepEqual(plans, [english, order, `${follow}\n\nReferenced work: Check the invoice parser.`]);
	await b.wait('document.querySelector("[data-mm-home=transcript] [data-mm-home=dag]")');

	await send("進捗を確認して");
	await b.wait('document.body.innerText.includes("Checked progress.")');
	assert.equal(plans.length, 3);
	const { codingStatus } = await import("../coding-status.ts");
	const { snapshot, work } = await import("../bridge.ts");
	const state = await snapshot(page.server.home);
	const flow = state.flows.at(-1);
	const session = "test-session";
	const principal = { kind: "worker", session };
	const query = { person: page.as.person, conversation: "here", workflow: flow.id, task: "step-1" };
	let authorized = true;
	const ctx = {
		get: async () => ({
			owner: { value: authorized },
			lookup: async () => ({ origin: { session, workspace: session, conversation: "here" } }),
		}),
	};
	const read = (q) => codingStatus(page.server.home, principal, { ...query, ...q }, ctx);
	const result = JSON.parse(await read({}));
	assert.equal(result.graphs.length, 1);
	assert.equal(result.graphs[0].workflowId, flow.id);
	assert.equal(result.graphs[0].detail.task, "step-1");
	assert.equal(result.graphs[0].steps.length, 1);
	assert.match(await read({ conversation: "elsewhere" }), /No verified/);
	authorized = false;
	assert.match(await read({}), /No verified/);
	const create = await work(page.server.home, {
		instance: state.instance,
		op: "goal.create",
		payload: JSON.stringify({ project: "demo" }),
	});
	assert.equal(create.ok, true);
	// A fresh global chat has no folder or named owner project. A bare reply
	// cannot launch on its own; it must accept this conversation's actual offer.
	const proposal = "invoices の請求書パーサを修正・検証するDAGをYOLOで今から実行しますか？";
	const accepted = (context, evidence, mode) =>
		callAnswer("micromanager_dispatch", {
			target: "task_graph",
			intent: "run_now",
			basis: "accept",
			project: "invoices",
			evidence,
			context,
			mode,
			...(mode === "yolo" ? { modeEvidence: "YOLO" } : {}),
		});
	const yes = accepted(proposal, "実行してYOLO", "yolo");
	await page.open(
		await codingSession(page, [
			yes,
			"No prior question.",
			"説明は以上です。",
			yes,
			"No launch question.",
			proposal,
			yes,
			yes,
			"Acceptance checked.",
			yes,
			"No reuse.",
		]),
	);
	await send("実行してYOLO");
	await b.wait('document.body.innerText.includes("No prior question.")');
	await send("詳しく説明して");
	await b.wait('document.body.innerText.includes("説明は以上です。")');
	await send("実行してYOLO");
	await b.wait('document.body.innerText.includes("No launch question.")');
	assert.equal(plans.length, 3);
	await send("じゃあその件も解決すべきじゃない？");
	await b.wait(`document.body.innerText.includes(${JSON.stringify(proposal)})`);
	await send("実行してYOLO");
	await b.wait('document.body.innerText.includes("Acceptance checked.")');
	assert.equal(plans.length, 4);
	assert.equal(plans[3], `実行してYOLO\n\nReferenced work: ${proposal}`);
	await b.wait('document.querySelector("[data-mm-home=transcript] [data-mm-home=dag]")');
	await send("実行してYOLO");
	await b.wait('document.body.innerText.includes("No reuse.")');
	assert.equal(plans.length, 4);
	// The owner input can leave the 32-entry window in a long investigation.
	// Keep the preceding short case as a separate check of normal dispatch.
	const longer = "invoices の請求書の再計算を修正するDAGを今から実行しますか？";
	await page.open(
		await codingSession(page, [
			...Array.from({ length: 17 }, () => callAnswer("micromanager_status", { evidence: "進捗を調べて" })),
			longer,
			accepted(longer, "OK", "default"),
			"Long response checked.",
		]),
	);
	await send("進捗を調べて");
	await b.wait(`document.body.innerText.includes(${JSON.stringify(longer)})`);
	await send("OK");
	await b.wait('document.body.innerText.includes("Long response checked.")');
	assert.equal(plans.length, 5);
	assert.equal(plans[4], `OK\n\nReferenced work: ${longer}`);
	// A provider length stop has no DAG. Read it through the real socket,
	// require the same recipient, and never issue another submit.
	const failure = "Run the invoices DAG now for the invalid response fixture.";
	const start = callAnswer("micromanager_dispatch", {
		basis: "direct",
		mode: "default",
		target: "task_graph",
		intent: "run_now",
		project: "invoices",
		evidence: "Run the invoices DAG now",
		context: "",
	});
	await page.open(
		await codingSession(page, [
			start,
			"Fixture checked.",
			callAnswer("micromanager_status", { evidence: "Which launch failed?" }),
			"Read only.",
		]),
	);
	await send(failure);
	await b.wait('document.body.innerText.includes("Fixture checked.")');
	assert.equal(plans.length, 6);
	const { pullLaunches } = await import("../bridge.ts");
	const latest = (await pullLaunches(page.server.home, state.instance)).items[0];
	assert.equal(latest.failedAt, "model_limit");
	assert.equal(latest.reason.code, "model_limit");
	assert.match(latest.diagnosis, /output limit/);
	assert.equal(latest.batch, false);
	const only = { task: undefined, workflow: undefined, requestId: latest.requestId };
	assert.match(await read(only), /No verified/);
	authorized = true;
	assert.match(await read({ ...only, conversation: "elsewhere" }), /No verified/);
	const failed = JSON.parse(await read(only));
	assert.equal(latest.plannerCalls, undefined);
	const { plannerCalls, ...report } = failed.launches[0];
	assert.deepEqual([report], [latest]);
	assert.equal(plannerCalls.length, 1);
	assert.equal(plannerCalls[0].outcome, "limit");
	assert.equal(plannerCalls[0].budgetMs, 180_000);
	assert.ok(plannerCalls[0].startedAt > 0 && plannerCalls[0].elapsedMs >= 0);
	assert.deepEqual(failed.graphs, []);
	assert.doesNotMatch(JSON.stringify(failed), /PRIVATE|fixture/);
	await send("Which launch failed?");
	await b.wait('document.body.innerText.includes("Read only.")');
	assert.equal(plans.length, 6);
	assert.equal((await snapshot(page.server.home)).flows.length, state.flows.length + 2);

	// The worker resolves a multi-agent follow-up without a literal DAG noun.
	// A failed plan must return its exact, sanitized rejection through the real socket.
	const handoff = "invoicesのhandoffを続行　YOLO 最大並列";
	const continuation = callAnswer("micromanager_dispatch", {
		basis: "direct",
		target: "task_graph",
		intent: "run_now",
		project: "invoices",
		evidence: handoff,
		context: "broken dependency fixture",
		mode: "yolo",
		modeEvidence: "YOLO",
	});
	await page.open(await codingSession(page, ["Handoff noted.", continuation, "Dependency checked."]));
	await send("The invoices handoff refers to the broken dependency fixture.");
	await b.wait('document.body.innerText.includes("Handoff noted.")');
	await send(handoff);
	await b.wait('document.body.innerText.includes("Dependency checked.")');
	assert.equal(plans.length, 7);
	assert.equal(plans[6], `${handoff}\n\nReferenced work: broken dependency fixture`);
	const rejected = (await pullLaunches(page.server.home, state.instance)).items[0];
	assert.equal(rejected.failedAt, "steps");
	assert.deepEqual(rejected.reason, { code: "invalid_dependencies", task: 1, step: 1 });
	assert.match(rejected.diagnosis, /Step 1.*earlier step numbers/);
	const queryRejection = { ...only, requestId: rejected.requestId };
	assert.match(await read({ ...queryRejection, conversation: "elsewhere" }), /No verified/);
	const status = JSON.parse(await read(queryRejection));
	const { plannerCalls: history, ...summary } = status.launches[0];
	assert.deepEqual([summary], [rejected]);
	assert.equal(history.length, 1);
	assert.equal(history[0].outcome, "response");
	assert.deepEqual(status.graphs, []);
	assert.doesNotMatch(JSON.stringify(status), /PRIVATE|fixture|handoff/);
	await b.click("[data-mm-home=archive]");
	await b.wait('document.querySelector("[data-mm-home=launch-failures]")');
	await b.click("[data-mm-home=launch-failures]");
	await b.wait(
		`document.querySelector("[data-mm-home=archive-history]")?.textContent.includes("${rejected.requestId}")`,
	);
	const output = await b.evaluate('document.querySelector("[data-mm-home=archive-history]").textContent');
	assert.match(output, /invalid_dependencies/);
	assert.doesNotMatch(output, /model_limit|PRIVATE|fixture|handoff/);
	assert.equal(plans.length, 7);
	assert.equal((await snapshot(page.server.home)).flows.length, state.flows.length + 2);

	const source = join(root, "source repo");
	execFileSync("git", ["clone", "-q", project, source]);
	const evidence = `Demo に「${source}」を紐付けて`;
	const link = callAnswer("micromanager_set_repository", { intent: "set_now", source, project: "demo", evidence });
	await page.open(await codingSession(page, [link, "Wrong turn rejected.", link, "Binding checked."]));
	await send("リンクしないで");
	await b.wait('document.body.innerText.includes("Wrong turn rejected.")');
	const readRepository = async () =>
		JSON.parse(
			(
				await work(page.server.home, {
					instance: state.instance,
					op: "repository.get",
					payload: JSON.stringify({ project: "demo" }),
				})
			).value,
		);
	assert.equal((await readRepository()).default, true);
	await send(evidence);
	await b.wait('document.body.innerText.includes("Binding checked.")');
	assert.equal((await readRepository()).source, source);
});
