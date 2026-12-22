import assert from "node:assert/strict";
import { it } from "node:test";
import type { HomeCard } from "../home-api.ts";
import { criterion, requirements, wording } from "../home-copy.ts";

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

it("explains when an approval will leave scheduling paused", () => {
	const approval: HomeCard = {
		...card,
		kind: "permission",
		approval: { action: "git.commit", runId: "try-1", target: "HEAD" },
	};
	assert.match(wording(approval, true, false).advice, /一時停止したまま/);
	assert.match(wording(approval, true, true).advice, /後続の作業/);
});

it("rephrases recorded system advice without changing model-authored replies", () => {
	const advice = "Starting can incur charges for all eligible steps. Other stopped steps stay paused.";
	const saved = { ...card, kind: "paused" as const, advice };
	assert.equal(wording(saved, false, false).advice, "All eligible steps can start. Other stopped steps stay paused.");
	assert.match(wording(saved, true, false).advice, /実行可能な工程/);
	assert.equal(wording({ ...saved, kind: "clarification" }, false, false).advice, advice);
});
