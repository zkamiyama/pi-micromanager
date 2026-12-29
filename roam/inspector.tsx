// The inspector only reads the selected task. A re-render, a change of worker
// or a reconnect never transfers an instruction to a different session.

import { Button, IconButton, Modal, SegmentedControl, Stack, TextArea } from "@earendil-works/elanor-react";
import {
	ArrowUpwardIcon,
	CallSplitIcon,
	CloseIcon,
	CommandScope,
	ConfirmSheet,
	HistoryIcon,
	PickRow,
	plugin,
	RefreshIcon,
	RowList,
	SmartToyIcon,
	StopCircleIcon,
	usePageSlot,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Row } from "./activity.ts";
import { integrationWaits } from "./approval-status.ts";
import { Attempt } from "./attempt.tsx";
import { CardLog } from "./card-log.tsx";
import { draftWarning, useDraftRecord } from "./drafts.ts";
import { investigationDraft, runDraft } from "./graph-drafts.ts";
import { criterion, prerequisiteNames, requirements, stepName } from "./home-copy.ts";
import styles from "./inspector.module.css";
import { useUiMessages } from "./messages.ts";
import type { NodeAction, NodeInfo, NodeReceipt, NodeRequest, NodeRun, NodeScope } from "./node-api.ts";
import { mmPlugin } from "./plugin.ts";
import { Proposal } from "./proposal.tsx";
import type { Flow, Step } from "./wire.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

type Props = {
	activity?: Row[] | undefined;
	step: Step;
	flow: Flow;
	instance: string;
	call: WorkspaceCall | undefined;
	close: () => void;
};
type Intent = NodeAction["action"];
const web = plugin(mmPlugin.name);
type Draft = { text: string; target: string; mode: "steer" | "followUp" };
// An intervening send must not give an unresolved instruction a new ID.
// Keep only unresolved requests in page memory, never on disk.
const attempts = web.pageSlot<(Draft & { requestId: string })[]>("instruction-retries", { initial: [] });
const draft = web.pageSlot<Draft | undefined>("instruction", { initial: undefined });
const question = web.pageSlot<string>("investigation", { initial: "" });
type Result = {
	sent?: Draft;
	action: Intent;
	status: NodeReceipt["status"] | "sending";
	requestId: string;
	acceptedAt?: { revision: number; generation: number; attempts: number; amendmentId?: string };
	reviewClosed?: true;
	dismissed?: boolean;
};
const result = web.pageSlot<Result | undefined>("node-receipt", { initial: undefined });

