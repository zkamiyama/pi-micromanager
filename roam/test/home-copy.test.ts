import assert from "node:assert/strict";
import { it } from "node:test";
import type { HomeCard } from "../home-api.ts";
import { criterion, requirements, wording } from "../home-copy.ts";
import { actionable } from "../inbox-policy.ts";
import { workSummary } from "../owner-state.ts";

const card: HomeCard = {
	id: "question",
	key: "task",
	kind: "paused",
	question: "2 replies are queued. Resume scheduling?",
	advice: "Wait for queued replies and active runs to finish before choosing.",
	options: [],
};

it("keeps the original English copy unless Japanese was explicitly selected", () => {
	assert.deepEqual(wording(card, false, false), { question: card.question, advice: card.advice });
	const japanese = wording(card, true, false);
	assert.equal(japanese.question, "回答 2 件が送信待ちです。自動実行を再開しますか？");
	assert.match(japanese.advice, /回答の送信/);
	assert.equal(
		wording({ ...card, question: "Please keep this exact label." }, true, false).question,
		"Please keep this exact label.",
	);
});

it("does not translate a worker's question even if it matches a built-in prompt", () => {
	const clarification: HomeCard = {
		...card,
		kind: "clarification",
		advice: "Impact: Duration · Alternative: Print · Inspected: invoice.ts",
	};
	assert.deepEqual(wording(clarification, true, true), {
		question: card.question,
		advice: "影響　Duration\n代替案　Print\n確認済み　invoice.ts",
	});
	const scope = "Export invoice\nConstraints: A4\nOut of scope: Notifications";
	assert.equal(requirements(scope, true), "Export invoice\n制約　A4\n対象外　Notifications");
	assert.equal(requirements(scope, false), scope);
	assert.equal(criterion("ファイル名は invoice.pdf", false), "ファイル名は invoice.pdf");
	assert.equal(criterion("Export invoices as PDF", true), "Export invoices as PDF");
});

it("translates complete host verification criteria but leaves edits intact", () => {
	const scope = "The full requirements and constraints hold. No out-of-scope changes or weakened checks.";
	const original = `MM verification v2: portable. Use portable checks only. No external execution or claims of external results. ${scope}`;
	assert.match(criterion(original, true), /隔離環境内/);
	assert.equal(criterion(original, false), original);
	assert.equal(criterion(`${original} extra`, true), `${original} extra`);
	const check = `MM verification v2: project-exclusive-v1. Run the required project check on the clean commit. Hold exclusive access and apply project watchdogs. Preserve limits and prohibitions. Never replay uncertainty. QC must inspect the script and observed output against all targets; exit zero alone is not proof. ${scope}`;
	assert.match(criterion(check, true), /排他制御.*再実行しない.*QC.*終了コード/);
});

it("explains when an approval will leave scheduling paused", () => {
	const approval: HomeCard = {
		...card,
		kind: "permission",
		approval: { action: "git.commit", runId: "try-1", target: "HEAD" },
	};
	assert.match(wording(approval, true, false).advice, /一時停止したまま/);
	assert.match(wording(approval, true, true).advice, /後続の作業/);
});

it("explains a declined attempt in Japanese for both current and earlier Home reports", () => {
	for (const name of ["DAG", "Task Graph"]) {
		const question = `Attempt declined. Scheduling is paused for this ${name}.`;
		const declined = { ...card, kind: "recovery" as const, question };
		assert.equal(wording(declined, false, false).question, question);
		assert.match(wording(declined, true, false).question, /拒否.*一時停止/);
	}
});

it("distinguishes a pause in progress from an invitation to resume", () => {
	const settling = {
		...card,
		question: "Scheduling is paused while active runs finish.",
		advice: "No new steps will start. Check the results before resuming.",
	};
	const japanese = wording(settling, true, false);
	assert.match(japanese.question, /終わるまで/);
	assert.match(japanese.advice, /始まりません/);
});

it("rephrases recorded system advice without changing model-authored replies", () => {
	const advice = "Starting can incur charges for all eligible steps. Other stopped steps stay paused.";
	const saved = { ...card, kind: "paused" as const, advice };
	assert.equal(wording(saved, false, false).advice, "All eligible steps can start. Other stopped steps stay paused.");
	assert.match(wording(saved, true, false).advice, /実行可能な工程/);
	assert.equal(wording({ ...saved, kind: "clarification" }, false, false).advice, advice);
});

it("reports exhaustion without presenting a retry or a success", () => {
	const copy = wording({ ...card, kind: "exhausted" }, true, false);
	assert.equal(actionable("exhausted"), false);
	assert.equal(actionable("intervention"), true);
	assert.deepEqual(workSummary([{ status: "exhausted", active: 0 }]), { running: 0, attention: false });
	assert.equal(workSummary([{ status: "held", active: 0 }]).attention, true);
	assert.match(copy.question, /未達/);
	assert.match(copy.advice, /再試行はできません/);
});
