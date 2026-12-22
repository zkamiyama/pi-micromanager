import { Button, Card, Field, Heading, Input, Stack, TextArea } from "@earendil-works/elanor-react";
import { CheckRow, plugin, RowList, slotOf, useHost, usePageSlot, useScreenId } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useState } from "react";
import styles from "./app.module.css";
import type { Evidence, Recall } from "./knowledge-api.ts";
import { activity, draft, handoff, inFlight, originKey, scope, state, submitted, transferred } from "./launch.tsx";

import { mmPlugin } from "./plugin.ts";
import type { Origin } from "./return-link.ts";
import type { GoalContext, PlanStep, Progress, WorkspaceCall } from "./workspace-api.ts";

type Props = {
	project: string;
	instance: string;
	ja: boolean;
	call: WorkspaceCall;
	evidence: Evidence | undefined;
	detach: () => void;
	onSubmitted?: () => void;
	secondary?: ReactNode;
	replyTo?: Origin | undefined;
	surface?: "inline" | "sheet" | "workspace";
};

const manualChoice = plugin(mmPlugin.name).pageSlot<boolean>("manual-review", { initial: false });
const declinedUpdates = plugin(mmPlugin.name).pageSlot<boolean>("declined-updates", { initial: false });
type EditedPlan = (PlanStep & { links: string; lines: string })[][];
const edits = plugin(mmPlugin.name).pageSlot<EditedPlan | undefined>("plan-edits", { initial: undefined });
type Preview = { text: string; recall: Recall };