export function Inspector(props: Props) {
	const { step, flow, close } = props;
	const sources = integrationWaits(flow.steps, flow.approvals, props.activity).get(step.id);
	const { t } = useUiMessages();
	const { open, isOpen, close: dismiss } = useSheet();
	const popup = useRef<HTMLDivElement>(null);
	// Roam owns Back and nested confirmations. Leave the selection in place
	// until Elanor finishes closing, unless the sheet never opened.
	const ended = useEffectEvent(() => {
		if (!popup.current) close();
	});
	useEffect(() => {
		open("inspect", { ended });
	}, [open]);
	return (
		<Modal.Root
			open={isOpen("inspect")}
			onOpenChange={(shown) => {
				if (!shown) dismiss();
			}}
			onOpenChangeComplete={(shown) => {
				if (!shown) close();
			}}
		>
			<Modal.Portal>
				<Modal.Backdrop className={styles.backdrop} />
				<Modal.Viewport className={styles.viewport}>
					<Modal.Popup className={styles.popup} data-mm-node="inspector" lang={t("locale")} ref={popup}>
						<CommandScope modal>
							<header className={styles.head}>
								<div>
									<div className={styles.muted}>
										{flow.project} / {flow.title}
									</div>
									<Modal.Title>{stepName(step, t("locale") === "ja")}</Modal.Title>
									<Modal.Description className={styles.muted}>
										{step.id} · {sources ? t("awaitingIntegration") : t("status", step.status)}
									</Modal.Description>
								</div>
								<Modal.Close
									render={
										<IconButton
											hierarchy="tertiary"
											data-mm-node="close"
											aria-label={t("locale") === "ja" ? "詳細を閉じる" : "Close details"}
										/>
									}
								>
									<CloseIcon />
								</Modal.Close>
							</header>
							<Details
								key={JSON.stringify([props.instance, flow.project, flow.id, step.id])}
								{...props}
								sources={sources}
							/>
						</CommandScope>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}

function Details({ step, flow, instance, call, activity, sources }: Props & { sources: string[] | undefined }) {
	const { t } = useUiMessages();
	const ja = t("locale") === "ja";
	const { id: workflowId, project, revision, generation } = flow;
	const key = JSON.stringify([instance, project, workflowId, step.id]);
	const scope = useMemo<NodeScope | undefined>(
		() => (generation === null ? undefined : { project, workflowId, taskId: step.id, revision, generation }),
		[project, workflowId, step.id, revision, generation],
	);
	// A run can park, resume or stop without changing the DAG revision.
	// Invalidate permissions immediately while checking the new activity.
	const activityKey = useMemo(() => [step.status, step.active, step.role], [step.status, step.active, step.role]);
	const [snapshot, update] = useState<{
		scope: NodeScope;
		activityKey: typeof activityKey;
		info?: NodeInfo;
		repeatedFailure?: boolean;
		previous?: NodeInfo | undefined;
	}>();
	const [tick, reload] = useState(0);
	const current = snapshot?.scope === scope && snapshot?.activityKey === activityKey;
	const info = current ? snapshot.info : undefined;
	const qc = step.qc;
	const reviewed =
		qc &&
		info?.runs.find(
			(r) =>
				r.seat === "qc" &&
				r.phase === "sealed" &&
				r.runId === qc.runId &&
				r.headSha === qc.headSha &&
				r.verdict === qc.verdict,
		);
	// biome-ignore lint/correctness/useExhaustiveDependencies: manual refresh restarts the poll immediately
	useEffect(() => {
		if (!call || !scope) return;
		let done = false;
		let timer: ReturnType<typeof setTimeout>;
		const poll = async () => {
			try {
				const data = await call("node.info", scope);
				if (!done) update({ scope, activityKey, info: data });
			} catch {
				// Retain only the editor from the same generation. A failed read grants no actions.
				if (!done)
					update((last) => ({
						scope,
						activityKey,
						repeatedFailure: last?.scope === scope && last?.activityKey === activityKey && !last.info,
						previous: last?.scope.generation === scope.generation ? (last.info ?? last.previous) : undefined,
					}));
			}
			if (!done) timer = setTimeout(poll, 3000);
		};
		void poll();
		return () => {
			done = true;
			clearTimeout(timer);
		};
	}, [scope, activityKey, call, tick]);
	// The first read after a decision can race the new graph revision. A
	// rejected read revokes controls but cannot diagnose a lost connection.
	const failed = call && scope && current && !info;
	const raw = info ? info.description : step.description;
	// The header clips long goals. Keep the complete goal in the body unless
	// the generated requirement repeats it verbatim.
	const prefix = `${flow.title}\n${step.title}\n`;
	const body = raw?.startsWith(`${prefix}${flow.title}\nConstraints: `) ? raw.slice(prefix.length) : raw;
	const description = info
		? body
		: body
				?.split("\n")
				.map((line) => criterion(line, ja))
				.join("\n");
	return (
		<div className={styles.body} data-mm-node="details">
			<div className={styles.controls}>
				{failed && snapshot?.repeatedFailure ? (
					<div role="alert">
						{ja
							? "工程の最新情報を取得できません。自動で再試行します。"
							: "Cannot verify the current step. We’ll retry automatically."}
					</div>
				) : failed ? (
					<output>{ja ? "工程の最新情報を再確認中…" : "Checking the step again…"}</output>
				) : call && scope && !info ? (
					<output>{ja ? "工程を確認中…" : "Checking step…"}</output>
				) : null}
				{call && scope && !flow.archive && (
					<Controls
						activity={activity}
						id={key}
						flow={flow}
						step={step}
						info={info}
						editor={snapshot?.scope.generation === generation ? (snapshot.info ?? snapshot.previous) : undefined}
						scope={scope}
						call={call}
						ja={ja}
						reload={() => reload((n) => n + 1)}
					/>
				)}
			</div>
			<div className={styles.facts}>
				<div className={styles.checks}>
					<div className={styles.metrics}>
						<span>{t("status", step.role)}</span>
						<span>
							{t("attempts")} {step.attempts}
						</span>
						<span>
							QC {step.qcRounds}
							{info && ` / ${info.qcBudget}`}
						</span>
						{call && scope && (
							<IconButton
								hierarchy="tertiary"
								aria-label={ja ? "最新の状態を確認" : "Refresh details"}
								onClick={() => reload((n) => n + 1)}
							>
								<RefreshIcon />
							</IconButton>
						)}
					</div>
					{call && scope && !flow.archive && info?.rebuild && flow.scheduling === "paused" && (
						<Proposal
							key={JSON.stringify([scope, info.rebuild])}
							instance={instance}
							scope={scope}
							call={call}
							ja={ja}
							title={step.title}
							plan={info.rebuild}
						/>
					)}
					{call && scope && !flow.archive && (
						<Attempt key={key} scope={scope} call={call} ja={ja} enabled={!!info?.canTune} />
					)}
					{sources && (
						<div>
							{t("integrationFrom")} · {prerequisiteNames({ ...step, dependsOn: sources }, flow.steps, ja)}
							<div>{t("reviewIntegration")}</div>
						</div>
					)}
					{step.dependsOn.length > 0 && (
						<div className={styles.muted}>
							{t("needs")} · {prerequisiteNames(step, flow.steps, ja)}
						</div>
					)}
					{qc && (
						<section className={styles.results} data-mm-node={reviewed ? "results" : undefined}>
							<strong>
								{t("lastQc")} · {t("status", qc.verdict)}
							</strong>
							{reviewed?.summary && <div className={styles.copy}>{reviewed.summary}</div>}
							{reviewed ? (
								<ChangedFiles files={reviewed.files} ja={ja} />
							) : info ? (
								<div className={styles.muted}>
									{ja ? "この QC の詳細を確認できません。" : "QC details unavailable."}
								</div>
							) : null}
							<div className={styles.muted}>{qc.runId}</div>
							<code>{qc.headSha}</code>
						</section>
					)}
					{(description || !!info?.criteria.length) && (
						<details open>
							<summary>{ja ? "要件と合格条件" : "Requirements and checks"}</summary>
							<div className={styles.copy}>{requirements(description, ja)}</div>
							{!!info?.criteria.length && (
								<ul>
									{info.criteria.map((c, i) => (
										<li key={String(i) + c}>{criterion(c, ja)}</li>
									))}
								</ul>
							)}
						</details>
					)}
				</div>
				{info && scope && call && (
					<IncidentLog key={JSON.stringify([key, revision, generation])} scope={scope} call={call} ja={ja} />
				)}
				{info && <History info={info} ja={ja} reviewed={reviewed} />}
			</div>
		</div>
	);
}

function ChangedFiles({ files, ja }: { files: NodeRun["files"]; ja: boolean }) {
	let notice: string | undefined;
	if (!files) notice = ja ? "ファイル一覧を取得できません。" : "File list unavailable.";
	else if (!files.length)
		notice = ja ? "このコミットの変更ファイルはありません。" : "No files listed for this commit.";
	else if (files.length > 40) notice = ja ? "最初の40件を表示しています。" : "Showing the first 40 files.";
	return (
		<div>
			<strong>{ja ? "変更ファイル" : "Changed files"}</strong>
			{files?.slice(0, 40).map((f, i) => (
				<div key={String(i) + f}>
					<code>{f}</code>
				</div>
			))}
			{notice && <div className={styles.muted}>{notice}</div>}
		</div>
	);
}

function IncidentLog({ scope, call, ja }: { scope: NodeScope; call: WorkspaceCall; ja: boolean }) {
	const [rows, show] = useState<import("./node-api.ts").Incident[]>([]);
	const [status, set] = useState<"idle" | "busy" | "more" | "done" | "failed">("idle");
	const load = async () => {
		if (status === "busy") return;
		set("busy");
		try {
			const page = await call("node.errors", { ...scope, before: rows.at(-1)?.seq ?? Number.MAX_SAFE_INTEGER });
			show([...rows, ...page]);
			set(page.length === 32 ? "more" : "done");
		} catch {
			set("failed");
		}
	};
	return (
		<details
			data-mm-incidents=""
			onToggle={(e) => {
				if (e.currentTarget.open && status === "idle") void load();
			}}
		>
			<summary>{ja ? "エラー・停滞の履歴" : "Error and stall history"}</summary>
			<small>
				{ja
					? "過去の記録です。現在の対応要否は Inbox で確認してください。"
					: "Past events. Check Inbox for current requests."}
			</small>
			{rows.map((r) => (
				<div key={r.seq} className={styles.event}>
					<strong>
						{r.kind === "stall"
							? ja
								? "停滞を検知"
								: "Progress stalled"
							: r.kind === "reminder"
								? ja
									? "進捗確認"
									: "Progress check"
								: ja
									? "エラー"
									: "Error"}{" "}
						{r.tool}
					</strong>
					<div className={styles.muted}>
						{new Date(r.at).toLocaleString()} · {r.seat} · {r.runId}
					</div>
				</div>
			))}
			{status === "busy" && <output>{ja ? "読み込み中…" : "Loading…"}</output>}
			{status === "done" && !rows.length && <div>{ja ? "記録はありません。" : "No events."}</div>}
			{(status === "more" || status === "failed") && (
				<Button type="button" hierarchy="secondary" onClick={() => void load()}>
					{status === "failed" ? (ja ? "再試行" : "Retry") : ja ? "以前の記録" : "Older events"}
				</Button>
			)}
		</details>
	);
}
function History({ info, ja, reviewed }: { info: NodeInfo; ja: boolean; reviewed: NodeRun | undefined }) {
	const { t } = useUiMessages();
	return (
		<section>
			<div className={styles.label}>
				<HistoryIcon />
				{ja ? "実行履歴" : "Run history"}
			</div>
			{!info.runs.length && <div className={styles.muted}>{ja ? "まだ実行されていません。" : "No runs yet."}</div>}
			{info.runs.map((run) => (
				<details key={run.runId} data-mm-run={run.runId}>
					<summary>
						{t("status", run.seat)} · {run.model} · {t("status", run.verdict ?? run.phase)}
					</summary>
					<div className={styles.muted}>{run.runId}</div>
					{run !== reviewed && run.summary && <p className={styles.copy}>{run.summary}</p>}
					{run.headSha && <code>{run.headSha}</code>}
					{run !== reviewed && run.files && <ChangedFiles files={run.files} ja={ja} />}
					{run.checks?.map((c, i) => (
						<div key={String(i) + c.file + c.line}>
							<strong>{t("status", c.verdict)}</strong> {c.file} {c.line > 0 ? c.line : ""}
							<p>{c.evidence}</p>
						</div>
					))}
					{info.activity
						.filter((m) => m.runId === run.runId)
						.map((m, i) => (
							<Event key={String(i) + m.kind} entry={m} />
						))}
				</details>
			))}
		</section>
	);
}
function Event({ entry }: { entry: NodeInfo["activity"][number] }) {
	const { t } = useUiMessages();
	const user = /user|steer|followUp/i.test(entry.kind);
	if (entry.text === "Assistant message committed") return null;
	if (entry.kind === "agent_started" || entry.kind === "agent_settled")
		return <div className={styles.muted}>{t("status", entry.kind)}</div>;
	return (
		<div className={styles.event} data-owner={user}>
			<div className={styles.muted}>
				{user ? (t("locale") === "ja" ? "あなた" : "You") : t("status", entry.kind)}
			</div>
			<div className={styles.copy}>{entry.text}</div>
		</div>
	);
}

function Controls({
	activity,
	flow,
	step,
	info,
	editor,
	scope,
	id,
	ja,
	call,
	reload,
}: {
	flow: Flow;
	step: Step;
	info: NodeInfo | undefined;
	activity: Row[] | undefined;
	editor: NodeInfo | undefined;
	scope: NodeScope;
	id: string;
	ja: boolean;
	call: WorkspaceCall;
	reload: () => void;
}) {
	const { t } = useUiMessages();
	const words = useDraftRecord(runDraft, id);
	const brief = useDraftRecord(investigationDraft, id);
	const [localMessage, write] = usePageSlot(draft, id);
	const [previous, keep] = usePageSlot(attempts, id);
	const [localInstruction, edit] = usePageSlot(question, id);
	const message = words.value ?? localMessage;
	const instruction = brief.value || localInstruction;
	const [receipt, report] = usePageSlot(result, id);
	const [review, ask] = useState<NodeRequest>();
	const [expanded, expand] = useState<boolean>();
	const show = expanded ?? !!instruction;
	const lock = useRef(false);
	const allowed = info?.actions ?? [];
	// Another step can advance the revision mid-composition. Keep the input
	// mounted for the same task and generation, but withhold every action
	// until the new snapshot confirms the target.
	const active = editor?.runs.filter((r) => !!r.target) ?? [];
	const [choice, pick] = useState<string>();
	// Inspecting a concurrent planner must not transfer or discard a worker's draft.
	const chosen = choice && active.some((r) => r.target === choice) ? choice : undefined;
	const current = chosen ?? message?.target ?? choice;
	const run = current ? active.find((r) => r.target === current) : active.length === 1 ? active[0] : undefined;
	const draftRun = message?.text ? active.find((r) => r.target === message.target) : undefined;
	const missing = message?.text ? !draftRun : current && !run;
	const changed = info && missing && step.status !== "queued" && step.status !== "waiting";
	const writable =
		(!message?.text || message.target === run?.target) &&
		(editor?.actions.includes("steer") || editor?.actions.includes("followUp"));
	const canInvestigate = editor?.actions.includes("investigate");
	// Receipts describe past commands. Once a decision is recorded, an older
	// poll must not offer the same amendment again while the graph catches up.
	const accepted = receipt?.acceptedAt;
	const a = accepted?.amendmentId && accepted.amendmentId === info?.amendment?.id ? undefined : info?.amendment;
	const sameScope = accepted?.revision === scope.revision && accepted.generation === scope.generation;
	const rework =
		accepted &&
		receipt.action === "rework" &&
		accepted.attempts === step.attempts &&
		accepted.generation === scope.generation &&
		(sameScope || (step.status === "ready" && !a));
	const obsolete =
		accepted &&
		(receipt.action === "investigate"
			? !!a || !sameScope
			: receipt.action === "rework"
				? !rework
				: !!accepted.amendmentId && !sameScope);
	const paused = flow.scheduling === "paused" && !flow.complete;
	const nextStep = flow.canResume
		? ja
			? "詳細を閉じてタスクグラフで「再開」を選んでください。実行可能なほかの工程も再開します。"
			: "Close details and select Resume on the Task Graph. Other eligible steps can also start."
		: ja
			? "現在は再開できません。詳細を閉じてタスクグラフで要対応の項目を確認してください。"
			: "Resume is unavailable. Close details and check the Task Graph for pending requests.";
	const mode = message?.mode ?? "steer";
	const can = (action: Intent) => allowed.includes(action);
	const decision = can("rework") || can("accept_pass") || can("close_failed");
	const pending = receipt?.status === "sending";
	const uncertain = receipt?.status === "unconfirmed";
	const busy = pending || uncertain || !info;
	const valid = (r: NodeRequest) =>
		r.revision === scope.revision &&
		r.generation === scope.generation &&
		can(r.action) &&
		(r.action !== "investigate" || r.text === instruction) &&
		(!("amendmentId" in r) || a?.id === r.amendmentId) &&
		(!("target" in r) || r.target === run?.target);
	const send = async (r: NodeRequest) => {
		if (lock.current || busy || !valid(r)) return;
		lock.current = true;
		const { action, requestId } = r;
		// Transfer to page-only retry state before the host can receive anything.
		// An unrelated draft (for example an investigation) stays on the device.
		if (action === "steer" || action === "followUp") {
			write({ target: r.target, mode: action, text: r.text });
			words.clear();
		} else if (action === "investigate") {
			edit(r.text);
			brief.clear();
		}
		report({ action, requestId, status: "sending" });
		let status: NodeReceipt["status"] = "unconfirmed";
		try {
			const ack = await call("node.act", r);
			if (ack.requestId === requestId) status = ack.status;
		} catch {
			// Losing an acknowledgement cannot establish either success or failure.
		}
		if (action === "steer" || action === "followUp") {
			// A stale reply proves that this dispatch never reached the worker.
			// A retry cannot establish what happened to the original request.
			if (status === "stale" && !previous.some((x) => x.requestId === requestId) && !words.handle.read())
				words.save({ target: r.target, mode: action, text: r.text });
			if (status === "unconfirmed")
				keep((old) =>
					old.some((x) => x.requestId === requestId)
						? old
						: [...old, { requestId, target: r.target, mode: action, text: r.text }],
				);
			if (status === "accepted") {
				keep((old) => old.filter((x) => x.requestId !== requestId));
				write((old) => (old?.target === r.target && old.text === r.text && old.mode === action ? undefined : old));
			}
		} else if (action === "investigate" && status === "stale" && brief.value === r.text && !brief.handle.read()) {
			brief.save(r.text);
		} else if (action === "investigate" && status === "accepted") {
			edit((old) => (old === r.text ? "" : old));
			expand(false);
		}
		report({
			action,
			requestId,
			status,
			...(status === "accepted" && {
				acceptedAt: {
					revision: r.revision,
					generation: r.generation,
					attempts: step.attempts,
					...("amendmentId" in r && { amendmentId: r.amendmentId }),
				},
			}),
			...(status === "accepted" &&
				(action === "steer" || action === "followUp") && {
					sent: { mode: action, text: r.text, target: r.target },
				}),
		});
		lock.current = false;
		ask(undefined);
		reload();
	};
	const start = (op: NodeAction) => {
		if (lock.current || busy) return;
		const retry =
			op.action === "steer" || op.action === "followUp"
				? previous.find((x) => x.target === op.target && x.mode === op.action && x.text === op.text)
				: undefined;
		const request = { ...scope, ...op, requestId: retry?.requestId ?? crypto.randomUUID() };
		if (op.action === "steer" || op.action === "followUp") void send(request);
		else ask(request);
	};
	const labels: Record<Intent, string> = ja
		? {
				steer: "今すぐ送信",
				followUp: "次のターン",
				investigate: step.status === "needs_human" ? "QC 結果を調査" : "次の QC 後に保留して調査",
				abort: "実行を中断",
				cancel: "調査予約を取り消す",
				rework: "再作業を承認",
				accept_pass: "QC 合格を受理",
				close_failed: "再試行せず調査を終了",
				extend: "QC をもう1回許可",
			}
		: {
				steer: "Send now",
				followUp: "Next turn",
				investigate: step.status === "needs_human" ? "Investigate QC result" : "Hold after next QC",
				abort: "Stop this run",
				cancel: "Cancel investigation",
				rework: "Approve rework",
				accept_pass: "Accept QC pass",
				close_failed: "Close without retry",
				extend: "Add one QC round",
			};
	const explanation = (op: Intent) => {
		if (op === "abort")
			return ja
				? "実行を中断すると、途中の変更が残ることがあります。タスクグラフ全体が一時停止し、Studio での復旧が必要になる場合があります。"
				: "Stopping can leave partial changes and pause the Task Graph. You may need to recover the run in Studio.";
		if (op === "investigate" && step.status === "needs_human")
			return ja
				? "直近の QC 結果を調査します。調査結果を確認して判断するまで、この工程は保留になります。"
				: "Investigate the latest QC result. This step stays on hold until you review the findings and decide.";
		if (op === "investigate")
			return ja
				? "QC 後にこの工程を保留して調査します。独立した工程は続行できます。"
				: "Hold this step at QC for investigation. Independent work can continue.";
		if (op === "cancel")
			return ja
				? "保留を解除すると後続の処理が進む場合があります。"
				: "Cancelling a hold can allow dependent work to start.";
		if (op === "rework" && paused)
			return ja
				? "自動実行は一時停止中です。承認だけでは再作業は始まりません。"
				: "Scheduling is paused. Approving rework will not start another attempt.";
		if (op === "close_failed")
			return ja
				? "調査を終了しても、この工程は未合格のままです。再試行や後続工程の開始は行いません。"
				: "This step remains unverified. Closing the investigation will not retry it or release dependent steps.";
		if (op === "extend")
			return ja
				? "上限の変更だけでは再作業を開始しません。"
				: "This raises the QC limit. Rework won’t start automatically.";
		return ja
			? "この判断を記録します。後続の処理が始まる場合があります。"
			: "Record this decision. Further work can start.";
	};
	const stale = review && !valid(review);
	useEffect(() => {
		if (stale && !lock.current) {
			ask(undefined);
			report({ action: review.action, requestId: review.requestId, status: "stale", reviewClosed: true });
		}
	}, [review, stale, report]);
	const reviewClosed = ja
		? "確認中に状態が変わったため、送信していません。この工程の最新情報を確認してから、必要な操作を選び直してください。"
		: "The state changed during review. Nothing was sent. Check the current step and choose the action again if needed.";
	const update = (text: string, timing: Draft["mode"] = mode) => {
		if (!run?.target) return;
		const next = { target: run.target, text, mode: timing };
		write(next);
		if (text) words.save(next);
		else words.clear();
	};
	return (
		<>
			{(words.failed || brief.failed) && <div role="alert">{draftWarning(ja)}</div>}
			{receipt && !receipt.dismissed && !obsolete && (
				<output data-mm-node-receipt={receipt.status} data-action={receipt.action} className={styles.receipt}>
					{labels[receipt.action]} ·{" "}
					{pending
						? t("pending")
						: receipt.status === "accepted"
							? ja
								? "受付済み"
								: "Accepted"
							: receipt.status === "stale"
								? receipt.reviewClosed
									? reviewClosed
									: t("stale")
								: uncertain
									? t("unknown")
									: receipt.status === "withheld"
										? ja
											? "機密情報の可能性があるため送信しませんでした。内容を見直してください。"
											: "Not sent. Check your text for possible sensitive information."
										: t("denied")}
					{!pending && (
						<Button
							hierarchy="tertiary"
							onClick={() => report(accepted?.amendmentId ? { ...receipt, dismissed: true } : undefined)}
						>
							{uncertain
								? ja
									? "履歴を確認しました"
									: "I checked the history"
								: ja
									? "通知を閉じる"
									: "Dismiss"}
						</Button>
					)}
				</output>
			)}
			{paused && (rework || (step.status === "ready" && !a)) && (
				<output data-mm-node="resume-hint" data-can-resume={flow.canResume}>
					{t("paused")} · {nextStep}
				</output>
			)}
			{changed && (
				<div role="alert">
					{ja
						? "実行が切り替わりました。この下書きは元の実行にのみ送信できます。"
						: "This run changed. Instructions cannot be transferred."}
					{message?.text && <div className={styles.copy}>{message.text}</div>}
					<Button
						hierarchy="tertiary"
						disabled={busy}
						onClick={() => {
							write(undefined);
							words.clear();
							pick(undefined);
						}}
					>
						{ja ? "下書きを破棄して更新" : "Discard draft and refresh"}
					</Button>
				</div>
			)}
			{info && (active.length > 1 || (active.length === 1 && !run)) && (
				<RowList>
					<PickRow
						label={ja ? "送信先" : "Run"}
						value={run?.target ?? ""}
						placeholder={ja ? "実行を選択" : "Select a run"}
						options={active.map((r) => ({ value: r.target ?? "", label: `${r.runId} · ${r.model}` }))}
						onPick={(value) => {
							if (!message?.text) write(undefined);
							pick(value);
						}}
					/>
				</RowList>
			)}
			{run?.target && editor && (
				<>
					{info && (
						<Live
							row={activity?.find((r) => r.runId === run.runId)}
							run={run}
							info={info}
							ja={ja}
							sent={receipt?.sent}
						/>
					)}
					{writable && (
						<div className={styles.composer}>
							<TextArea
								data-mm-node="message"
								aria-label={ja ? "この実行への指示" : "Instruction for this run"}
								disabled={pending || uncertain}
								rows={3}
								value={message?.text ?? ""}
								placeholder={ja ? "指示を入力…" : "Enter an instruction…"}
								maxLength={16000}
								onValueChange={(text) => update(text)}
							/>
							<div className={styles.tools}>
								<SegmentedControl.Root
									aria-label={ja ? "送信のタイミング" : "Delivery"}
									value={[mode]}
									density="compact"
									onValueChange={(values) => {
										const v = values[0];
										if (v) update(message?.text ?? "", v);
									}}
								>
									{(["steer", "followUp"] as const).map((k) => (
										<SegmentedControl.Item key={k} value={k} disabled={busy || !can(k)} data-mm-node={k}>
											{labels[k]}
										</SegmentedControl.Item>
									))}
								</SegmentedControl.Root>
								<IconButton
									hierarchy="primary"
									density="default"
									aria-label={ja ? "指示を送る" : "Send instruction"}
									data-mm-node="send"
									disabled={busy || !can(mode) || !message?.text.trim()}
									onClick={() =>
										message && start({ action: mode, text: message.text, target: message.target })
									}
								>
									<ArrowUpwardIcon />
								</IconButton>
							</div>
						</div>
					)}
					{can("abort") && (
						<Button
							hierarchy="tertiary"
							semantic="negative"
							iconStart={<StopCircleIcon />}
							disabled={busy}
							data-mm-node="abort"
							onClick={() => run.target && start({ action: "abort", target: run.target })}
						>
							{labels.abort}
						</Button>
					)}
				</>
			)}
			{info && !active.length && step.status === "queued" && (
				<div className={styles.muted}>
					{ja
						? "回答を記録しました。工程の再開を待っています。"
						: "Answer recorded. Waiting for this step to resume."}
				</div>
			)}
			{info && !active.length && step.status === "waiting" && (
				<div className={styles.muted}>
					{ja
						? "依頼したチャットか Studio の Home で回答してください。"
						: "Answer in the original conversation or Studio Home."}
				</div>
			)}
			{/* A step may stop accepting input while the owner looks at another node.
			    Keep the draft readable without reviving a target or a retry. */}
			{info && !changed && (!run || !writable) && words.value && (
				<details open>
					<summary>{ja ? "指示の下書き（読み取り専用）" : "Instruction draft (read only)"}</summary>
					{draftRun && draftRun.target !== run?.target && (
						<div>
							{ja
								? `編集するには ${draftRun.runId} を選択してください。`
								: `Select ${draftRun.runId} to edit this instruction.`}
						</div>
					)}
					<div className={styles.copy}>{words.value.text}</div>
				</details>
			)}
			{info && !canInvestigate && brief.value && (
				<details open>
					<summary>{ja ? "追加調査の下書き（読み取り専用）" : "Investigation draft (read only)"}</summary>
					<div className={styles.copy}>{brief.value}</div>
				</details>
			)}
			{canInvestigate && (
				<div className={styles.section}>
					<Button
						hierarchy="tertiary"
						iconStart={<CallSplitIcon />}
						disabled={busy}
						data-mm-node="investigate"
						aria-expanded={show}
						onClick={() => expand(!show)}
					>
						{labels.investigate}
					</Button>
					{show && (
						<Stack gap="small" align="stretch">
							<TextArea
								aria-label={ja ? "追加調査の内容" : "Investigation brief"}
								placeholder={ja ? "調査する内容を入力…" : "What should be checked?"}
								data-mm-node="question"
								rows={3}
								maxLength={4000}
								disabled={pending || uncertain}
								value={instruction}
								onValueChange={(text) => {
									edit(text);
									if (text) brief.save(text);
									else brief.clear();
								}}
							/>
							<Button
								data-mm-node="review"
								disabled={busy || !instruction.trim()}
								onClick={() => start({ action: "investigate", text: instruction })}
							>
								{ja ? "調査内容を確認" : "Review investigation"}
							</Button>
						</Stack>
					)}
				</div>
			)}
			{a && (
				<section className={styles.section}>
					<strong
						data-mm-node="investigation-status"
						data-state={decision ? "decision" : a.summary ? "reported" : a.status}
					>
						{ja ? "追加調査" : "Investigation"} ·{" "}
						{decision
							? ja
								? "判断待ち"
								: "Decision needed"
							: a.summary
								? ja
									? "調査完了"
									: "Findings ready"
								: t("status", a.status)}
					</strong>
					{paused && <div className={styles.muted}>{t("paused")}</div>}
					<p className={styles.copy}>{a.instruction}</p>
					{a.rationale && <p>{a.rationale}</p>}
					{a.summary && <p>{a.summary}</p>}
					{(["cancel", "rework", "accept_pass", "close_failed"] as const).filter(can).map((action) => (
						<Button
							key={action}
							hierarchy="tertiary"
							disabled={busy}
							data-mm-node={action}
							onClick={() => start({ action, amendmentId: a.id })}
						>
							{labels[action]}
						</Button>
					))}
				</section>
			)}
			{can("extend") ? (
				<Button
					hierarchy="tertiary"
					disabled={busy}
					data-mm-node="extend"
					onClick={() => start({ action: "extend" })}
				>
					{labels.extend}
				</Button>
			) : (
				info &&
				!can("close_failed") &&
				step.qcRounds >= info.qcBudget &&
				(step.status === "held" || step.status === "needs_human") && (
					<div className={styles.muted}>
						{ja
							? "QC 上限に達しました。上限変更には自動実行を一時停止し、実行の終了を確認してください。"
							: "QC limit reached. Pause scheduling and wait for runs to settle before increasing it."}
					</div>
				)
			)}
			{review && !stale && (
				<ConfirmSheet
					title={labels[review.action]}
					text={explanation(review.action)}
					act={labels[review.action]}
					danger={["abort", "cancel", "close_failed"].includes(review.action)}
					onClose={() => ask(undefined)}
					onConfirm={() => send(review)}
				>
					<div className={styles.review}>
						<strong>
							{scope.project} / {step.title}
						</strong>
						<div>
							{scope.workflowId} · {step.id} · {t("revision", scope.revision)}
						</div>
						{review.action === "rework" && paused && (
							<div data-mm-node="rework-confirm" data-can-resume={flow.canResume}>
								{nextStep}
							</div>
						)}
						{review.action === "abort" && (
							<div>
								{run?.runId} · {run?.model}
							</div>
						)}
						{review.action === "investigate" && <div className={styles.copy}>{review.text}</div>}
						{"amendmentId" in review && (
							<>
								<div>{a?.instruction}</div>
								{a?.summary && <p>{a.summary}</p>}
								{step.qc && (
									<div>
										QC · {t("status", step.qc.verdict)} · {step.qc.runId}
										<br />
										<code>{step.qc.headSha}</code>
									</div>
								)}
							</>
						)}
					</div>
				</ConfirmSheet>
			)}
		</>
	);
}

function Live({
	row,
	run,
	info,
	ja,
	sent,
}: {
	row: Row | undefined;
	run: NodeRun;
	info: NodeInfo;
	ja: boolean;
	sent: Draft | undefined;
}) {
	const { t } = useUiMessages();
	const feed = useRef<HTMLDivElement>(null);
	const pinned = useRef(true);
	useLayoutEffect(() => {
		const el = feed.current;
		if (row && el && pinned.current) el.scrollTop = el.scrollHeight;
	}, [row]);
	const events = row
		? []
		: info.activity
				.filter(
					(entry) =>
						entry.runId === run.runId &&
						entry.text !== "Assistant message committed" &&
						entry.kind !== "agent_started",
				)
				.slice(-3);
	return (
		<div className={styles.chat} data-mm-stream={row?.runId}>
			<div className={styles.label}>
				<SmartToyIcon />
				{t("status", run.seat)} · {run.model}
			</div>
			<div className={styles.muted}>{run.runId}</div>
			{row || events.length > 0 || sent?.target === run.target ? (
				<div
					ref={feed}
					className={styles.feed}
					onScroll={(e) => {
						const el = e.currentTarget;
						pinned.current = el.scrollHeight - el.clientHeight - el.scrollTop <= 8;
					}}
				>
					{sent && sent.target === run.target && (
						<Event entry={{ kind: sent.mode, text: sent.text, runId: run.runId }} />
					)}
					{row && <CardLog row={row} expanded />}
					{events.map((entry, i) => (
						<Event key={String(i) + entry.kind} entry={entry} />
					))}
				</div>
			) : (
				<span className={styles.muted}>
					{ja ? "実行中です。まだメッセージはありません。" : "Running. No messages yet."}
				</span>
			)}
		</div>
	);
}
