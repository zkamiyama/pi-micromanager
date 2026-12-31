// Real Pi, notification pump and Coding page. Studio is a disposable socket
// fixture; only this test session receives the scripted graph notification.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { chmod, mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { BACKGROUND_CONTEXT as context, LocaleChoice } from "@earendil-works/pi-roam/v1";
import { DESKTOP, openPage, owner, PHONE, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { routeGoal } from "../return-server.ts";
import { codingSession } from "./coding-session.mjs";
import { installedPlugin } from "./installed.ts";

test("a delivered Supervisor request reopens in Coding and one tap records approval before resuming once", (t) =>
	delivery(t, false));
test("retry buttons stack above the input on desktop and phone and one tap confirms without Start", (t) =>
	delivery(t, true));

async function delivery(t, retry) {
	const plugin = await installedPlugin(t);
	const page = await openPage({ plugins: [plugin, TEST_MODEL_PROVIDER], as: owner, viewport: PHONE }, context);
	const { server, browser: b } = page;
	const requestId = randomUUID(),
		project = "build",
		workflowId = `wk-b${requestId}-0`,
		taskId = "step-2";
	const target = { project, workflowId, taskId, revision: 30, generation: 5 };
	const qc = { runId: "qc-step-2-5", headSha: "a".repeat(40), verdict: "fail" };
	const step = {
		id: taskId,
		title: "ビルドの計測",
		attempts: 5,
		qcBudget: 6,
		qcRounds: 5,
		qc,
		status: "needs_human",
		role: "implementer",
		dependsOn: [],
	};
	const plan = {
		direction: "ビルドごとに検証する",
		investigations: ["入力の調査", "出力の比較"],
		profile: "test / writer / high",
	};
	const card = {
		id: "b".repeat(64),
		key: "c".repeat(64),
		taskId,
		title: step.title,
		kind: "intervention",
		question: "Supervisor proposed a change of approach.",
		status: "Rebuild decision required",
		options: [],
		advice: "In Task Graph, open step-2.",
		requirements: "[withheld]",
		criteria: ["No regressions"],
	};
	if (retry) {
		Object.assign(card, {
			question: "Cascade exhausted after 5 attempts. Goal unverified.",
			status: "Owner decision required",
			advice: "1 attempt and 1 QC round left. A retry requires a separate Start. Leave paused to defer a decision.",
			requirements: "Match the observed build.",
			options: [
				{ id: "continue", label: "Allow one retry with existing sessions" },
				{ id: "reset-qc", label: "Allow one retry with a fresh QC session" },
				{ id: "reset-all", label: "Allow one retry with fresh writer and QC sessions" },
				{ id: "rethink", label: "Keep paused and reconsider the approach" },
			],
		});
	}
	const writes = [];
	const studio = createServer(async (req, res) => {
		const revision = writes.length ? 31 : 30;
		const running = writes.length === 2;
		const scope = { project, title: "計測の確認", revision, generation: running ? 6 : 5 };
		const flow = {
			...scope,
			id: workflowId,
			scheduling: running ? "running" : "paused",
			canPause: running,
			canResume: !running,
			steps: [writes.length ? { ...step, status: "held" } : step],
			approvals: [],
		};
		if (req.url === "/v1/snapshot")
			return res.end(
				JSON.stringify({
					version: 1,
					mode: "workspace",
					instance: "demo",
					projects: [project],
					flows: [flow],
					truncated: false,
				}),
			);
		let body = "";
		for await (const chunk of req) body += chunk;
		if (req.url === "/v1/command") {
			writes.push(JSON.parse(body));
			return res.end(JSON.stringify({ outcome: "ok" }));
		}
		const { op, payload } = JSON.parse(body);
		const reply = (value) => res.end(JSON.stringify({ ok: true, value: JSON.stringify(value) }));
		switch (op) {
			case "goal.status":
				return reply({ phase: "complete", results: [{ project, workflowId, started: true, existing: false }] });
			case "home.cards":
				return reply({
					...scope,
					workflowId,
					enabled: running,
					complete: false,
					running: 0,
					truncated: false,
					notifyChat: true,
					total: 8,
					passed: 1,
					cards: writes.length ? [] : [card],
				});
			case "node.info":
				return reply({
					criteria: card.criteria,
					qcBudget: 6,
					...(writes.length
						? { amendment: { id: "supervisor-rebuild", status: "activated" } }
						: { rebuild: plan }),
					runs: [{ ...qc, seat: "qc", phase: "sealed" }],
				});
			case "home.reply":
				writes.push(JSON.parse(payload));
				return reply({ status: "accepted" });
			case "node.rebuild":
				writes.push(JSON.parse(payload));
				return reply({ approved: true });
			default:
				writes.push(op ?? req.url);
				res.writeHead(400).end();
		}
	});
	t.after(async () => {
		await page.close(context);
		studio.close();
	});
	const dir = join(server.home, ".config", "pi-micromanager"),
		path = join(dir, "roam.sock");
	await mkdir(dir, { recursive: true, mode: 0o700 });
	studio.listen(path);
	await once(studio, "listening");
	await chmod(path, 0o600);
	const chat = await codingSession(page, "Trace builds", [
		retry ? "Compare the four choices." : "Check the live proposal below.",
	]);
	const session = chat.split("?")[0].split("/").at(-1);
	await server.host.root(
		async (ctx) => {
			await (await ctx.get(LocaleChoice, {})).choose("ja", ctx);
			await routeGoal(
				{
					op: "goal.submit",
					instance: "demo",
					payload: JSON.stringify({
						project,
						requestId,
						replyTo: { workspace: session, session, conversation: "1" },
					}),
				},
				page.as.person,
				ctx,
			);
		},
		context,
		{ principal: page.as },
	);
	const has = (selector) => b.wait(`document.querySelector(${JSON.stringify(selector)})`);
	const click = async (selector) => {
		await has(selector);
		await b.evaluate(
			`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center',behavior:'instant'})`,
		);
		await b.settled(selector);
		await b.click(selector);
	};
	const open = "[data-mm-home=open-proposal]",
		inline = "[data-mm-home=notification] [data-mm-home=proposal]",
		confirm = "[data-things-confirm-go]";
	try {
		await page.open(chat);
		if (retry) {
			const buttons = "[data-mm-retry=composer]";
			const row = "[data-mm-retry=notification]";
			await has(buttons);
			await has(row);
			await page.open(chat);
			await has(row);
			await has(buttons);
			for (const group of [buttons, row]) {
				const labels = await b.evaluate(
					`Array.from(document.querySelectorAll('${group} [data-mm-reply]'), btn=>[btn.dataset.mmReply, btn.getAttribute("aria-label")])`,
				);
				assert.deepEqual(
					labels.map(([id]) => id),
					card.options.map((o) => o.id),
				);
				assert.ok(labels.every(([, label], i) => label.startsWith(`${i + 1}. `)));
				assert.ok(
					await b.evaluate(
						`Array.from(document.querySelectorAll('${group} [data-mm-reply]')).every(btn=>btn.getBoundingClientRect().x>=0 && btn.getBoundingClientRect().right<=innerWidth+1)`,
					),
				);
			}
			for (const viewport of [PHONE, DESKTOP, { ...PHONE, width: 360 }]) {
				await b.size(viewport);
				// Changing the shell width can remount the conversation.
				await page.open(chat);
				await has(buttons);
				await b.settled(buttons);
				if (process.env.MM_ROAM_SHOTS)
					await b.screenshot(join(process.env.MM_ROAM_SHOTS, `roam-retry-${viewport.width}.png`));
				const layout = await b.evaluate(`(() => {
					const panel = document.querySelector("${buttons}");
					const items = [...panel.querySelectorAll("[data-mm-reply]")];
					const field = document.querySelector("[data-composer-field]").getBoundingClientRect();
					const rect = panel.getBoundingClientRect();
					const rows = items.map(item => item.getBoundingClientRect());
					return {
						above: rect.top >= 0 && rect.bottom <= field.top && field.bottom <= innerHeight + 1,
						vertical: rows.every((r,i) => r.height >= 32 && (!i || r.top >= rows[i-1].bottom && Math.abs(r.x-rows[0].x)<1)),
						visible: rows.every((r,i) => r.top >= rect.top && r.bottom <= rect.bottom + 1 &&
							r.width >= rect.width * .9 && items[i].scrollWidth <= items[i].clientWidth + 1),
						below: !!document.querySelector("[data-composer-below] [data-mm-reply]"),
						copy: items.map(item => item.textContent.trim()),
					};
				})()`);
				assert.deepEqual(layout, {
					above: true,
					vertical: true,
					visible: true,
					below: false,
					copy: [
						"1実装と QC のセッションを引き継ぐ",
						"2実装は引き継ぎ、QC だけ新しくする",
						"3実装と QC のセッションを新しくする",
						"4一時停止のまま方針を再検討する",
					],
				});
			}
			const keep = `${buttons} [data-mm-reply=continue]`;
			assert.match(await b.text(buttons), /選択で確定/);
			const terms = await b.evaluate(`document.querySelector("${buttons} details").textContent`);
			assert.match(terms, /残りは試行 1 回/);
			assert.match(terms, /Match the observed build/);
			assert.deepEqual(writes, []);
			await click(keep);
			assert.equal(await b.evaluate(`!!document.querySelector("${confirm}")`), false);
			// Hiding the buttons only proves submission began. Wait for Home to
			// withdraw the decision itself before checking the exact recorded reply.
			await b.wait('!document.querySelector("[data-mm-retry]")');
			assert.deepEqual(writes, [
				{ project, workflowId, revision: 30, generation: 5, id: card.id, choice: "continue" },
			]);
			assert.deepEqual(server.pageErrors, []);
			assert.deepEqual(server.errors, []);
			assert.deepEqual(b.errors, []);
			return;
		}
		await has(open);
		await has(inline);
		assert.match(await b.text(inline), /承認して再開/);
		assert.match(await b.text(inline), /却下して停止を維持/);
		await page.open(chat);
		await has(inline);
		await click(open);
		const sheet = "[role=dialog] [data-mm-home=proposal]";
		await has(sheet);
		for (const field of [plan.direction, ...plan.investigations, plan.profile])
			assert.ok((await b.text(sheet)).includes(field));
		assert.deepEqual(writes, []);
		await click(`${sheet} [data-mm-rebuild=approve]`);
		assert.equal(await b.evaluate(`!!document.querySelector(${JSON.stringify(confirm)})`), false);
		await b.wait(
			`!document.querySelector(${JSON.stringify(open)}) && !document.querySelector(${JSON.stringify(inline)})`,
		);
		await page.open(chat);
		await has("[data-mm-home=transcript]");
		assert.deepEqual(writes, [
			{ ...target, approve: true },
			{ instance: "demo", project, workflowId, revision: 31, generation: 5, action: "resume" },
		]);
		assert.deepEqual(server.pageErrors, []);
		assert.deepEqual(server.errors, []);
		assert.deepEqual(b.errors, []);
	} catch (error) {
		t.diagnostic(
			JSON.stringify([
				await b.evaluate("document.body.innerText.slice(-900)"),
				writes,
				server.errors,
				server.pageErrors,
				b.errors,
			]).slice(0, 1700),
		);
		throw error;
	}
}
