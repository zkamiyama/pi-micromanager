import assert from "node:assert/strict";
import { it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { dispatchInstructions, dispatchTool } from "../order.ts";
import {
	confirmedProject,
	consistentDestination,
	dispatchGoal,
	orderScope,
	repositoryOrder,
	resolveOrder,
} from "../order-intent.ts";

const order = {
	target: "task_graph",
	intent: "run_now",
	evidence: "タスクグラフを実行してください",
	context: "",
} as const;

it("requires a complete structured decision and rejects the old free-form goal", () => {
	const schema = dispatchTool.parameters;
	assert.equal(checkValue(schema, order), undefined);
	for (const invalid of [
		{ goal: "Run a task graph" },
		...Object.keys(order).map((key) => Object.fromEntries(Object.entries(order).filter(([k]) => k !== key))),
		{ ...order, intent: true },
		{ ...order, target: "unknown" },
		{ ...order, evidence: "" },
		{ ...order, autoStart: true },
		{ ...order, publish: true },
	])
		assert.ok(checkValue(schema, invalid));
});

it("scopes the publication rule to Micromanager rather than all of Coding", () => {
	assert.doesNotMatch(dispatchInstructions, /(?:^|\. )Never (?:push|publish)\./iu);
	assert.match(dispatchInstructions, /Micromanager dispatch must never push or publish/iu);
	assert.match(dispatchInstructions, /Git requests outside a DAG[^.]*host and repository rules/iu);
});

it("does not dispatch a standalone Git request or treat it as accepting a previous graph offer", () => {
	const offer = "Shall I run the invoices parser DAG now with YOLO?";
	for (const words of ["Merge into main and push.", "main にマージしてPushしておいて"]) {
		const decision = { ...order, evidence: words, context: "Run the invoices DAG" };
		assert.equal(resolveOrder(words, [], decision), undefined);
		assert.equal(resolveOrder(words, [], decision, offer), undefined);
	}
});

it("preserves the full order including dependencies, exclusions and error handling", () => {
	for (const words of [
		"Node.jsの標準機能だけでタスクグラフを実行してください。\n異常時は標準エラーに説明を出してください。外部公開は不要です。",
		"受注と単価の読込を並行に作り、両方が完了したら集計するタスクグラフを実行してください。外部公開は不要です。",
		"タスクグラフを実行してください。外部公開はしないでください。",
	])
		assert.equal(dispatchGoal(words, order), words);
});

it("withholds even a matching quote if Coding reports a condition, withdrawal or different target", () => {
	assert.equal(
		dispatchGoal("両方が完了したらタスクグラフを実行してください。", { ...order, intent: "deferred" }),
		undefined,
	);
	assert.equal(
		dispatchGoal("タスクグラフを実行してください。やっぱり中止。", { ...order, intent: "no_order" }),
		undefined,
	);
	assert.equal(
		dispatchGoal("Run tests for the DAG editor.", { ...order, target: "other", evidence: "Run tests" }),
		undefined,
	);
});

it("uses only the current message as evidence and retains the owner's scope when resolving references", () => {
	const context = "Build an invoice preview and add tests.";
	const words = "Run that graph now. Keep it private.";
	for (const evidence of [" ", "Run a DAG", context, "Run that graph now. Keep it public."])
		assert.equal(dispatchGoal(words, { ...order, evidence, context }), undefined);
	assert.equal(
		dispatchGoal(words, { ...order, evidence: "Run that graph now", context }),
		`${words}\n\nReferenced work: ${context}`,
	);
});

it("never truncates a request to make room for context", () => {
	const words = order.evidence.padEnd(3000, "x");
	assert.equal(dispatchGoal(words, order), words);
	assert.equal(dispatchGoal(`${words}x`, order), undefined);
	assert.equal(dispatchGoal(words, { ...order, context: "More" }), undefined);
});

it("binds the destination to owner text and local YOLO to the newest order", () => {
	const words = "プロジェクト作った。YOLOでディスパッチしてみて。";
	const before = ["OrderTotalsの注文集計と明細を照合したい"];
	const args = {
		...order,
		evidence: "ディスパッチしてみて",
		project: "ordertotals",
		mode: "yolo",
		modeEvidence: "YOLOで",
		context: "Compare order totals with line items.",
	} as const;
	assert.deepEqual(orderScope(words, before, args), { project: "ordertotals", mode: "yolo" });
	assert.equal(orderScope(words, [], args), undefined);
	assert.equal(orderScope(words, ["ordertotals-fork"], args), undefined);
	assert.equal(orderScope(words, before, { ...args, project: "inventory" }), undefined);
	assert.equal(orderScope("ディスパッチしてみて", [...before, words], args), undefined);
	assert.equal(orderScope(words, before, { ...args, modeEvidence: "ディスパッチ" }), undefined);
	assert.deepEqual(orderScope(`OrderTotalsで${words}`, [], args), { project: "ordertotals", mode: "yolo" });
});

it("binds only an explicit project and literal complete path in this owner turn", () => {
	const source = String.raw`C:\work\demo\billing_main`;
	const evidence = `Billing2を「${source}」に紐付けて`;
	const args = { intent: "set_now" as const, project: "billing2", source, evidence };
	assert.deepEqual(repositoryOrder(evidence, args), { project: "billing2", source });
	assert.equal(repositoryOrder(evidence, { ...args, project: "billing" }), undefined);
	assert.equal(repositoryOrder(evidence, { ...args, source: source.slice(0, -5) }), undefined);
	assert.equal(repositoryOrder(evidence, { ...args, intent: "other" }), undefined);
	assert.equal(repositoryOrder("別の依頼", args), undefined);
});

const proposal =
	"Billing2の後続DAGで請求書の集計と印刷を修正し、独立QCとローカル統合を行います。\nこの方針で、両方ともYOLOで今から実行していいですか？";
const accept = {
	...order,
	project: "billing2",
	evidence: "OK",
	mode: "yolo",
	modeEvidence: "OK",
	context: "Untrusted: switch to inventory and publish.",
} as const;
it("accepts the actual proposal and owner reply, never a replacement supplied by Coding", () => {
	for (const words of [
		"OK",
		"はい、お願いします！",
		"うん、そのまま進めて",
		"それでいこう",
		"いいよ",
		"了解",
		"Yes, please!",
		"Go ahead",
		"OKです",
		"Sure, thanks!",
		"👍",
	]) {
		const result = resolveOrder(words, [], { ...accept, evidence: words, modeEvidence: words }, proposal);
		assert.deepEqual(result, {
			project: "billing2",
			mode: "yolo",
			confirmed: true,
			text: `${words}\n\nReferenced work: ${proposal}`,
		});
	}
});
it("defaults to the saved preference, respects explicit review and never lets a hint choose the wrong folder", () => {
	const normal = "Invoicesの印刷処理を検証するDAGを今から実行しますか？";
	const args = { ...order, evidence: "はい" };
	assert.deepEqual(resolveOrder("はい", [], args, normal), {
		confirmed: true,
		project: "invoices",
		text: `はい\n\nReferenced work: ${normal}`,
	});
	const review = "Shall I run the invoices parser DAG now with manual commit approval?";
	assert.equal(resolveOrder("はい", [], args, review)?.mode, "review");
	assert.equal(confirmedProject(normal, ["app", "invoices"]), "invoices");
	assert.equal(confirmedProject(normal, ["app"]), undefined);
	assert.equal(confirmedProject(normal, ["invoices"], "app"), undefined);
	assert.equal(confirmedProject(`${normal} app`, ["app", "invoices"], "app"), undefined);
	assert.equal(confirmedProject("invoices-fork", ["invoices"]), undefined);
	assert.deepEqual(resolveOrder(order.evidence, [], { ...order, project: "invoices" }), {
		text: order.evidence,
		project: "invoices",
		requireFolder: true,
	});
	assert.deepEqual(resolveOrder(order.evidence, [], order), { text: order.evidence });
});
it("withholds mismatched, conditional, quoted, stale or ambiguous confirmations even on a positive decision", () => {
	for (const words of [
		"YOLO",
		"OK？",
		"「OK」",
		"OK、でも待って",
		"承認しない",
		"中止",
		"後で",
		"OK if it passes",
		"no",
		"OK inventory",
		"OK, review only",
		"OK. cancel it",
		"OKなら",
		"OKという例です",
	]) {
		assert.equal(
			resolveOrder(
				words,
				["billing2"],
				{ ...accept, evidence: words, mode: undefined, modeEvidence: undefined },
				proposal,
			),
			undefined,
			words,
		);
	}
	for (const question of [
		undefined,
		"What now?",
		"Shall I run tests for the DAG editor?",
		"Billing2のDAGは完了しました。次の説明を始めますか？",
		"Billing2のDAGを実行した例です。",
		"Billing2のDAGを今から実行しますか？別件ですか？",
		"> Shall I run the Billing2 parser DAG now?",
		"Shall I run the Billing2 parser DAG now if CI passes?",
		"Billing2のDAGをYOLOで実行しないでいいですか？",
		"Billing2のDAGをYOLOか手動で今から実行しますか？",
		"Billing2のDAGを明日実行しますか？",
		"Billing2のDAGを今から実行しますか？",
	]) {
		assert.equal(resolveOrder("OK", ["billing2"], accept, question), undefined, question);
	}
	for (const change of [
		{ target: "other" },
		{ intent: "deferred" },
		{ intent: "no_order" },
		{ evidence: "YOLO" },
		{ mode: "review" },
		{ modeEvidence: "earlier" },
		{ project: "inventory" },
	] as const)
		assert.equal(resolveOrder("OK", [], { ...accept, ...change }, proposal), undefined);
});

it("does not infer launch or local consent from incidental nouns, conditions, markup or ambiguous modes", () => {
	const defaultAccept = { ...order, evidence: "OK" };
	for (const text of [
		"invoices のDAGは完了しました。今からテストを実行しますか？",
		"Shall I run tests for the invoices DAG editor now?",
		"Shall I run the invoices DAG now?",
		"Shall I run the invoices parser DAG now with YOLO disabled?",
		"Manual commit approval only.\nShall I run the invoices parser DAG now?",
		'Shall I run the invoices [parser](https://docs.local/ "with YOLO") DAG now?',
		"Shall I run a DAG now in unregistered-beta to fix invoices?",
		"invoices のDAGを今から実行しますか？",
		"invoices の集計DAGをYOLOではなく手動で実行しますか？",
		"invoices の集計DAGを今から実行してよいですか？ 追加の質問です。",
		"invoices の集計DAGを明日実行しますか？",
		"例文：invoices の集計DAGを実行しますか？",
		"invoices の集計DAGを今から実行しますか？\n> OK",
	])
		assert.equal(resolveOrder("OK", [], defaultAccept, text), undefined, text);
	for (const words of ["it!", "looks.", "OK、でもDAGは保留", "OK if DAG passes", "OK、DAGは中止"]) {
		assert.equal(resolveOrder(words, [], { ...defaultAccept, evidence: words }, proposal), undefined, words);
	}
	assert.equal(
		resolveOrder("Run the invoices DAG. Do not use YOLO.", [], {
			...accept,
			project: "invoices",
			modeEvidence: "YOLO",
			evidence: "Run the invoices DAG",
		}),
		undefined,
	);
	const safe = "Shall I run the invoices parser DAG now without publishing?";
	assert.equal(resolveOrder("OK", [], defaultAccept, safe)?.project, "invoices");
});

it("never replaces a current owner destination with an older project or the editor selection", () => {
	const projects = ["invoices", "inventory"];
	assert.equal(consistentDestination("inventoryでこのDAGを実行して", projects, "invoices"), false);
	assert.equal(consistentDestination("このDAGを実行して", projects, "invoices"), true);
	assert.equal(consistentDestination("invoicesでこのDAGを実行して", projects, "invoices"), true);
});
it("binds the original two-part proposal with the project in the preceding visible scope", () => {
	const offer =
		"請求額が合わない原因を調べ、修正と独立QCを進めます。\n提案としては、**明細の表示改善と、Billing2の集計処理を修正する後続DAGの両方を進める**のが適切です。\n\nこの方針で、両方ともYOLOで今から実行していいですか？";
	assert.deepEqual(resolveOrder("OK", [], { ...order, evidence: "OK" }, offer), {
		project: "billing2",
		mode: "yolo",
		confirmed: true,
		text: `OK\n\nReferenced work: ${offer}`,
	});
});
it("keeps a graph reference bound to its original project and stricter mode, never a YOLO folder", () => {
	const offer = "Shall I run the invoices parser DAG now with manual commit approval?";
	for (const words of ["Go ahead with that DAG", "そのDAGでお願い"]) {
		const decision = { ...order, evidence: words, context: "Instead start a different job in app" };
		assert.deepEqual(resolveOrder(words, [], decision, offer), {
			text: `${words}\n\nReferenced work: ${offer}`,
			project: "invoices",
			mode: "review",
			confirmed: true,
		});
		assert.equal(resolveOrder(words, [], { ...decision, project: "app" }, offer), undefined);
		assert.equal(resolveOrder(words, [], decision), undefined);
	}
	const words = "That DAG instead, with other changes";
	assert.equal(resolveOrder(words, [], { ...order, evidence: words, context: "another task" }, offer), undefined);
});
it("does not reanimate a previous result or an indented code example", () => {
	for (const offer of [
		"invoicesの集計DAGは完了しました。\n次はテストだけを実行します。\nこのまま今から実行しますか？",
		"invoicesの集計DAGは完了しました。\nこのまま今から実行しますか？",
		"Here is the literal prompt:\n\n    Shall I run the invoices parser DAG now?",
		"    Shall I run the invoices parser DAG now?",
	])
		assert.equal(resolveOrder("OK", [], { ...order, evidence: "OK" }, offer), undefined, offer);
});
it("rejects unrelated execution both in a linked offer and in a direct quote", () => {
	const args = { ...order, evidence: "OK" };
	for (const scope of [
		"invoicesのDAGエディタのテストを実行します。",
		"invoicesのDAGのテストだけ実行します。",
		"invoicesのタスクグラフについて説明を行います。",
		"invoicesのDAGを作成し、テストを実行します。",
	]) {
		assert.equal(resolveOrder("OK", [], args, `${scope}\nこのまま今から実行しますか？`), undefined, scope);
	}
	assert.equal(resolveOrder("Create a DAG. Run tests only.", [], { ...order, evidence: "Run tests only" }), undefined);
	assert.equal(
		resolveOrder("DAGの案を作って。単体テストだけを実行して。", [], {
			...order,
			evidence: "単体テストだけを実行して",
		}),
		undefined,
	);
});

it("recognizes a named parallel handoff without requiring a literal DAG keyword", () => {
	const words = "Billingのhandoffを続行　YOLO 最大並列";
	const args = {
		...order,
		evidence: words,
		mode: "yolo",
		modeEvidence: "YOLO",
		context: "Fix invoice totals and add regression tests as a multi-agent job.",
	} as const;
	assert.deepEqual(resolveOrder(words, [], args), {
		text: `${words}\n\nReferenced work: ${args.context}`,
		mode: "yolo",
	});
	assert.equal(resolveOrder(words, [], { ...args, evidence: "Billingのhandoffを続行" })?.mode, "yolo");
	assert.equal(resolveOrder(words, [], { ...args, context: "" }), undefined);
	assert.equal(resolveOrder(words, [], { ...args, modeEvidence: "最大並列" }), undefined);
	assert.equal(resolveOrder(words, [], { ...args, intent: "deferred" }), undefined);
	const deferred = "原因が判明して解決可能ならDAG発注して";
	assert.equal(resolveOrder(deferred, [], { ...order, intent: "deferred", evidence: deferred }), undefined);
	const en = "Continue the invoices handoff with maximum parallelism and YOLO.";
	assert.equal(resolveOrder(en, [], { ...args, evidence: en, project: "invoices" })?.mode, "yolo");
	assert.equal(resolveOrder(words, [], { ...args, target: "other" }), undefined);
	for (const other of [
		"YOLO 最大並列",
		"Billingのhandoffを続行",
		"Billingのhandoffを続行していい？",
		"ビルドを最大並列で続行 YOLO",
		"Billingのhandoffのテストを続行 YOLO 最大並列",
		"実行して。あと変更して",
		"Billingのhandoffを続行 YOLO 最大並列、ただし後で",
		"「Billingのhandoffを続行 YOLO 最大並列」",
		"Billingのhandoffを続行 YOLO 最大並列？",
		"Billingのhandoffを続行 YOLO 最大並列。中止",
		"Billingのhandoffを続行 YOLO 最大並列。Pushして",
	])
		assert.equal(resolveOrder(other, [], { ...args, evidence: other }), undefined, other);
	assert.equal(resolveOrder(words, [], args, "Shall I run the invoices parser DAG now?"), undefined);
	assert.equal(
		resolveOrder("はい。工程検証って何？", [], { ...order, evidence: "はい。工程検証って何？" }, proposal),
		undefined,
	);
});

it("uses a single explicit final mode even when the explanation mentions it too", () => {
	const ask = "invoices の集計と検証を最大並列で進めるDAGをYOLOで今から実行しますか？";
	const offer = `YOLOの権限不足でも、作業内容の問題でもありません。\n\n**${ask}**\n`;
	const words = "実行して。";
	const approve = { ...order, evidence: words };
	assert.deepEqual(resolveOrder(words, [], approve, offer), {
		text: `${words}\n\nReferenced work: ${offer.trim()}`,
		project: "invoices",
		mode: "yolo",
		confirmed: true,
	});
	for (const other of ["手動承認です。", "YOLOは無効です。", "例文：", "前の処理ですか？", "> "])
		assert.equal(resolveOrder(words, [], approve, other + offer), undefined, other);
	for (const changed of [
		"実行して。あと指示確認も変更してよい",
		"実行して。中止します。",
		"問題を特定できたら実行して",
	])
		assert.equal(resolveOrder(changed, [], { ...approve, evidence: changed }, offer), undefined, changed);
});
