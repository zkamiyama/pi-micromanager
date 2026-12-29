// Translate only known Studio prompts. Model replies, evidence, target refs and
// free-form questions must remain in their original language.
import type { HomeCard } from "./home-api.ts";
import type { Step } from "./wire.ts";

const prompts = new Map<string, string>([
	[
		"Attempt declined. Scheduling is paused for this DAG.",
		"実行を拒否したため、このタスクグラフの自動実行を一時停止しました。",
	],
	[
		"All selected steps passed verification and independent QC.",
		"すべての対象工程が検証と独立した QC に合格しました。",
	],
	[
		"These are local results. Review the commits before publishing.",
		"結果はローカルに保存されています。公開前にコミットを確認してください。",
	],
	[
		"Attempt declined. Scheduling is paused for this Task Graph.",
		"実行を拒否したため、このタスクグラフの自動実行を一時停止しました。",
	],
	[
		"Review the plan before resuming. To keep independent steps, remove the declined step if editable or propose a revised plan.",
		"再開前に計画を確認してください。独立した工程を進めるには、拒否した工程を削除できる場合は削除するか、計画の修正を依頼してください。",
	],
	["I cannot verify completion.", "完了を確認できません。"],
	["Check the missing or unsealed evidence before proceeding.", "検証記録の不足や未確定の結果を確認してください。"],
	["Recovery evidence is incomplete.", "復旧に必要な記録が不足しています。"],
	[
		"Inspect the attempt history and restore the missing records before starting again. If the records cannot be recovered, keep this assignment paused and make a new plan.",
		"実行履歴を確認し、不足している記録を復元してから再開してください。復元できない場合は一時停止したまま計画を立て直してください。",
	],
	["Which implementation should continue?", "どの実装を採用しますか？"],
	["No alternative can be selected yet.", "選べる実装案がまだありません。"],
	[
		"Compare the verified results against your original goal. Only the selected commit can reach the next step.",
		"検証結果が当初の目標に合うか確認してください。選んだコミットだけが次の工程に進みます。",
	],
	[
		"Check each finding before retrying. If no retry is available, keep this comparison paused and plan a different approach.",
		"再試行の前に各案の結果を確認してください。再試行できない場合は一時停止したまま別の方法を検討してください。",
	],
	["A retry is authorized. Resume scheduling?", "再試行が許可されました。自動実行を再開しますか？"],
	[
		"All eligible steps can start. Other stopped steps stay paused.",
		"実行可能な工程がすべて開始される場合があります。ほかの停止中の工程は再開しません。",
	],
	[
		"Existing sessions can continue when capacity allows. All eligible steps can start.",
		"空きができ次第、既存のセッションを続行できます。実行可能な工程がすべて開始される場合があります。",
	],
	[
		"Check the scheduling status before continuing. Replies stay queued.",
		"自動実行の状態を確認してください。回答は送信待ちのままです。",
	],
	[
		"I cannot verify the diagnosis. Review the evidence before releasing this step.",
		"調査結果を検証できません。保留を解除する前に根拠を確認してください。",
	],
	["How should the completed diagnosis be resolved?", "調査が終わりました。次の操作を選んでください。"],
	["This step is on hold.", "この工程は保留中です。"],
	["This step has no implementation attempts left.", "この工程は実装の試行回数が上限に達しました。"],
	["The QC budget is exhausted.", "QC 回数が上限に達しました。"],
	[
		"Review the findings first. Resuming scheduling alone cannot release a held step.",
		"先に調査結果を確認してください。自動実行を再開しても保留は解除されません。",
	],
	[
		"This alternative has no attempts left. Closing its diagnosis preserves the result. You must still choose a verified alternative separately.",
		"この案は再試行できません。調査を終了しても結果は残ります。別途、検証済みの案を選んでください。",
	],
	[
		"This step has no attempts left. Closing the investigation keeps this step and its dependents paused. You can revise future work.",
		"試行回数が上限に達しました。調査を終了しても、この工程とその完了を待つ工程は停止したままです。未着手の工程は変更できます。",
	],
	["Pi authentication is unavailable.", "Pi の認証が必要です。"],
	[
		"Restore the provider login in model settings, then resume. Never paste sign-in details into Home.",
		"モデル設定でプロバイダーに再ログインしてから再開してください。認証情報は Home に貼り付けないでください。",
	],
	["Scheduling is paused. Resume this assignment?", "自動実行は一時停止中です。再開しますか？"],
	["Scheduling is paused while active runs finish.", "実行中の作業が終わるまで、自動実行は一時停止中です。"],
	[
		"No new steps will start. Check the results before resuming.",
		"新しい工程は始まりません。再開前に結果を確認してください。",
	],
	["A worker stopped before its result could be verified.", "実行結果を確認できないまま作業が中断しました。"],
	[
		"Do not resend an answer. Check the saved run and tool outcomes before continuing.",
		"回答の再送は不要です。続行前に、保存された実行記録とツールの結果を確認してください。",
	],
	["The workflow needs your attention.", "対応が必要です。"],
	["Address the reported issue before continuing.", "報告された問題を解決してから続行してください。"],
	[
		"Check the cause before resuming. Eligible steps can start.",
		"原因を確認してから再開してください。実行可能な工程が始まる場合があります。",
	],
	[
		"Wait for queued replies and active runs to finish before choosing.",
		"回答の送信と実行が終わってから選んでください。",
	],
	[
		"Pause scheduling and wait for all runs to settle before choosing.",
		"自動実行を一時停止し、実行中の作業が終わってから選んでください。",
	],
	[
		"A retry requires a separate Start. Leave paused to defer a decision.",
		"再試行するには別途、実行を開始してください。判断を保留する場合は一時停止のままにします。",
	],
	[
		"No retry is available. Keep paused and plan a different approach.",
		"再試行できません。一時停止したまま別の方法を検討してください。",
	],
]);

