import { Button, Card, Field, Heading, Input, Stack, TextArea } from "@earendil-works/elanor-react";
import { CheckRow, plugin, RowList, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useRef, useState } from "react";
import styles from "./app.module.css";
import type { Evidence, Recall } from "./knowledge-api.ts";
import { activity, draft, handoff, state, submitted } from "./launch.tsx";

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
			label={ja ? "Studio の Home で自動報告" : "Home updates in Studio"}
			description={
				ja
					? `Studio を開くと依頼の抜粋・目標・選択した根拠を ${recipient} に送ります。追加料金が発生する場合があります。`
					: `Opening Studio can send the request excerpt, goal and selected evidence to ${recipient} for updates. Additional charges may apply.`
			}
		/>
	);
}

export function Goal({ project, instance, call, ja, evidence, detach, onSubmitted, secondary, replyTo }: Props) {
	const [id, remember] = usePageSlot(activity);
	const [result, update] = usePageSlot(state, instance + id);
	const [text, write] = usePageSlot(draft, JSON.stringify([instance, project]));
	const [, sent] = usePageSlot(submitted, instance);
	const [answer, consume] = usePageSlot(handoff);
	const [context, route] = useState<GoalContext>();
	const [manual, setManual] = usePageSlot(manualChoice, JSON.stringify([instance, project]));
	const [declined, decline] = usePageSlot(declinedUpdates, JSON.stringify([instance, project]));
	const [preview, show] = useState<Preview>();
	const [error, report] = useState("");

	const busy = useRef(false);
	const autoStart = !!context?.autoStart && !manual;
	const homeUpdates = context?.autoFollow === true && !declined;
	const waiting = !!id && (!result || result.phase === "planning" || result.phase === "starting");
	const words = text.trim();
	const issue = ja
		? "設定かメモが変更されました。再読み込みして確認してください。"
		: "Check the project, models and notes, then reload.";
	useEffect(() => {
		if (context || error) return;
		let live = true;
		call("goal.context", { project }).then(
			(data) => {
				if (live) route(data);
			},
			() => {
				if (live) report(issue);
			},
		);
		return () => {
			live = false;
		};
	}, [call, project, issue, context, error]);
	useEffect(() => {
		let live = true;
		if (!project || !words || words.length > 3000 || !context) return;
		const timer = setTimeout(async () => {
			try {
				const { revision } = await call("knowledge.list", { project });
				const recall = await call("knowledge.preview", { project, revision, text: words });
				if (live) show({ text: words, recall });
			} catch {
				if (live) report(issue);
			}
		}, 350);
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [words, project, call, context, issue]);
	const recall = preview?.text === words ? preview.recall : undefined;
	const attached = evidence && evidence.project === project && evidence.routing === context?.routing;
	const ready =
		!!context && !!words && words.length <= 3000 && (!project || recall) && (!evidence || attached) && !error && !id;
	const submit = async () => {
		if (!ready || !context || busy.current) return;
		busy.current = true;
		const requestId = crypto.randomUUID();
		sent({ project, text, requestId });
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
		} finally {
			busy.current = false;
		}
	};
	const clear = () => remember("");
	if (id && result?.phase === "review") {
		return (
			<Review
				key={id}
				result={result}
				ja={ja}
				cancel={clear}
				start={async (steps, updates) => {
					if (busy.current) return;
					busy.current = true;
					try {
						const receipt = call("goal.start", {
							requestId: id,
							ticket: result.ticket,
							steps,
							homeUpdates: updates,
						});
						onSubmitted?.();
						await receipt;
						update({ phase: "starting" });
					} catch {
						update({ phase: "unknown" });
					} finally {
						busy.current = false;
					}
				}}
			/>
		);
	}
	if (id && result?.phase === "answer")
		return (
			<Stack align="stretch" gap="medium">
				<Heading level={2} size={4}>
					{ja ? "DAG を生成できませんでした。実行は開始していません。" : "No DAG generated. No work started."}
				</Heading>
				<div className={styles.description}>{result.message}</div>
				<Button data-mm-goal="revise" onClick={clear}>
					{ja ? "目標を見直す" : "Revise goal"}
				</Button>
			</Stack>
		);
	return (
		<Stack gap="medium" align="stretch">
			{answer && (
				<Card>
					<Stack gap="small" align="stretch">
						<strong>{ja ? "チャットから持ち込んだ回答" : "Answer from chat"}</strong>
						<div className={styles.excerpt}>{answer}</div>
						<Stack direction="row" gap="small">
							<Button
								data-mm-goal="import"
								onClick={() => {
									write(text ? `${text}\n${answer}` : answer);
									consume("");
								}}
							>
								{text ? (ja ? "追記" : "Append") : ja ? "目標に使う" : "Use as goal"}
							</Button>
							<Button hierarchy="tertiary" onClick={() => consume("")}>
								{ja ? "破棄" : "Discard"}
							</Button>
						</Stack>
					</Stack>
				</Card>
			)}
			<Field.Root invalid={words.length > 3000}>
				<Field.Label>{ja ? "実現したいこと" : "What do you want to achieve?"}</Field.Label>
				<TextArea
					data-mm-goal="text"
					rows={5}
					value={text}
					disabled={waiting}
					onValueChange={(value) => {
						write(value);
						if (value.trim() !== words) show(undefined);
						report("");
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
							Home · {context.home}　Planner · {context.planner}
						</>
					)}
				</div>
			)}
			{!project && (
				<strong>
					{context?.canCreate
						? ja
							? "全案件が対象です。新規案件を作成する場合もあります。"
							: "All projects, including new projects, are in scope."
						: ja
							? "全案件が対象です。"
							: "All projects are in scope."}
				</strong>
			)}
			{recall && recall.hints.length > 0 && (
				<Card>
					<strong>{ja ? "Home に送信するメモ" : "Notes sent to Home"}</strong>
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
								? "検索結果を添付"
								: "Attached evidence"
							: ja
								? "送信先が変更されました。検索し直してください。"
								: "Recipient changed. Review evidence again."}{" "}
						· {evidence.query} ({evidence.count})
					</span>
					<Button hierarchy="tertiary" onClick={detach}>
						{ja ? "外す" : "Remove"}
					</Button>
				</Stack>
			)}
			{replyTo && (
				<span className={styles.caption}>
					{replyTo.session
						? ja
							? "この会話で進捗を確認し、承認や質問に回答できます。"
							: "Follow progress and respond to requests in this conversation."
						: ja
							? "進捗はこの開始画面、承認や質問は受信トレイからも確認できます。"
							: "Follow progress here and respond to requests in Inbox."}
				</span>
			)}
			{context && !context.autoStart && (
				<span>
					{ja
						? "ワークスペースの設定に従い、開始前に確認します。"
						: "Workspace settings require review before launch."}
				</span>
			)}
			{context && (context.autoStart || context.autoFollow) && (
				<RowList>
					{context.autoStart && (
						<CheckRow
							data={{ "data-mm-goal": "manual" }}
							checked={manual}
							disabled={!!id}
							onChange={setManual}
							label={ja ? "開始前に DAG を確認・編集する" : "Review and edit the DAG before starting"}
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
			{error && <div role="alert">{error}</div>}
			{error && (
				<Button
					hierarchy="tertiary"
					onClick={() => {
						route(undefined);
						report("");
						show(undefined);
					}}
				>
					{ja ? "再読み込み" : "Reload"}
				</Button>
			)}
			<div className={styles.caption}>
				{autoStart
					? ja
						? "計画ができ次第、実行します。モデルの利用料が発生する場合があります。Git 操作の承認は別途必要です。"
						: "Execution starts after planning. Model calls may incur charges. Git approvals still apply."
					: ja
						? "計画の生成にモデルの利用料が発生する場合があります。"
						: "Planning can incur model charges."}
			</div>
			<Stack direction="row" gap={secondary ? "auto" : "small"} align="center" wrap="wrap">
				{secondary}
				{id && !waiting ? (
					<Button onClick={clear}>
						{ja ? "前回の通知を閉じて次の目標へ" : "Dismiss last result to start a new goal"}
					</Button>
				) : (
					<Button data-mm-goal="send" disabled={!ready} onClick={submit}>
						{waiting
							? ja
								? "処理中…"
								: "Working…"
							: autoStart
								? ja
									? "DAG を生成して実行"
									: "Plan and run"
								: ja
									? "DAG を生成"
									: "Generate DAG"}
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
			after: links.trim() ? links.split(",").map((n) => Number(n.trim())) : [],
			criteria: lines
				.split("\n")
				.map((s) => s.trim())
				.filter(Boolean),
		})),
	);
	const valid = steps.every((list) =>
		list.every(
			(s, i) =>
				s.title.trim() &&
				s.title.length <= 150 &&
				s.requirements.trim() &&
				s.requirements.length <= 750 &&
				s.constraints.trim() &&
				s.constraints.length <= 350 &&
				s.nonGoals.trim() &&
				s.nonGoals.length <= 350 &&
				s.criteria.length >= 2 &&
				s.criteria.length <= 6 &&
				s.criteria.every((x) => x.length <= 350) &&
				new Set(s.criteria.map((c) => c.toLowerCase())).size === s.criteria.length &&
				new Set(s.after).size === s.after.length &&
				s.after.every((n) => Number.isInteger(n) && n > 0 && n <= i),
		),
	);
	const fields = [
		["title", ja ? "工程名" : "Step"],
		["requirements", ja ? "要件" : "Requirements"],
		["constraints", ja ? "制約" : "Constraints"],
		["nonGoals", ja ? "対象外" : "Out of scope"],
		["lines", ja ? "合格条件（2〜6行）" : "Acceptance criteria (2–6 lines)"],
		["links", ja ? "前提工程の番号（カンマ区切り）" : "Earlier step numbers, comma separated"],
	] as const;
	return (
		<Stack gap="medium" align="stretch">
			<Heading level={2} size={4}>
				{ja ? "DAG を確認" : "Review DAG"}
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
										<Field.Root key={key}>
											<Field.Label>{title}</Field.Label>
											{key === "lines" || key === "requirements" ? (
												<TextArea rows={3} {...props} />
											) : (
												<Input {...props} />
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
						? "要件・合格条件と前提工程を確認してください。"
						: "Check all fields, acceptance criteria and dependencies."}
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
			<span>{ja ? "実行には利用料が発生する場合があります。" : "Execution may incur model charges."}</span>
			<Stack direction="row" gap="small">
				<Button
					data-mm-goal="start"
					disabled={busy || !valid}
					onClick={() => {
						setBusy(true);
						void start(steps, !!result.updatesHome && !declined);
					}}
				>
					{ja ? "実行を開始" : "Start execution"}
				</Button>
				<Button hierarchy="tertiary" disabled={busy} onClick={cancel}>
					{ja ? "キャンセル" : "Cancel"}
				</Button>
			</Stack>
		</Stack>
	);
}
