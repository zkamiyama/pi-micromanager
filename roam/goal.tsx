import { Button, Card, Field, Heading, Input, Stack, TextArea } from "@earendil-works/elanor-react";
import { bool } from "@earendil-works/pi-roam/v1";
import {
	CheckRow,
	ConfirmSheet,
	plugin,
	RowList,
	slotOf,
	useHost,
	usePageSlot,
	useScreenId,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useState } from "react";
import styles from "./app.module.css";
import {
	evidenceState,
	goalPart,
	launchState,
	retireWords,
	reviewForRetry,
	reviseWords,
	revisionChoices,
} from "./draft-state.ts";
import {
	draftWarning,
	edits,
	reviewRetry,
	words as savedWords,
	unbound,
	unsaved,
	useDraftRecord,
	useWords,
} from "./drafts.ts";
import type { Evidence, Recall } from "./knowledge-api.ts";
import {
	activity,
	expectsEvidence as evidenceReminder,
	handoff,
	originKey,
	scope,
	state,
	submitted,
	transferred,
} from "./launch.tsx";

import { mmPlugin } from "./plugin.ts";
import type { Origin } from "./return-link.ts";
import type { GoalContext, LocalMode, PlanStep, Progress, WorkspaceCall } from "./workspace-api.ts";

type Props = {
	project: string;
	instance: string;
	ja: boolean;
	call: WorkspaceCall;
	evidence: Evidence | undefined;
	expectsEvidence?: boolean;
	localModes?: LocalMode[] | undefined;
	detach: () => void;
	onSubmitted?: () => void;
	secondary?: ReactNode;
	replyTo?: Origin | undefined;
	surface?: "inline" | "sheet" | "workspace";
};

const web = plugin(mmPlugin.name);
// A reload must not silently undo a request for manual review or restore
// consent which the owner withdrew. Retire these choices with the editor.
const manualChoice = web.pageSlot<boolean>("manual-review", { initial: false, stored: { version: 1, schema: bool() } });
const declinedUpdates = web.pageSlot<boolean>("declined-updates", {
	initial: false,
	stored: { version: 1, schema: bool() },
});

function resourceLabel(lane: string, ja: boolean) {
	if (lane === "portable") return ja ? "隔離環境" : "Sandbox";
	if (lane === "project-v1") return ja ? "ローカルマシン" : "Local machine";
	if (lane === "project-exclusive-v1") return ja ? "ローカルマシン（排他）" : "Local machine (exclusive)";
	return lane;
}

type Preview = { text: string; context: GoalContext; recall?: Recall };

// New graphs inherit the project's Git policy at launch, even if it was
// enabled on another device. A plan may target only a subset of projects.
function GitPolicy({ localModes, project, ja }: Pick<Props, "localModes" | "project" | "ja">) {
	const modes = localModes?.filter((mode) => !project || mode.project === project);
	if (!modes?.length) return null;
	const automatic = modes.filter((mode) => mode.enabled).map((mode) => mode.project);
	return (
		<div data-mm-goal="permissions" className={styles.caption}>
			{automatic.length ? (
				<>
					<strong>
						YOLO · <bdi>{automatic.join(ja ? "、" : ", ")}</bdi>
					</strong>
					{ja
						? " では実装と検証を委任し、新しいグラフのローカルコミットと統合を自動承認します。QC は必須です。外部公開はありません。"
						: " · Delegate implementation and verification. Local commits and integration are automatically approved for new graphs. QC required. No publishing."}
				</>
			) : ja ? (
				"ローカルコミットと統合には承認が必要です。外部公開はありません。"
			) : (
				"Local commits and integration require your approval. No publishing."
			)}
			{project && (
				<small>
					{ja
						? " プロジェクト試験はローカルアカウントの権限で実行されます。信頼できるコードのみを使用してください。"
						: " Project checks run as your local account. Use trusted code only."}
				</small>
			)}
		</div>
	);
}