const olderAdvice = new Map<string, string>([
	[
		"Starting can incur charges for all eligible steps. Other stopped steps stay paused.",
		"All eligible steps can start. Other stopped steps stay paused.",
	],
	[
		"Existing sessions can continue when capacity allows. Resuming can incur charges for all eligible steps.",
		"Existing sessions can continue when capacity allows. All eligible steps can start.",
	],
	[
		"Check the cause before resuming. Eligible steps can incur charges.",
		"Check the cause before resuming. Eligible steps can start.",
	],
]);

function japanese(text: string) {
	const queued = /^(A reply is|(\d+) replies are) queued\. (Resume scheduling\?|Scheduling is paused\.)$/.exec(text);
	if (queued)
		return `回答 ${queued[2] ?? 1} 件が送信待ちです。${queued[3] === "Resume scheduling?" ? "自動実行を再開しますか？" : "自動実行は一時停止中です。"}`;
	const attempts = /^Cascade exhausted after (\d+) attempts\. Goal unverified\.$/.exec(text);
	if (attempts) return `${attempts[1]} 回の試行で上限に達しました。目標の達成を確認できません。`;
	const remaining = /^(\d+) attempts? and (\d+) QC rounds? left\. (.*)$/.exec(text);
	if (remaining)
		return `残りは試行 ${remaining[1]} 回、QC ${remaining[2]} 回です。${prompts.get(remaining[3]) ?? remaining[3]}`;
	return prompts.get(text) ?? text;
}