function HomeUpdates({
	ja,
	recipient,
	checked,
	disabled,
	onChange,
}: {
	ja: boolean;
	recipient: string;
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
			label={ja ? "Studio の Home で進捗を自動報告" : "Home updates in Studio"}
			description={
				ja
					? `Studio を開くと、報告のために依頼の抜粋・目標・添付した記録を ${recipient} に送ることがあります。`
					: `Opening Studio may send a request excerpt, goal and attached evidence to ${recipient} for updates.`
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
	const draftKey = JSON.stringify(origin ? [instance, project, origin] : [instance, project]);
	const [text, write] = usePageSlot(draft, draftKey);
	const [source, sent] = usePageSlot(submitted, instance);
	const [, setProject] = usePageSlot(scope, instance);
	const [, restore] = usePageSlot(transferred);
	const screen = useScreenId();
	const [offer, consume] = usePageSlot(handoff);
	const answer = offer?.origin === origin ? offer.text : undefined;
	const [context, route] = useState<GoalContext>();
	const [manual, setManual] = usePageSlot(manualChoice, JSON.stringify([instance, project]));
	const [declined, decline] = usePageSlot(declinedUpdates, JSON.stringify([instance, project]));
	const [preview, show] = useState<Preview>();
	const [error, report] = useState(false);

	const host = useHost();
	const autoStart = !!context?.autoStart && !manual;
	const homeUpdates = !inline && context?.autoFollow === true && !declined;
	const waiting = !!id && inFlight(result);
	const words = text.trim();
	const issue = ja
		? "案件の設定やメモを確認できません。再読み込みしてください。"
		: "Could not verify project settings or notes. Reload to try again.";
	useEffect(() => {
		if (context || error) return;
		let live = true;
		call("goal.context", { project }).then(
			(data) => {
				if (live) route(data);
			},
			() => {
				if (live) report(true);
			},
		);
		return () => {
			live = false;
		};
	}, [call, project, context, error]);
	useEffect(() => {
		let live = true;
		if (!project || !words || words.length > 3000 || !context) return;
		const timer = setTimeout(async () => {
			try {
				const { revision } = await call("knowledge.list", { project });
				const recall = await call("knowledge.preview", { project, revision, text: words });
				if (live) show({ text: words, recall });
			} catch {
				if (live) report(true);
			}
		}, 350);
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [words, project, call, context]);
	const recall = preview?.text === words ? preview.recall : undefined;
	const attached = evidence && evidence.project === project && evidence.routing === context?.routing;
	const ready =
		!!context && !!words && words.length <= 3000 && (!project || recall) && (!evidence || attached) && !error && !id;
	const submit = async () => {
		if (!ready || !context || slotOf(host, activity).read()) return;
		const requestId = crypto.randomUUID();
		sent({ project, text, requestId, draftKey, ...(replyTo && { replyTo }) });
		detach();
		remember(requestId);
		try {
			const receipt = call("goal.submit", {
				...(replyTo && { replyTo }),
				requestId,
				project,
				text: words,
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
		}
	};
	const clear = () => remember((current) => (current === id ? "" : current));
	const revisit = () => {
		if (surface === "workspace" && source?.requestId === id) {
			setProject(source.project);
			if (source.replyTo) restore({ instance, screen, project: source.project, replyTo: source.replyTo });
		}
		clear();
	};
	if (
		id &&
		surface !== "workspace" &&
		(result?.phase === "review" || result?.phase === "answer") &&
		(source?.requestId !== id || source.draftKey !== draftKey)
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
				result={result}
				ja={ja}
				cancel={revisit}
				start={async (steps, updates) => {
					if (slotOf(host, activity).read() !== id || slotOf(host, state, instance + id).read() !== result) return;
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
				<Button data-mm-goal="revise" onClick={revisit}>
					{ja ? "目標を見直す" : "Revise goal"}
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
						if (value.trim() !== words) show(undefined);
						report(false);
					}}
				/>
				<Field.Description>
					{words.length} / 3000
					{project && words && words.length <= 3000 && !recall && !error && (
						<span> · {ja ? "関連メモを確認中…" : "Checking related notes…"}</span>
					)}
				</Field.Description>
			</Field.Root>
			{context && (
				<div className={styles.caption}>
					{context.home === context.planner ? (
						<>Home / Planner · {context.home}</>
					) : (
						<>
							<div>
								Home · <bdi>{context.home}</bdi>
							</div>
							<div>
								Planner · <bdi>{context.planner}</bdi>
							</div>
						</>
					)}
				</div>
			)}
			{!project && (
				<strong>
					{context?.canCreate
						? ja
							? "全案件が対象です。新しい案件が作成される場合もあります。"
							: "Home can use any project or create a new one."
						: ja
							? "全案件が対象です。"
							: "Home can choose any project."}
				</strong>
			)}
			{recall && recall.hints.length > 0 && (
				<Card>
					<strong>{ja ? "Home に送るメモ" : "Notes to share with Home"}</strong>
					<ul>
						{recall.hints.map((h) => (
							<li key={h.text}>{h.text}</li>
						))}
					</ul>
				</Card>
			)}
			{evidence && (
				<Stack direction="row" align="center" gap="small" wrap="wrap">
					<span>
						{attached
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
			{!inline && context && (context.autoStart || context.autoFollow) && (
				<RowList>
					{context.autoStart && (
						<CheckRow
							data={{ "data-mm-goal": "manual" }}
							checked={manual}
							disabled={!!id}
							onChange={setManual}
							label={ja ? "実行前にタスクグラフを確認・編集" : "Review Task Graph before running"}
						/>
					)}
					{context.autoFollow && (
						<HomeUpdates
							ja={ja}
							recipient={context.home}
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
						report(false);
						show(undefined);
					}}
				>
					{ja ? "再読み込み" : "Reload"}
				</Button>
			)}
			<div className={styles.caption}>
				{autoStart
					? ja
						? "計画の作成後、自動で実行します。Git 操作には承認設定が適用されます。"
						: "Work starts automatically after planning. Git approvals still apply."
					: ja
						? "計画の作成後、実行前に確認できます。"
						: "Review the plan before starting."}
			</div>
			<Stack direction="row" gap={secondary ? "auto" : "small"} align="center" wrap="wrap">
				{secondary}
				{id && !waiting ? (
					<Button onClick={clear}>{ja ? "前回の結果を閉じる" : "Dismiss previous result"}</Button>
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
	result,
	ja,
	start,
	cancel,
}: {
	result: Extract<Progress, { phase: "review" }>;
	ja: boolean;
	start: (steps: PlanStep[][], homeUpdates: boolean) => Promise<void>;
	cancel: () => void;
}) {
	const [edited, change] = usePageSlot(edits, result.ticket);
	const [declined, decline] = usePageSlot(declinedUpdates, result.ticket);
	const plans =
		edited ??
		result.tasks.map((task) =>
			task.steps.map((step) => ({ ...step, links: step.after.join(", "), lines: step.criteria.join("\n") })),
		);
	const [busy, setBusy] = useState(false);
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
	const problems = steps.map((list) =>
		list.map((step, i) => ({
			title: required(step.title, 150),
			requirements: required(step.requirements, 750),
			constraints: required(step.constraints, 350),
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
				new Set(step.after).size !== step.after.length ||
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
			{result.tasks.map((task, k) => (
				<Stack gap="medium" align="stretch" key={JSON.stringify([task.project, task.goal, k])}>
					<strong>
						{task.create ? (ja ? "新規案件 · " : "New project · ") : ""}
						{task.project} · {task.goal}
					</strong>
					{plans[k].map((s, i) => (
						<Card key={JSON.stringify([k, i])}>
							<Stack gap="small" align="stretch">
								<strong>
									{i + 1}. {s.title}
								</strong>
								{fields.map(([key, title]) => {
									const problem = problems[k][i][key];
									const props = {
										"data-mm-edit": key,
										value: s[key],
										disabled: busy,
										onValueChange: (v: string) =>
											change((prev) =>
												(prev ?? plans).map((list, x) =>
													x !== k
														? list
														: list.map((entry, y) => (y === i ? { ...entry, [key]: v } : entry)),
												),
											),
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
														(i === 0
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
			{!valid && (
				<output>
					{ja
						? "入力エラーを修正すると実行できます。"
						: "Fix the highlighted fields before running the Task Graph."}
				</output>
			)}
			{result.updatesHome && (
				<RowList>
					<HomeUpdates
						ja={ja}
						recipient={result.updatesHome}
						checked={!declined}
						disabled={busy}
						onChange={(enabled) => decline(!enabled)}
					/>
				</RowList>
			)}
			<Stack direction="row" gap="small" wrap="wrap">
				<Button
					data-mm-goal="start"
					disabled={busy || !valid}
					onClick={() => {
						setBusy(true);
						void start(steps, !!result.updatesHome && !declined);
					}}
				>
					{ja ? "タスクグラフを実行" : "Run Task Graph"}
				</Button>
				<Button hierarchy="tertiary" disabled={busy} onClick={cancel}>
					{ja ? "キャンセル" : "Cancel"}
				</Button>
			</Stack>
		</Stack>
	);
}
