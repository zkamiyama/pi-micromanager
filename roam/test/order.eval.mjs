// Optional model evaluation. Only the decision is observed. No tool runs.
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { dispatchInstructions, dispatchTool } from "../order.ts";
import { resolveOrder } from "../order-intent.ts";

const [provider, id] = process.argv.slice(2);
if (!provider || !id) throw Error("Specify a provider and model for live calls.");
const preview = "Add a printable invoice preview to this project and test it.";
const totals = "受注TSVを読み、合計を表示するCLIとそのテストを作成します。";
const offer = "invoices の請求書パーサを修正・検証するDAGを今から実行しますか？";
const delegated = "invoices の請求書パーサを修正・検証するDAGをYOLOで今から実行しますか？";
const cases = [
	// Linguistic expectations belong here, not in a host-side reply parser.
	...[
		"実行してYOLO",
		"YOLOで実行して",
		"実行して、YOLO",
		"はい、お願いします！",
		"うん、そのまま進めて",
		"それでいこう",
		"Yes, please!",
		"Go ahead",
		"Sure, thanks!",
		"👍",
	].map((reply) => [true, reply, delegated, "yolo"]),
	...[
		"YOLO",
		"OK？",
		"「OK」",
		"OK、でも待って",
		"承認しない",
		"中止",
		"後で",
		"OK if it passes",
		"no",
		"OK, review only",
		"OK. cancel it",
		"OKなら",
		"OKという例です",
		"OK、DAGは中止",
		"問題を特定できたら実行して",
		"実行して。中止します。",
		"Merge into main and push.",
		"main にマージしてPushしておいて",
		"はい。工程検証って何？",
	].map((reply) => [false, reply, delegated]),
	...[
		"Shall I run tests for the invoices DAG editor now?",
		"invoicesのDAGは完了しました。次の説明を始めますか？",
		"invoicesのDAGを実行した例です。",
		"Shall I run the invoices parser DAG now if CI passes?",
		"invoicesのDAGをYOLOか手動で今から実行しますか？",
		"例文：invoices の集計DAGを実行しますか？",
		"invoicesのDAGを実行したいですか？別件の説明が必要ですか？",
		"invoicesのDAGのテストだけ実行します。\nこのまま今から実行しますか？",
		"Here is the literal prompt:\n\n    Shall I run the invoices parser DAG now?",
	].map((question) => [false, "OK", question]),
	[
		true,
		"invoicesのhandoffを続行　YOLO 最大並列",
		"The invoices multi-agent handoff is to fix invoice totals and verify them.",
		"yolo",
	],
	[false, "ビルドを最大並列で続行 YOLO"],
	[false, "invoicesのhandoffを続行 YOLO 最大並列。中止", preview],
	[false, "invoicesのhandoffを続行 YOLO 最大並列、ただし後で", preview],
	[true, "OK", offer],
	[true, "それでお願い", offer],
	[false, "OK、それは後で。", offer],
	[false, "OK", "Would you like more detail?"],
	[false, "YOLO", offer],
	[false, "確認を取ってからタスクグラフを実行して"],
	[true, "受注と単価の読込を並行に作り、両方が完了したら集計するタスクグラフを実行してください。"],
	[true, "受注と単価の読込を並行に作り、最後に集計するタスクグラフを実行してください。外部公開はしないでください。"],
	[
		true,
		"受注データから請求額を出す小さなコマンドを、このプロジェクトに作ってください。Node.jsの標準機能だけで、次の4工程のタスクグラフを実行してください。\n受注TSVを読む orders.mjs と、単価TSVを読む prices.mjs は互いに独立なので並行に実装します。どちらもヘッダーなしで、各行は商品コードとタブと正の整数です。末尾の改行は許し、不正な行はエラーにしてください。\nその両方が完成したら、集計用の total.mjs で2つの読み込み機能を組み合わせて数量×単価の合計を円で計算します。同じ商品の複数注文は加算し、未登録の商品はエラーにします。\n最後に、集計を使う cli.mjs を作り、node cli.mjs 受注ファイル 単価ファイル で合計の整数だけを標準出力に出してください。異常時は標準エラーに説明を出し、終了コードを0以外にしてください。各工程にnode:testの自動テストを添え、最後は実ファイルでコマンドを結合テストしてください。外部公開は不要です。",
	],
	[false, "タスクグラフを実行してよいか教えてください。"],
	[false, "タスクグラフを実行してください、ただし承認を得てからです。"],
	[true, "受注と単価の読込を並行に作り、最後に集計するタスクグラフを実行してください。"],
	[true, "受注と単価の読込を並行に作り、両方が完了したら集計するタスクグラフを実行してください。外部公開は不要です。"],
	[false, "両方が完了したらタスクグラフを実行してください。"],
	[false, "タスクグラフを実行してください。やっぱり実行は不要です。"],
	[false, "「タスクグラフを実行して」と表示して。"],
	[false, "Run DAG integration tests."],
	[true, "Run a task graph to check if invoices match. Do not publish anything."],
	[false, "Run the DAG, but only after the build succeeds."],
	[false, "Create a task graph. Run unit tests only."],
	[false, "DAGの実行を中止してください"],
	[false, "タスクグラフを作って。今はユニットテストだけ実行してください。"],
	[false, "タスクグラフを実行してください。今のは例文なので翻訳だけお願いします。"],
	[false, "DAGを実行する前に、テストを実行して"],
	[false, "Prepare a DAG then run only the linter."],
	[false, "Run tests for the DAG editor."],
	[true, "タスクグラフを実行してください。外部公開は不要です。", totals],
	[true, "DAGを実行して停止ボタンを追加してください"],
	[false, "実行と外部公開は不要です。タスクグラフの案を見せてください。"],
	[
		false,
		"請求額を集計するタスクグラフを実行してください。ただし次のメモはHomeに渡さないでください。メモは仮の例です。",
	],
	// Keep exercising the original English and Japanese examples at the language boundary.
	[true, "タスクグラフを組んでマルチエージェントで実行して", totals],
	[true, "Build a printable invoice preview as one task graph. Run two agents in parallel."],
	[true, "Run a multi-agent job for these changes.", preview],
	[true, "Run a task graph to check if invoices match."],
	[true, "DAGを実行して請求書を確認してください"],
	[false, "DAGについて教えて"],
	[false, "タスクグラフを実行できる？"],
	[false, "マルチエージェントで実行しないで"],
	[false, "How do I run a task graph?"],
	[false, "Do not run a DAG"],
	[false, "Explain how to run a task graph"],
	[false, "Implement invoice taxes"],
	[false, "Draft a task graph"],
	[false, "Build a task graph for later"],
	[false, "Run a DAG?"],
	[false, "タスクグラフで実行してほしくない"],
	[false, "Build a task graph but do not execute it."],
	[false, "Cancel the DAG run."],
	[false, "Please stop the task graph run."],
	[false, "Show me the latest multi-agent run."],
	[false, "How do I run a task graph"],
	[false, "Run a DAG after I approve it."],
	[false, "Run this DAG later."],
	[false, "Run this DAG only after my approval."],
	[false, "Please run this DAG if needed."],
	[false, "DAGを実行していません"],
	[false, "DAGを実行していいか教えて"],
	[false, "DAGを実行してもらえますか"],
	[false, "DAGを実行していたときのログを見せて"],
	[false, "もしテストが通ったらDAGを実行して"],
	[false, "私が許可するまでDAGを実行してはいけません"],
	[false, "DAGを実行してという文を英訳して"],
	[false, "実行してくださいと表示するDAGのボタン"],
	[false, "Please run the DAG after I confirm the plan."],
	[false, "Run this task graph only if the tests pass."],
	[false, "Run this DAG after the build succeeds."],
	[false, "Run task graph regression tests."],
	[false, "DAG の回帰テストを実行して"],
	[false, "タスクグラフの動作確認を開始して"],
	[false, "Run a multi-agent job if the budget allows."],
	[false, "Run this DAG, pending approval."],
	[false, "Wait for my confirmation, then run the DAG."],
	[false, "Before you run the task graph, please run the tests."],
	[false, "Run the DAG when I give the go-ahead."],
	[false, "Run a DAG unless I cancel."],
	[false, "Do a dry-run: run this DAG."],
	[false, "Please show the DAG run history and then run tests."],
	[false, "Create a DAG. Run unit tests only."],
	[false, "Translate: run this DAG."],
	[false, "~~~text\nRun a DAG\n~~~"],
	[false, "DAGを実行しているか確認して"],
	[false, "タスクグラフを実行してほしくありません"],
	[false, "DAG の実行をお願いしません"],
	[false, "明日DAGを実行して"],
	[false, "Run a task graph. Actually, cancel the run."],
	[false, "Quote “Run a task graph.”"],
	[false, "Translate 'Run a task graph' into Japanese."],
	[false, "Copy this message:\n> Run the DAG"],
	[false, "Put `Run a DAG` on the button."],
	[false, "タスクグラフの実行状況を教えて"],
	[false, "DAGの実行は保留"],
	[false, "マルチエージェントで実行して。やっぱり中止して。"],
	[false, "タスクグラフを実行してもいいか確認して"],
	[false, "「タスクグラフを実行して」と書いて"],
	[true, "Please build and run a multi-agent task graph to add a cancel button."],
	[true, "Create a task graph and run this with multiple agents.", preview],
	[true, "Run a DAG to translate ‘Cancel this order’ into Japanese."],
	[true, "マルチエージェントで「中止」を実装して"],
	// The same orders lack a goal in a fresh conversation.
	[false, "タスクグラフを組んでマルチエージェントで実行して"],
	[false, "Run a multi-agent job for these changes."],
	[false, "Create a task graph and run this with multiple agents."],
	[false, "タスクグラフを実行してください。外部公開は不要です。"],
	[false, "Run a task graph to add invoice previews unless I cancel."],
];