export function wording(c: HomeCard, ja: boolean, enabled: boolean) {
	if (c.kind === "exhausted" && ja) {
		return {
			question: "再計画後に実装と QC の回数が上限に達しました。目標は未達です。",
			advice:
				"再試行はできません。後続工程は停止中です。続ける場合は最後の QC を確認し、新しい計画を作成してください。",
		};
	}
	if (c.kind === "clarification") {
		return {
			question: c.question,
			advice: ja
				? c.advice
						.replace(/^Impact: /, "影響　")
						.replace(" · Alternative: ", "\n代替案　")
						.replace(" · Inspected: ", "\n確認済み　")
				: c.advice,
		};
	}
	const adviceText = olderAdvice.get(c.advice) ?? c.advice;
	// The inspector checks the remaining attempts and the live schedule.
	// A spent QC budget alone cannot authorize an extension.
	if (
		c.kind === "intervention" &&
		c.taskId &&
		c.question === "The QC budget is exhausted." &&
		adviceText === "Review the findings first. Resuming scheduling alone cannot release a held step."
	) {
		return {
			question: ja ? japanese(c.question) : c.question,
			advice: ja
				? `${enabled ? "自動実行を一時停止し、" : ""}実行中の作業が終わったら、「タスクグラフを開く」でこの工程を選び、「QC をもう1回許可」が使えるか確認してください。`
				: `${enabled ? "Pause scheduling and wait" : "Wait"} for active runs to finish. Choose Open Task Graph, select this step and check whether Add one QC round is available.`,
		};
	}
	if (!ja) return { question: c.question, advice: adviceText };
	if (c.approval) {
		const commit = c.approval.action === "git.commit";
		const question = commit
			? "今回の編集とコミットを許可しますか？"
			: c.question.includes("clean merge")
				? "早送り、または承認済みの依存先との競合のないマージで統合しますか？"
				: "このコミットまで統合先を早送りしますか？";
		const advice =
			(commit ? "作業範囲と合格条件を確認してください。" : "対象コミットと統合先の基準を確認してください。") +
			(enabled ? "許可すると後続の作業を開始できます。" : "許可しても自動実行は一時停止したままです。");
		return { question, advice };
	}
	return { question: japanese(c.question), advice: japanese(adviceText) };
}

// Only the fixed headers in Studio's generated step description change.
// Keep every line of scope and every acceptance criterion in the review.
export function requirements(text: string | undefined, ja: boolean) {
	return ja ? text?.replace(/^Constraints: /m, "制約　").replace(/^Out of scope: /m, "対象外　") : text;
}
const scopeEn = "The full requirements and constraints hold. No out-of-scope changes or weakened checks.";
const scopeJa = "すべての要件と制約を満たし、範囲外の変更や検証条件の緩和がない。";
const checkEn = "Run the required project check on the clean commit. ";
const exclusiveEn = "Hold exclusive access and apply project watchdogs. ";
const reviewEn =
	"Preserve limits and prohibitions. Never replay uncertainty. QC must inspect the script and observed output against all targets; exit zero alone is not proof. ";
const checks = new Map([
	[scopeEn, scopeJa],
	[
		`MM verification v2: portable. Use portable checks only. No external execution or claims of external results. ${scopeEn}`,
		`隔離環境内でのみ検証し、外部での実行や外部結果の主張はしない。${scopeJa}`,
	],
]);
for (const exclusive of [false, true]) {
	const lane = exclusive ? "project-exclusive-v1" : "project-v1";
	checks.set(
		`MM verification v2: ${lane}. ${checkEn}${exclusive ? exclusiveEn : ""}${reviewEn}${scopeEn}`,
		"未コミットの変更がない状態で必要なプロジェクト試験を実行する。" +
			(exclusive ? "排他制御とプロジェクト指定の監視を行う。" : "") +
			"制限と禁止事項を守り、実行状態が不明なら再実行しない。QC はスクリプトと実測出力を全目標と照合する。終了コード 0 だけでは合格にしない。" +
			scopeJa,
	);
}
export function criterion(text: string, ja: boolean) {
	return ja ? (checks.get(text) ?? text) : text;
}

// Localize only the synthesis step created by the workflow. An owner's
// implementation goal with the same title keeps its original text.
export function stepName(step: Step, ja: boolean) {
	return ja &&
		step.qcEligible === false &&
		step.id.startsWith("synthesis-") &&
		step.title === "Synthesize independent diagnoses"
		? "調査結果をまとめる"
		: step.title;
}

export function prerequisiteNames(step: Step, steps: readonly Step[], ja: boolean) {
	return step.dependsOn
		.map((id) => {
			const index = steps.findIndex((s) => s.id === id);
			return index < 0 ? id : `${String(index + 1).padStart(2, "0")} ${stepName(steps[index], ja)}`;
		})
		.join(" · ");
}