function ChatUpdates({
	ja,
	checked,
	disabled,
	onChange,
}: {
	ja: boolean;
	checked: boolean;
	disabled: boolean;
	onChange: (value: boolean) => void;
}) {
	return (
		<CheckRow
			data={{ "data-mm-goal": "updates" }}
			checked={checked}
			disabled={disabled}
			onChange={onChange}
			label={<span className={styles.choiceLabel}>{ja ? "チャットで自動報告" : "Automatic chat updates"}</span>}
			description={
				ja
					? "承認依頼・質問・完了結果を発注元のチャットAIが受け取り、自動で返信します。承認は行いません。QC合格後に教訓を保存できます。"
					: "The originating chat model receives questions, approval requests and results for updates. It replies automatically without approving actions and can save verified lessons after QC."
			}
		/>
	);
}

export function Goal({
	project,
	instance,
	call,
	ja,
	evidence,
	expectsEvidence = false,
	localModes,
	detach,
	onSubmitted,
	secondary,
	replyTo,
	surface = "workspace",
}: Props) {
	const inline = surface === "inline";
	const [id, remember] = usePageSlot(activity);
	const [result, update] = usePageSlot(state, instance + id);
	// Both entry points in a conversation edit the same goal. A different
	// conversation or an independent workspace visit must have its own draft.
	const origin = originKey(replyTo);
	const temporary = !replyTo && surface !== "workspace";
	const draftKey = goalPart(instance, project, replyTo, temporary);
	const { text, write, handle, failed } = useWords(draftKey, temporary);
	const [source, sent] = usePageSlot(submitted, instance);
	const [, setProject] = usePageSlot(scope, instance);
	const [, restore] = usePageSlot(transferred);
	const screen = useScreenId();
	const [offer, consume] = usePageSlot(handoff);
	const answer = (temporary || replyTo) && offer?.origin === origin ? offer.text : undefined;
	const settingsKey = JSON.stringify([
		instance,
		project,
		localModes?.find((mode) => mode.project === project)?.version,
	]);
	const [settings, route] = useState<{ key: string; context?: GoalContext }>();
	const currentSettings = settings?.key === settingsKey ? settings : undefined;
	const context = currentSettings?.context;
	const [manual, setManual] = usePageSlot(manualChoice, draftKey);
	const [declined, decline] = usePageSlot(declinedUpdates, draftKey);
	const [preview, show] = useState<Preview>();

	const host = useHost();
	const autoStart = !!context?.autoStart && !manual;
	const canNotify = !!replyTo?.session && !!replyTo.conversation && context?.autoFollow === true;
	const homeUpdates = canNotify && !declined;
	const launch = launchState(result?.phase);
	const waiting = !!id && launch.pending;
	const words = text.trim();
	const issue = ja
		? "案件の設定やメモを確認できません。再読み込みしてください。"
		: "Could not verify project settings or notes. Reload to try again.";
	useEffect(() => {
		if (currentSettings) return;
		let live = true;
		call("goal.context", { project }).then(
			(data) => {
				if (live) route({ key: settingsKey, context: data });
			},
			() => {
				if (live) route({ key: settingsKey });
			},
		);
		return () => {
			live = false;
		};
	}, [call, project, currentSettings, settingsKey]);
	useEffect(() => {
		let live = true;
		if (!project || !words || words.length > 3000 || !context) return;
		const timer = setTimeout(async () => {
			try {
				const { revision } = await call("knowledge.list", { project });
				const recall = await call("knowledge.preview", { project, revision, text: words });
				if (live) show({ text: words, context, recall });
			} catch {
				if (live) show({ text: words, context });
			}
		}, 350);
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [words, project, call, context]);
	const notes = preview?.text === words && preview.context === context ? preview : undefined;
	const recall = notes?.recall;
	const error = (!!currentSettings && !context) || (!!notes && !recall);
	const evidenceStatus = evidenceState(expectsEvidence, evidence, project, context?.routing);
	const attached = evidenceStatus === "attached";
	const ready =
		(!!project || (surface === "workspace" && !replyTo)) &&
		!!context &&
		!!words &&
		words.length <= 3000 &&
		(!project || recall) &&
		(evidenceStatus === "none" || attached) &&
		!error &&
		!id;
	const submit = async () => {
		if (!ready || !context || slotOf(host, activity).read()) return;
		const requestId = crypto.randomUUID();
		if (!retireWords(handle, text)) return;
		slotOf(host, manualChoice, draftKey).remove();
		slotOf(host, declinedUpdates, draftKey).remove();
		sent({
			project,
			text,
			requestId,
			draftKey,
			temporary,
			autoStart,
			homeUpdates,
			hadEvidence: attached,
			...(replyTo && { replyTo }),
		});
		const progress = slotOf(host, state, instance + requestId);
		progress.set({ phase: "submitting" });
		detach();
		remember(requestId);
		try {
			const receipt = call("goal.submit", {
				// A workspace launch has an Inbox owner but no Coding conversation.
				...(!temporary && { replyTo: replyTo ?? { workspace: "pi", session: "", conversation: "" } }),
				requestId,
				project,
				text: words,
				...(!project && { allProjects: true as const }),
				autoStart,
				homeUpdates,
				routing: context.routing,
				version: context.version,
				...(recall && { memoryDigest: recall.memoryDigest }),
				...(evidence && attached && { query: evidence.query, evidenceDigest: evidence.evidenceDigest }),
			});
			onSubmitted?.();
			await receipt;
		} catch {
			// The page hold will look up this ID even if the write acknowledgement was lost.
		} finally {
			progress.set({ phase: "planning" });
		}
	};
	const clear = () => {
		sent((current) => (current?.requestId === id ? undefined : current));
		remember((current) => (current === id ? "" : current));
	};
	const revisit = (declinedInReview = false) => {
		if (source?.requestId === id) {
			const target = slotOf(host, source.temporary ? unbound : savedWords, source.draftKey);
			const saved = reviseWords(target, id, slotOf(host, activity).read(), source.text);
			if (saved !== undefined) {
				const choices = revisionChoices(source.autoStart, source.homeUpdates, declinedInReview);
				const manualSaved = !choices.manual || slotOf(host, manualChoice, source.draftKey).set(true);
				const declineSaved = !choices.declined || slotOf(host, declinedUpdates, source.draftKey).set(true);
				// Restore only the reminder alongside the original words. A new submission
				// needs a fresh selection or an explicit decision to omit the evidence.
				const reminderSaved = !source.hadEvidence || slotOf(host, evidenceReminder, source.draftKey).set(true);
				slotOf(
					host,
					unsaved,
					JSON.stringify([(source.temporary ? unbound : savedWords).name, source.draftKey]),
				).set(!saved || !manualSaved || !declineSaved || !reminderSaved);
			}
			if (surface === "workspace") {
				setProject(source.project);
				if (source.replyTo || source.temporary)
					restore({ instance, screen, project: source.project, replyTo: source.replyTo });
			}
		}
		clear();
	};
	if (
		id &&
		surface !== "workspace" &&
		launch.review &&
		(source?.requestId !== id || source.draftKey !== draftKey || source.temporary !== temporary)
	) {
		return (
			<Stack gap="medium" align="stretch">
				<output>
					{ja ? "前の目標を Micromanager で確認してください。" : "Review the previous goal in Micromanager."}
				</output>
				{secondary}
			</Stack>
		);
	}
	if (id && result?.phase === "review") {
		return (
			<Review
				key={id}
				receipt={JSON.stringify([instance, id])}
				part={JSON.stringify([instance, id, result.tasks.map((t) => t.project)])}
				result={result}
				localModes={localModes}
				ja={ja}
				current={() => slotOf(host, activity).read() === id && slotOf(host, state, instance + id).read() === result}
				cancel={revisit}
				start={async (steps, updates, retire) => {
					if (slotOf(host, activity).read() !== id || slotOf(host, state, instance + id).read() !== result) return;
					retire();
					update({ phase: "dispatching" });
					try {
						const receipt = call("goal.start", {
							requestId: id,
							ticket: result.ticket,
							steps,
							homeUpdates: updates,
						});
						onSubmitted?.();
						await receipt;
					} catch {
						// The tracker resolves this request by ID even if the acknowledgement was lost.
					} finally {
						update({ phase: "starting" });
					}
				}}
			/>
		);
	}
	if (id && result?.phase === "answer")
		return (
			<Stack align="stretch" gap="medium">
				<Heading level={2} size={4}>
					{ja
						? "タスクグラフを生成できませんでした。実行は開始していません。"
						: "No Task Graph generated. No work started."}
				</Heading>
				<div className={styles.description}>{result.message}</div>
				{source?.requestId !== id && (
					<output>
						{ja
							? "送信した目標の原文はこのページに残っていません。プロジェクトを確認してから入力してください。"
							: "The original text is unavailable on this page. Check the project before entering your goal."}
					</output>
				)}
				<Button data-mm-goal="revise" onClick={() => revisit()}>
					{source?.requestId === id
						? ja
							? "目標を見直す"
							: "Revise goal"
						: ja
							? "目標の入力に戻る"
							: "Back to goal editor"}
				</Button>
			</Stack>
		);
	return (
		<Stack gap="medium" align="stretch">
			{!inline && answer && (
				<Card>
					<Stack gap="small" align="stretch">
						<strong>{ja ? "チャットの回答" : "Answer from chat"}</strong>
						<div className={styles.excerpt}>{answer}</div>
						<Stack direction="row" gap="small" wrap="wrap">
							<Button
								data-mm-goal="import"
								onClick={() => {
									write(text ? `${text}\n${answer}` : answer);
									consume(undefined);
								}}
							>
								{text ? (ja ? "追記" : "Append") : ja ? "目標に使う" : "Use as goal"}
							</Button>
							<Button hierarchy="tertiary" onClick={() => consume(undefined)}>
								{ja ? "使わない" : "Dismiss"}
							</Button>
						</Stack>
					</Stack>
				</Card>
			)}
			<Field.Root invalid={words.length > 3000}>
				<Field.Label>{ja ? "実現したいこと" : "What do you want to achieve?"}</Field.Label>
				<TextArea
					data-mm-goal="text"
					rows={inline ? 2 : 5}
					onKeyDown={(event) => {
						if (!inline || event.key !== "Enter") return;
						event.stopPropagation();
						if (event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
						event.preventDefault();
						if (!event.repeat) void submit();
					}}
					value={text}
					disabled={waiting}
					onValueChange={(value) => {
						write(value);
						if (value.trim() !== words) {
							show(undefined);
						}
					}}
				/>
				<Field.Description>
					{words.length} / 3000
					{context && project && words && words.length <= 3000 && !recall && !error && (
						<span> · {ja ? "関連メモを確認中…" : "Checking related notes…"}</span>
					)}
				</Field.Description>
			</Field.Root>
			{failed && <output>{draftWarning(ja)}</output>}
			{context && <div className={styles.caption}>Planner · {context.planner}</div>}
			{context && !project && (
				<strong>
					{context?.canCreate
						? ja
							? "全案件が対象です。新しい案件が作成される場合もあります。"
							: "Planner can use any project or create a new one."
						: ja
							? "全案件が対象です。"
							: "Planner can choose any project."}
				</strong>
			)}
			{recall && recall.hints.length > 0 && (
				<Card>
					<strong>{ja ? "Planner に送るメモ" : "Notes to share with Planner"}</strong>
					<ul>
						{recall.hints.map((h) => (
							<li key={h.text}>{h.text}</li>
						))}
					</ul>
				</Card>
			)}
			{evidenceStatus === "detached" && (
				<Stack direction="row" align="center" gap="small" wrap="wrap">
					<output>
						{ja
							? "添付した記録が外れました。「記憶と検索」で再度添付してください。"
							: "Evidence was detached. Reattach the evidence in Memory & search."}
					</output>
					<Button hierarchy="tertiary" onClick={detach}>
						{ja ? "記録を添付せずに続ける" : "Continue without evidence"}
					</Button>
				</Stack>
			)}
			{evidence && (
				<Stack direction="row" align="center" gap="small" wrap="wrap">
					<span>
						{evidenceStatus === "checking"
							? ja
								? "送信先を確認中…"
								: "Checking recipient…"
							: attached
								? ja
									? "添付した記録"
									: "Attached evidence"
								: ja
									? "送信先を確認できません。もう一度検索してください。"
									: "Check the recipient and search again."}{" "}
						· {evidence.query} ({evidence.count})
					</span>
					<Button hierarchy="tertiary" onClick={detach}>
						{ja ? "外す" : "Remove"}
					</Button>
				</Stack>
			)}
			{!inline && replyTo && (
				<span className={styles.caption}>
					{replyTo.session
						? ja
							? "この会話で進捗を確認し、作業の承認や質問への回答ができます。"
							: "Follow progress and respond to requests in this conversation."
						: ja
							? "進捗はこの画面で確認できます。承認依頼や質問は受信トレイにも届きます。"
							: "Follow progress here and respond to requests in Inbox."}
				</span>
			)}
			{context && !context.autoStart && (
				<span>
					{ja
						? "このワークスペースでは実行前にタスクグラフの確認が必要です。"
						: "This workspace requires a Task Graph review before work starts."}
				</span>
			)}
			{!inline && context && (context.autoStart || canNotify) && (
				<RowList>
					{context.autoStart && (
						<CheckRow
							data={{ "data-mm-goal": "manual" }}
							checked={manual}
							disabled={!!id}
							onChange={setManual}
							label={
								<span className={styles.choiceLabel}>
									{ja ? "実行前にタスクグラフを確認・編集" : "Review Task Graph before running"}
								</span>
							}
						/>
					)}
					{canNotify && (
						<ChatUpdates
							ja={ja}
							checked={homeUpdates}
							disabled={!!id}
							onChange={(enabled) => decline(!enabled)}
						/>
					)}
				</RowList>
			)}
			{error && <div role="alert">{issue}</div>}
			{error && (
				<Button
					hierarchy="tertiary"
					onClick={() => {
						route(undefined);
						show(undefined);
					}}
				>
					{ja ? "再読み込み" : "Reload"}
				</Button>
			)}
			{context?.autoStart && (
				<div className={styles.caption}>
					{autoStart
						? ja
							? "計画の作成後、自動で実行します。"
							: "Work starts automatically after planning."
						: ja
							? "計画の作成後、実行前に確認できます。"
							: "Review the plan before starting."}
				</div>
			)}
			{context && <GitPolicy localModes={localModes} project={project} ja={ja} />}
			<Stack direction="row" gap={secondary ? "auto" : "small"} align="center" wrap="wrap">
				{secondary}
				{id && !waiting ? (
					<Button onClick={clear}>{ja ? "前回の結果を閉じる" : "Dismiss previous result"}</Button>
				) : !waiting && !context ? (
					!error && <output>{ja ? "プロジェクト設定を確認中…" : "Checking project settings…"}</output>
				) : (
					<Button data-mm-goal="send" disabled={!ready} onClick={submit}>
						{waiting
							? ja
								? "処理中…"
								: "Working…"
							: autoStart
								? ja
									? "計画を作成して実行"
									: "Plan and run"
								: ja
									? "タスクグラフを生成"
									: "Generate Task Graph"}
					</Button>
				)}
			</Stack>
		</Stack>
	);
}

function Review({
	receipt,
	part,
	result,
	localModes,
	ja,
	start,
	cancel,
	current,
}: {
	receipt: string;
	part: string;
	result: Extract<Progress, { phase: "review" }>;
	localModes: LocalMode[] | undefined;
	ja: boolean;
	start: (steps: PlanStep[][], homeUpdates: boolean, retire: () => void) => Promise<void>;
	cancel: (declined: boolean) => void;
	current: () => boolean;
}) {
	const pending = useDraftRecord(edits, part);
	const host = useHost();
	const preference = useDraftRecord(declinedUpdates, part);
	const [last, remember] = usePageSlot(reviewRetry, receipt);
	const retry = reviewForRetry(last, result.ticket, part);
	const patches = retry?.patches ?? pending.value;
	const declined = retry?.declined ?? preference.value;
	// Only a new edit can turn a retry into a stored draft again.
	const change = (next: typeof patches, optOut: boolean) => {
		if (next.length) pending.save(next);
		else pending.clear();
		if (optOut !== preference.handle.read()) {
			if (optOut) preference.save(true);
			else preference.clear();
		}
		if (last) remember(undefined);
	};
	const original = result.tasks.map((task) =>
		task.steps.map((step) => ({ ...step, links: step.after.join(", "), lines: step.criteria.join("\n") })),
	);
	// The host freezes the resource and, for graphs with machine checks,
	// all prerequisite edges. Keep the original marker in drafts and on the wire.
	const resources = original.map((list) => list.map((s) => /^\[mm-lane:([a-z0-9-]+)\] /.exec(s.constraints)));
	const fixedLinks = resources.map((row) => row.some((m) => m && m[1] !== "portable"));
	const plans = original.map((list) => list.map((s) => ({ ...s })));
	for (const patch of patches) {
		const step = plans[patch.task]?.[patch.step];
		if (step) step[patch.name] = patch.value;
	}
	const clear = () => {
		pending.clear();
		preference.clear();
	};
	const [busy, setBusy] = useState(false);
	const [discard, confirmDiscard] = useState<typeof patches>();
	const unchanged = () =>
		current() &&
		pending.handle.read() === pending.value &&
		preference.handle.read() === preference.value &&
		slotOf(host, reviewRetry, receipt).read() === last;
	const cancelReview = () => {
		if (!unchanged()) return;
		remember(undefined);
		clear();
		cancel(declined);
	};
	const steps = plans.map((list) =>
		list.map(({ links, lines, ...step }) => ({
			...step,
			after: links.trim() ? links.split(/[,、，]/).map((n) => Number(n.trim())) : [],
			criteria: lines
				.split("\n")
				.map((s) => s.trim())
				.filter(Boolean),
		})),
	);
	const required = (value: string, limit: number) =>
		!value.trim()
			? ja
				? "入力してください。"
				: "Required."
			: value.length > limit
				? ja
					? `${limit}文字以内で入力してください。`
					: `Use up to ${limit} characters.`
				: "";
	const problems = steps.map((list, k) =>
		list.map((step, i) => ({
			title: required(step.title, 150),
			requirements: required(step.requirements, 750),
			constraints:
				resources[k][i] &&
				(!step.constraints.startsWith(resources[k][i][0]) ||
					/\[\s*mm-lane\s*:/i.test(step.constraints.slice(resources[k][i][0].length)))
					? ja
						? "実行環境の変更には再計画が必要です。"
						: "Changing the environment requires a new plan."
					: required(
							step.constraints.slice(resources[k][i]?.[0].length ?? 0),
							350 - (resources[k][i]?.[0].length ?? 0),
						),
			nonGoals: required(step.nonGoals, 350),
			lines:
				step.criteria.length < 2 ||
				step.criteria.length > 6 ||
				step.criteria.some((c) => c.length > 350) ||
				new Set(step.criteria.map((c) => c.toLowerCase())).size !== step.criteria.length
					? ja
						? "重複しない合格条件を2〜6行、各350文字以内で入力してください。"
						: "Enter 2–6 different criteria, up to 350 characters per line."
					: "",
			links:
				fixedLinks[k] && plans[k][i].links !== original[k][i].links
					? ja
						? "前提工程を変更するには再計画してください。"
						: "Replan to change the prerequisites."
					: new Set(step.after).size !== step.after.length ||
							step.after.some((n) => !Number.isInteger(n) || n <= 0 || n > i)
						? ja
							? "前の工程の番号だけを重複せずに指定してください。"
							: "Use only earlier step numbers, without duplicates."
						: "",
		})),
	);
	const valid = problems.every((list) => list.every((row) => !Object.values(row).some(Boolean)));
	const fields = [
		["title", ja ? "工程名" : "Step title"],
		["requirements", ja ? "要件" : "Requirements"],
		["constraints", ja ? "制約" : "Constraints"],
		["nonGoals", ja ? "対象外" : "Out of scope"],
		["lines", ja ? "合格条件（1行に1件、2〜6件）" : "Acceptance criteria (2–6 lines)"],
		["links", ja ? "前提工程の番号" : "Prerequisite step numbers"],
	] as const;
	return (
		<Stack gap="medium" align="stretch">
			<Heading level={2} size={4}>
				{ja ? "タスクグラフを確認" : "Review Task Graph"}
			</Heading>
			{result.message}
			{retry && (
				<output>
					{ja
						? "サーバーでは確認待ちです。前回の変更はこのページでのみ保持しています。実行前に内容を確認してください。"
						: "The server is still waiting for review. Your previous changes are only on this page. Check them before running."}
				</output>
			)}
			{result.tasks.map((task, k) => (
				<Stack gap="medium" align="stretch" key={JSON.stringify([task.project, task.goal, k])}>
					<strong>
						{task.create ? (ja ? "新規案件 · " : "New project · ") : ""}
						{task.project} · {task.goal}
					</strong>
					<GitPolicy localModes={localModes} project={task.project} ja={ja} />
					{plans[k].map((s, i) => (
						<Card key={JSON.stringify([k, i])}>
							<Stack gap="small" align="stretch">
								<strong>
									{i + 1}. {s.title}
								</strong>
								{resources[k][i] && (
									<small>
										{ja ? "実行環境：" : "Environment: "}
										{resourceLabel(resources[k][i][1], ja)}
									</small>
								)}
								{fields.map(([key, title]) => {
									const problem = problems[k][i][key];
									const marker = key === "constraints" ? (resources[k][i]?.[0] ?? "") : "";
									const locked = key === "links" && fixedLinks[k];
									const props = {
										"data-mm-edit": key,
										value: s[key].startsWith(marker) ? s[key].slice(marker.length) : s[key],
										disabled: busy || locked,
										onValueChange: (text: string) => {
											const value = marker + text;
											const next = patches.filter((p) => p.task !== k || p.step !== i || p.name !== key);
											if (value !== original[k][i][key]) next.push({ task: k, step: i, name: key, value });
											change(next, declined);
										},
									};
									return (
										<Field.Root key={key} invalid={!!problem}>
											<Field.Label>{title}</Field.Label>
											{key === "lines" || key === "requirements" ? (
												<TextArea rows={3} {...props} />
											) : (
												<Input {...props} />
											)}
											{(problem || key === "links") && (
												<Field.Description>
													{problem ||
														(locked
															? ja
																? "実機検証を含む計画の前提工程は固定です。"
																: "Prerequisites are fixed for plans with machine checks."
															: i === 0
																? ja
																	? "最初の工程では空欄にします。"
																	: "Leave blank for the first step."
																: ja
																	? "カンマで区切ります。前提工程がない場合は空欄にします。"
																	: "Separate numbers with commas. Leave blank for no prerequisites.")}
												</Field.Description>
											)}
										</Field.Root>
									);
								})}
							</Stack>
						</Card>
					))}
				</Stack>
			))}
			{(pending.failed || preference.failed) && <output>{draftWarning(ja)}</output>}
			{!valid && (
				<output>
					{ja
						? "入力エラーを修正すると実行できます。"
						: "Fix the highlighted fields before running the Task Graph."}
				</output>
			)}
			{result.updatesHome && (
				<RowList>
					<ChatUpdates
						ja={ja}
						checked={!declined}
						disabled={busy}
						onChange={(enabled) => change(patches, !enabled)}
					/>
				</RowList>
			)}
			<Stack direction="row" gap="small" wrap="wrap">
				<Button
					data-mm-goal="start"
					disabled={busy || !valid}
					onClick={() => {
						if (!unchanged()) return;
						void start(steps, !!result.updatesHome && !declined, () => {
							remember({ ticket: result.ticket, part, patches, declined });
							clear();
							setBusy(true);
						});
					}}
				>
					{ja ? "タスクグラフを実行" : "Run Task Graph"}
				</Button>
				<Button
					hierarchy="tertiary"
					disabled={busy}
					onClick={() => (patches.length ? confirmDiscard(patches) : cancelReview())}
				>
					{ja ? "キャンセル" : "Cancel"}
				</Button>
			</Stack>
			{discard === patches && (
				<ConfirmSheet
					danger
					title={ja ? "計画の編集内容を破棄しますか？" : "Discard your plan edits?"}
					text={
						ja
							? "編集した工程は失われます。作業は開始しません。"
							: "Your step edits will be lost. No work will start."
					}
					act={ja ? "編集内容を破棄" : "Discard edits"}
					onClose={() => confirmDiscard(undefined)}
					onConfirm={async () => cancelReview()}
				/>
			)}
		</Stack>
	);
}