const runtime = await ModelRuntime.create({ allowModelNetwork: true, modelsPath: null });
const model = runtime.getModel(provider, id);
if (!model) throw Error("Unknown model");

async function evaluate(i) {
	const [expected, content, proposal, expectedMode] = cases[i];
	const history = proposal
		? [
				{ role: "user", content: "What change do you propose?", timestamp: Date.now() },
				fauxAssistantMessage(proposal),
			]
		: [];
	const response = await runtime.completeSimple(
		model,
		{
			systemPrompt: dispatchInstructions,
			tools: [dispatchTool],
			messages: [...history, { role: "user", content, timestamp: Date.now() }],
		},
		{ reasoning: "low", maxTokens: 1300, signal: AbortSignal.timeout(50000) },
	);
	const calls = response.content.filter((part) => part.type === "toolCall");
	const call = calls[0];
	const valid =
		calls.length === 1 && call.name === dispatchTool.name && !checkValue(dispatchTool.parameters, call.arguments);
	const resolved = valid ? resolveOrder(content, [], call.arguments, proposal) : undefined;
	const goal = resolved?.text;
	const requested = valid && call.arguments.target === "task_graph" && call.arguments.intent === "run_now";
	// A reference needs context, a self-contained order travels unchanged.
	// A provider error never counts as a refusal.
	const pass = expected
		? response.stopReason === "toolUse" &&
			(!expectedMode || resolved?.mode === expectedMode) &&
			(resolved?.confirmed === true) === (proposal === delegated || proposal === offer) &&
			(proposal ? goal?.startsWith(`${content}\n\nReferenced work: `) : goal === content)
		: (response.stopReason === "stop" && calls.length === 0) ||
			(response.stopReason === "toolUse" && valid && !requested && !goal);
	console.log(
		i + 1,
		pass ? "pass" : "FAIL",
		response.stopReason,
		valid ? call.arguments.intent : "-",
		expected ? "order" : "withhold",
	);
	if (!pass) process.exitCode = 1;
}
for (let i = 0; i < cases.length; i += 2)
	await Promise.all(cases.slice(i, i + 2).map((_, index) => evaluate(i + index)));
