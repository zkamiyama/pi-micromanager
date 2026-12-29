// The standalone plugin owns the wording. No model output, exception string,
// project name or executable instruction is accepted from the wire.
import { checkValue, int, obj, oneOf, opt, type Static } from "@earendil-works/pi-roam/v1";

const planWide = new Set([
	"invalid_goal",
	"invalid_scope",
	"multiple_graphs",
	"invalid_step_count",
	"ambiguous_profile",
	"profile_conflict",
	"physical_missing",
	"verification_unavailable",
]);
const reasons = {
	provider_failed: {
		stage: "provider",
		field: "provider",
		en: "Planner request failed. Check connectivity and sign-in.",
		ja: "Plannerの呼び出しに失敗しました。接続と認証を確認してください。",
	},
	model_limit: {
		stage: "model_limit",
		field: "response",
		en: "The planner reached its output limit. Reduce the size of the plan.",
		ja: "Plannerが出力上限に達しました。計画を小さく分けてください。",
	},
	model_error: {
		stage: "model_error",
		field: "response",
		en: "The model reported an error or cancellation. Check the provider status.",
		ja: "モデルがエラーまたは中断を報告しました。提供元の状態を確認してください。",
	},
	model_timeout: {
		stage: "model_error",
		field: "deadline",
		en: "The local Planner call deadline expired. Check the recorded call timings.",
		ja: "Plannerの呼び出しが制限時間に達しました。各呼び出しの所要時間を確認してください。",
	},
	model_cancelled: {
		stage: "model_error",
		field: "response",
		en: "The SDK reported cancellation before the local deadline. Check provider and session status.",
		ja: "制限時間内にSDKが中断を報告しました。提供元とセッションの状態を確認してください。",
	},
	model_provider_error: {
		stage: "model_error",
		field: "response",
		en: "The SDK returned an error response. Check provider availability and sign-in.",
		ja: "SDKがエラー応答を返しました。提供元の稼働状況と認証を確認してください。",
	},
	document_timeout: {
		stage: "context",
		field: "document",
		en: "The local document read deadline expired. Check repository responsiveness.",
		ja: "資料の読み取りが制限時間に達しました。リポジトリの応答を確認してください。",
	},
	document_failed: {
		stage: "context",
		field: "document",
		en: "Project document verification failed. Check the selected source and HEAD.",
		ja: "資料の検証に失敗しました。選択したリポジトリとHEADを確認してください。",
	},
	invalid_response: {
		stage: "decode",
		field: "response",
		en: "The response was not one readable plan. Check the structured output format.",
		ja: "計画を1件の構造化データとして読み取れません。応答形式を確認してください。",
	},
	invalid_tasks: {
		stage: "validation",
		field: "tasks",
		en: "Expected a list of at most six proposals. Check the task list.",
		ja: "計画の一覧が不正です。6件以内で指定してください。",
	},
	invalid_message: {
		stage: "validation",
		field: "message",
		en: "Use a nonempty plan summary of at most 3,000 characters.",
		ja: "計画の概要は1〜3,000文字で指定してください。",
	},
	wrong_destination: {
		stage: "destination",
		field: "project",
		en: "The plan does not match the selected project. Check the destination.",
		ja: "計画と選択中のプロジェクトが一致しません。発注先を確認してください。",
	},
	unknown_project: {
		stage: "destination",
		field: "project",
		en: "Unknown or invalid project. Check the registered project ID.",
		ja: "プロジェクトが不明です。登録済みのIDを確認してください。",
	},
	invalid_goal: {
		stage: "steps",
		field: "goal",
		en: "Use a nonempty goal of at most 2,000 characters.",
		ja: "目標は1〜2,000文字で指定してください。",
	},
	invalid_scope: {
		stage: "steps",
		field: "project",
		en: "Verification requires a single project. Select it in New goal.",
		ja: "検証の対象が不明です。新しい目標でプロジェクトを選択してください。",
	},
	multiple_graphs: {
		stage: "steps",
		field: "tasks",
		en: "Use one graph with explicit joins for the verification plan.",
		ja: "検証計画は1つのDAGにまとめ、必要な合流先を指定してください。",
	},
	invalid_step_count: {
		stage: "steps",
		field: "steps",
		en: "Use 1–8 initial steps per graph, independent of the run limit.",
		ja: "初期工程は1グラフあたり1〜8件です。同時実行上限とは別です。",
	},
	invalid_step: {
		stage: "steps",
		field: "steps",
		en: "Expected a structured implementation step. Check the plan format.",
		ja: "工程の形式が不正です。実装工程の各項目を確認してください。",
	},
	invalid_title: {
		stage: "steps",
		field: "title",
		en: "Use a nonempty title of at most 150 characters.",
		ja: "工程名は1〜150文字で指定してください。",
	},
	invalid_requirements: {
		stage: "steps",
		field: "requirements",
		en: "Use nonempty requirements of at most 750 characters.",
		ja: "要件は1〜750文字で指定してください。",
	},
	invalid_constraints: {
		stage: "steps",
		field: "constraints",
		en: "Provide constraints within 350 characters including the host lane label. Do not insert the label yourself.",
		ja: "制約は必須です。ホストが付ける検証ラベルを含めて350文字以内にし、ラベルを手入力しないでください。",
	},
	invalid_non_goals: {
		stage: "steps",
		field: "nonGoals",
		en: "Describe exclusions in 1–350 characters.",
		ja: "対象外の内容は1〜350文字で指定してください。",
	},
	invalid_criteria: {
		stage: "steps",
		field: "criteria",
		en: "Provide 2–6 distinct acceptance criteria.",
		ja: "重複しない合格基準を2〜6件指定してください。",
	},
	invalid_criterion: {
		stage: "steps",
		field: "criteria",
		en: "Use 1–350 characters per acceptance criterion.",
		ja: "各合格基準は1〜350文字で指定してください。",
	},
	invalid_dependencies: {
		stage: "steps",
		field: "after",
		en: "Use distinct earlier step numbers starting at 1. Leave independent steps unblocked.",
		ja: "依存先には1から始まる前の工程番号を重複なく指定してください。独立工程は依存先を空にします。",
	},
	invalid_resource: {
		stage: "steps",
		field: "resource",
		en: "The plan did not select a valid execution environment. Each step needs one of the listed resources.",
		ja: "計画の実行環境が未指定または不明です。各工程に候補のリソースを1つ指定してください。",
	},
	invalid_lane: {
		stage: "steps",
		field: "constraints",
		en: "The verification label is missing or invalid for this plan. Review the original verification requirements.",
		ja: "検証ラベルがないか、この計画では使用できません。元の検証条件を確認してください。",
	},
	profile_unavailable: {
		stage: "steps",
		field: "resource",
		en: "The required verification profile is unavailable. Check the project’s setup. Do not substitute another profile.",
		ja: "必要な検証プロファイルが利用できません。別のプロファイルで代替せず、プロジェクトの設定を確認してください。",
	},
	windows_unavailable: {
		stage: "steps",
		field: "resource",
		en: "Windows verification is unavailable. Check the project’s trusted Windows setup.",
		ja: "Windows検証が利用できません。対象プロジェクトのWindows検証環境と信頼設定を確認してください。",
	},
	reserved_criteria: {
		stage: "steps",
		field: "criteria",
		en: "Verification criteria are supplied by the host. Remove reserved labels.",
		ja: "ホスト専用の検証基準が含まれています。予約済みのラベルを外してください。",
	},
	profile_separate: {
		stage: "steps",
		field: "criteria",
		en: "An acceptance criterion needs a different verification profile. Put that check in a separate step.",
		ja: "合格基準に別の検証プロファイルが必要です。その検証は別の工程に分けてください。",
	},
	ambiguous_profile: {
		stage: "steps",
		field: "resource",
		en: "The verification request is ambiguous. List required and excluded profiles separately.",
		ja: "検証条件が曖昧です。必須のプロファイルと除外するプロファイルを分けて指定してください。",
	},
	profile_conflict: {
		stage: "steps",
		field: "resource",
		en: "The plan conflicts with the request. Check which verification profiles are required or excluded.",
		ja: "検証プロファイルの指定が依頼と矛盾しています。必須・除外の条件に計画を合わせてください。",
	},
	physical_excluded: {
		stage: "steps",
		field: "resource",
		en: "The plan uses an excluded resource. Respect the original restriction.",
		ja: "依頼で除外されたリソースが計画に含まれています。元の制約を守ってください。",
	},
	physical_missing: {
		stage: "steps",
		field: "resource",
		en: "A required measurement is missing. Check that the requested profile is available.",
		ja: "必要な実測工程がありません。対応する検証機能の有無を確認してください。",
	},
	windows_excluded: {
		stage: "steps",
		field: "resource",
		en: "The plan includes excluded Windows work. Respect the original restriction.",
		ja: "禁止されたWindows工程が含まれています。元の制約を維持してください。",
	},
	profile_not_requested: {
		stage: "steps",
		field: "resource",
		en: "This verification profile was not explicitly requested. Do not substitute it for another check.",
		ja: "この検証プロファイルは明示的に依頼されていません。他の検証の代わりには使えません。",
	},
	verification_unavailable: {
		stage: "steps",
		field: "resource",
		en: "Check that the writer and independent QC support guarded verification in managed worktrees.",
		ja: "実装担当と独立QCが管理下の作業ツリーで指定の検証に対応しているか確認してください。",
	},
} as const;

type Code = keyof typeof reasons;
const codes = Object.keys(reasons) as [Code, ...Code[]];
export const Rejection = obj({
	code: oneOf(...codes),
	task: opt(int({ min: 1, max: 6 })),
	step: opt(int({ min: 1, max: 8 })),
});
export type Rejection = Static<typeof Rejection>;

export function validRejection(value: Rejection, checkpoint?: string) {
	if (checkValue(Rejection, value) !== undefined) return false;
	const { stage } = reasons[value.code];
	if (checkpoint !== undefined && checkpoint !== stage) return false;
	if (!!value.task !== (stage === "steps" || stage === "destination")) return false;
	if (stage !== "steps" || planWide.has(value.code)) return !value.step;
	return value.code === "profile_unavailable" || !!value.step;
}

export function describeRejection(value: Rejection, ja = false) {
	if (!validRejection(value)) return;
	const spec = reasons[value.code];
	const where = [
		value.task && (ja ? `計画 ${value.task}` : `Plan ${value.task}`),
		value.step && (ja ? `工程 ${value.step}` : `Step ${value.step}`),
		spec.field,
	]
		.filter(Boolean)
		.join(" · ");
	return `${where}: ${ja ? spec.ja : spec.en}`;
}
