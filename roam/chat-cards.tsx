// Conversation entries and personal requests resolve a live, owner-only
// projection. The transcript is neither an authorization nor model input.
import { Button, Notice, TextArea } from "@earendil-works/elanor-react";
import {
	ConfirmSheet,
	plugin,
	SheetFrame,
	slotOf,
	useHost,
	usePageSlot,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps, EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ArchiveAction, ArchiveHistory, archiveLabel } from "./archive.tsx";
import styles from "./chat-cards.module.css";
import { originOf, ReturnSource } from "./chat-goal.tsx";
import { type DagNotification, isRetry, retryOffer } from "./dag-event.ts";
import { Discussion } from "./discussion.tsx";
import { claimReply, homePart, type ReplyAttempt, settleReply } from "./draft-state.ts";
import { draftWarning, useWords, words } from "./drafts.ts";
import type { HomeCard, HomeCards, HomeReceipt } from "./home-api.ts";
import { criterion, requirements, wording } from "./home-copy.ts";
import { useDashboard } from "./hook.ts";
import toast from "./launch.module.css";
import { activity, destination, openCard, openWorkspace, scope, selection, view } from "./launch.tsx";
import { useUiMessages } from "./messages.ts";
import { mmPlugin } from "./plugin.ts";
import { ChatProposal } from "./proposal.tsx";
import { pendingRebuild, rebuildInProgress } from "./rebuild.ts";
import { RetryButtons, RetryHeader } from "./retry.tsx";
import type { Decision, ReturnLink } from "./return-link.ts";
import { ReworkNote } from "./rework-note.tsx";
import type { DashboardProps, Flow } from "./wire.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

export function ChatEntry({
	entry,
	committed,
	session,
	conversation,
}: EntryRendererProps<{ receipt: string; result?: string }>) {
	const { links } = useDashboard();
	if (!committed || typeof entry.data?.receipt !== "string") return null;
	const targets = links?.filter(
		(l) => l.receipt === entry.data.receipt && l.origin.session === session && l.origin.conversation === conversation,
	);
	if (!targets?.length) return null;
	if (entry.data.result !== undefined) {
		const link = targets.find((l) => l.binding === entry.data.result);
		if (!link?.complete || !link.summary) return null;
		return (
			<section data-mm-home="summary" aria-live="polite" className={styles.summary}>
				<strong>
					Home AI · <bdi>{link.project}</bdi>
				</strong>
				<div>{link.summary}</div>
			</section>
		);
	}
	return (
		<div data-mm-home="transcript">
			{targets.map((l) => (
				<ChatCard key={l.binding} binding={l.binding} />
			))}
		</div>
	);
}

// Old notifications carry only the event digest. Resolve it against the
// current owner route, not the event text, including after a page reload.
export function RebuildEntry({ entry, committed, session, conversation }: EntryRendererProps<DagNotification>) {
	const { links } = useDashboard();
	const data = entry.data;
	if (!committed || data?.kind !== "intervention" || !data.event) return null;
	const link = links?.find(
		(l) =>
			(l.rebuild?.event === data.event || l.retries?.some((r) => r.event === data.event)) &&
			l.receipt === data.receipt &&
			l.project === data.project &&
			l.workflowId === data.workflowId &&
			l.origin.session === session &&
			l.origin.workspace === session &&
			l.origin.conversation === conversation,
	);
	if (!link) return null;
	const retry = link.retries?.find((r) => r.event === data.event);
	if (retry)
		return (
			<div data-mm-home="notification">
				<ChatCard key={retry.id} binding={link.binding} retry={retry} />
			</div>
		);
	return link.rebuild && link.rebuild.event === data.event ? (
		<div data-mm-home="notification">
			<ChatCard key={link.binding} binding={link.binding} decision={link.rebuild.key} />
		</div>
	) : null;
}

function RunMeter({ snapshot, status, ja }: Pick<DashboardProps, "snapshot" | "status"> & { ja: boolean }) {
	if (status !== "offline" && snapshot?.mode !== "workspace") return null;
	const usage = status === "ready" ? snapshot?.runUsage : undefined;
	const label = ja ? "実行中" : "Running";
	const title = !usage
		? ja
			? "接続を確認してください。現在の実行数を取得できません。"
			: "No current reading. Check the connection."
		: ja
			? "全プロジェクトの実行数（QC 含む） / 設定上限。未確定の枠は別に表示します。"
			: "Active runs across all projects (including QC) vs. the configured limit. Uncertain slots are shown separately.";
	const used = usage ? usage.running + usage.uncertain : 0;
	return (
		<output
			className={styles.runMeter}
			data-mm-chat="runs"
			data-state={!usage ? "unknown" : used >= usage.limit ? "full" : used ? "active" : "idle"}
			title={title}
			aria-label={ja ? "全プロジェクトの同時実行数" : "Concurrent runs across all projects"}
			aria-live="polite"
			aria-atomic="true"
		>
			{usage && (
				<svg
					aria-hidden="true"
					width="14"
					height="14"
					viewBox="0 0 16 16"
					fill="none"
					stroke="currentColor"
					strokeWidth="2.5"
				>
					<circle cx="8" cy="8" r="6" opacity="0.25" />
					<circle
						cx="8"
						cy="8"
						r="6"
						transform="rotate(-90 8 8)"
						pathLength={usage.limit}
						strokeDasharray={`${Math.min(usage.running, usage.limit)} ${usage.limit}`}
					/>
				</svg>
			)}
			<span>{label}</span>
			<bdi>{usage ? `${usage.running} / ${usage.limit}` : "—"}</bdi>
			{usage && usage.uncertain > 0 && (
				<span>
					{ja ? "未確定" : "Uncertain"} {usage.uncertain}
				</span>
			)}
		</output>
	);
}

export function ReturnBar(props: ComposerButtonProps) {
	const origin = originOf(props.where);
	const { links, snapshot, call, status } = useDashboard();
	const { t } = useUiMessages();
	const ja = t("locale") === "ja";
	const { open, close, isOpen } = useSheet();
	const targets =
		links?.filter(
			({ origin: o, project, workflowId }) =>
				o.workspace === origin.workspace &&
				o.session === origin.session &&
				o.conversation === origin.conversation &&
				!snapshot?.flows.some((f) => f.archive && f.project === project && f.id === workflowId),
		) ?? [];
	const count = targets.reduce((n, l) => n + l.attention, 0);
	const label = ja ? "この会話の案件" : "Conversation goals";
	const proposals = targets.filter((l) => l.rebuild);
	const offers = targets.flatMap((l) => l.retries?.map((retry) => ({ binding: l.binding, retry })) ?? []);
	const [single] = offers;
	const [, select] = usePageSlot(openCard);
	return (
		<>
			<ReturnSource {...props} />
			{single && (
				<RetryHeader ja={ja} openGoals={() => open("goals")}>
					{offers.length === 1 ? (
						<ChatCard {...single} key={single.retry.id} inComposer />
					) : (
						<Button
							type="button"
							density="compact"
							data-mm-home="open-retries"
							aria-haspopup="dialog"
							onClick={() => open("goals")}
						>
							{ja ? `再試行の判断 ${offers.length} 件` : `Retry decisions (${offers.length})`}
						</Button>
					)}
				</RetryHeader>
			)}
			<RunMeter snapshot={snapshot} status={status} ja={ja} />
			{proposals.map((l) => (
				<Button
					key={l.binding}
					type="button"
					density="compact"
					data-mm-home="open-proposal"
					aria-haspopup="dialog"
					onClick={() => select(l.binding)}
				>
					{ja ? "Supervisor の提案を確認" : "Review Supervisor proposal"} · {l.project} / {l.rebuild?.taskId}
				</Button>
			))}
			{targets.length > 0 && (
				<Button
					type="button"
					hierarchy="tertiary"
					density="compact"
					lang={t("locale")}
					data-mm-home="open"
					aria-haspopup="dialog"
					onClick={() => open("goals")}
				>
					{ja ? `案件 ${targets.length} 件` : `Goals (${targets.length})`}
					{count > 0 && <strong> · {ja ? `要対応 ${count} 件` : `${count} pending`}</strong>}
				</Button>
			)}
			{call && snapshot?.mode === "workspace" && (
				<>
					<Button
						type="button"
						hierarchy="tertiary"
						density="compact"
						data-mm-home="archive"
						aria-haspopup="dialog"
						onClick={() => open("archive")}
					>
						{ja ? "アーカイブ" : "Archive"}
					</Button>
					{isOpen("archive") && (
						<SheetFrame title={ja ? "この会話のアーカイブ" : "Conversation archive"} onClose={close}>
							<ArchiveHistory
								key={JSON.stringify([snapshot.instance, origin])}
								origin={origin}
								call={call}
								ja={ja}
							/>
						</SheetFrame>
					)}
					{isOpen("goals") && (
						<SheetFrame title={label} onClose={close}>
							{targets.length === 0 && (
								<div>
									{ja
										? "現在の案件はありません。保管した案件はアーカイブで確認できます。"
										: "No current goals. See Archive for saved graphs."}
								</div>
							)}
							{targets.map((l) => (
								<ChatCard key={l.binding} binding={l.binding} onNavigate={close} />
							))}
						</SheetFrame>
					)}
				</>
			)}
		</>
	);
}

// Keep request delivery active across app switches. Only announce actual
// transitions. Opening an old conversation should not replay all reports.
export function Monitor() {
	const { links, snapshot } = useDashboard();
	const { t } = useUiMessages();
	const ja = t("locale") === "ja";
	const [launch] = usePageSlot(activity);
	const { open, isOpen, close } = useSheet();
	const previous = useRef<Map<string, ReturnLink> | undefined>(undefined);
	const [report, show] = useState("");
	const [requested, select] = usePageSlot(openCard);
	useEffect(() => {
		if (requested) open("goal-card", { ended: () => select("") });
	}, [requested, open, select]);
	useEffect(() => {
		if (!snapshot) {
			previous.current = undefined;
			show("");
			return;
		}
		const next = new Map<string, ReturnLink>();
		for (const l of links ?? []) {
			const before = previous.current?.get(l.binding);
			if (before && l.attention > before.attention) show(l.binding);
			next.set(l.binding, l);
		}
		previous.current = next;
	}, [links, snapshot]);
	const link = links?.find((l) => l.binding === report && (l.complete || l.attention));
	if (requested && isOpen("goal-card"))
		return (
			<SheetFrame title={ja ? "案件" : "Goal"} onClose={close}>
				<ChatCard binding={requested} onNavigate={close} />
			</SheetFrame>
		);
	if (!link || link.complete) return null;
	const title = ja ? "要対応" : "Needs attention";
	if (launch) return null;
	return (
		<div className={toast.toast} lang={t("locale")} data-mm-home="attention">
			<Notice.Root live semantic="information" onClose={() => show("")}>
				<Notice.Icon />
				<Notice.Title>
					{title} · {link.project}
				</Notice.Title>
				<Notice.Actions>
					<Notice.Action
						onClick={() => {
							select(link.binding);
							show("");
						}}
					>
						{ja ? "確認する" : "Review"}
					</Notice.Action>
				</Notice.Actions>
				<Notice.Close aria-label={ja ? "閉じる" : "Dismiss"} />
			</Notice.Root>
		</div>
	);
}

type CardProps = {
	binding: string;
	decision?: string;
	retry?: Decision;
	inComposer?: boolean;
	onNavigate?: () => void;
};
export function ChatCard(props: CardProps) {
	const { links, snapshot, call, send } = useDashboard();
	const link = links?.find((l) => l.binding === props.binding);
	const ref = props.retry;
	if (
		ref &&
		(snapshot?.truncated ||
			!link?.retries?.some(
				(r) => r.id === ref.id && r.taskId === ref.taskId && r.key === ref.key && r.event === ref.event,
			))
	)
		return null;
	const flow = snapshot?.flows.find((f) => f.project === link?.project && f.id === link?.workflowId);
	if (!link || !snapshot || !flow || !call) return null;
	return (
		<LiveCard
			key={JSON.stringify([snapshot.instance, link.binding, link.project, link.workflowId])}
			{...props}
			instance={snapshot.instance}
			link={link}
			flow={flow}
			call={call}
			send={send}
		/>
	);
}
type Review = { card: HomeCard; choice: string; label: string; answer?: string };
const replies = plugin(mmPlugin.name).pageSlot<ReplyAttempt | undefined>("answer-attempt", { initial: undefined });
function LiveCard({
	link,
	instance,
	decision,
	retry,
	inComposer,
	flow,
	call,
	send,
	onNavigate,
}: CardProps & { link: ReturnLink; instance: string; flow: Flow; call: WorkspaceCall; send: DashboardProps["send"] }) {
	const { t } = useUiMessages();
	const ja = t("locale") === "ja";
	const [, choose] = usePageSlot(selection, instance);
	const [, setProject] = usePageSlot(scope, instance);
	const [, setView] = usePageSlot(view);
	const { project, workflowId, stamp } = link;
	const host = useHost();
	const [result, set] = useState<{ stamp: string; frame: HomeCards | null }>();
	const [refresh, reload] = useState(0);
	const token = JSON.stringify([stamp, flow.revision, flow.generation, refresh]);
	const [check, reviewAction] = useState<{ stamp: string; review: Review | "pause" }>();
	const review = check?.stamp === token ? check.review : undefined;
	const ask = (review?: Review | "pause") => reviewAction(review ? { stamp: token, review } : undefined);
	useEffect(() => {
		if (check && check.stamp !== token) reviewAction(undefined);
	}, [check, token]);
	const [status, note] = useState<HomeReceipt["status"]>();
	const [busy, lock] = useState(false);
	const running = useRef(false);
	useEffect(() => {
		let gone = false;
		const read = async () => {
			try {
				const data = await call("home.cards", { project, workflowId });
				if (!gone)
					set({ stamp: token, frame: data.project === project && data.workflowId === workflowId ? data : null });
			} catch {
				if (!gone) set({ stamp: token, frame: null });
			}
		};
		void read();
		return () => {
			gone = true;
		};
	}, [call, project, workflowId, token]);
	const frame = result?.stamp === token ? result.frame : undefined;
	const current =
		frame && frame.revision === flow.revision && frame.generation === flow.generation ? frame : undefined;
	const cards =
		current?.cards.filter((c) => (!decision || c.key === decision) && !rebuildInProgress(flow, current, c)) ?? [];
	const proposal = current && flow.scheduling === "paused" ? pendingRebuild(current) : undefined;
	const step = proposal && flow.steps.find((s) => s.id === proposal.taskId);
	const report =
		!decision && !onNavigate && link.complete && current?.complete
			? cards.find((c) => c.kind === "complete")
			: undefined;
	const selected = review === "pause" ? undefined : review;
	const valid =
		current &&
		(review === "pause"
			? flow.canPause
			: cards.some((c) => c.id === selected?.card.id && c.options.some((o) => o.id === selected?.choice)));
	const submit = async () => {
		if (!current || !review || !valid || running.current) return;
		let settle: ((receipt: HomeReceipt) => void) | undefined;
		if (review !== "pause" && review.answer !== undefined) {
			const part = homePart("answer", instance, project, workflowId, link.binding, review.card.key);
			const slot = slotOf(host, words, part);
			const attempt = slotOf(host, replies, part);
			const answer = review.answer;
			const id = crypto.randomUUID();
			if (!claimReply(slot, attempt.read(), answer)) {
				ask(undefined);
				note("stale");
				return;
			}
			attempt.set({ phase: "sending", id });
			settle = (receipt) => attempt.set((before) => settleReply(before, id, answer, receipt, slot.read()));
		}
		running.current = true;
		lock(true);
		ask(undefined);
		note(undefined);
		const { revision, generation } = current;
		const target = { project, workflowId, revision, generation };
		try {
			if (review === "pause") {
				const outcome = await send({ ...target, instance, action: "pause" });
				note(outcome === "ok" ? "accepted" : outcome === "stale" ? "stale" : "unconfirmed");
			} else {
				const { card, choice, answer } = review;
				const receipt = await call("home.reply", {
					...target,
					id: card.id,
					choice,
					...(answer !== undefined && { answer }),
				});
				settle?.(receipt);
				note(receipt.status);
			}
		} catch {
			settle?.({ status: "unconfirmed" });
			note("unconfirmed");
		} finally {
			running.current = false;
			lock(false);
			set(undefined);
			reload((n) => n + 1);
		}
	};
	const retryButtons = (card: HomeCard, place: "card" | "notification" | "composer") =>
		current && retryOffer(current, card, flow) ? (
			<RetryButtons
				key={JSON.stringify([token, card.id])}
				frame={current}
				card={card}
				instance={instance}
				call={call}
				ja={ja}
				place={place}
			>
				{(japanese) => <Facts card={card} ja={japanese} title={current.title} />}
			</RetryButtons>
		) : null;
	if (retry) {
		const c = cards.find((v) => v.id === retry.id && v.key === retry.key && v.taskId === retry.taskId);
		return c && !flow.archive ? retryButtons(c, inComposer ? "composer" : "notification") : null;
	}
	const pause = ja ? "自動実行を一時停止" : "Pause new work";
	const action = selected?.label ?? pause;
	const feedback = {
		accepted: ja ? "受け付けました" : "Decision recorded",
		withheld: undefined, // Show the reason beside the affected answer, not every question.
		stale: ja
			? "状況が変わりました。最新の依頼を確認してください。"
			: "The request changed. Review the current state.",
		unconfirmed: ja
			? "反映を確認できません。再送する前に状態を確認してください。"
			: "Unconfirmed. Check the current state before retrying.",
	};
	return (
		<section data-mm-home="card" lang={t("locale")} className={styles.card}>
			<div className={styles.row}>
				<span className={styles.meta}>
					<strong>Task Graph</strong> · {project}
				</span>
				<Button
					type="button"
					hierarchy="tertiary"
					density="compact"
					data-mm-home="dag"
					onClick={() => {
						choose(destination(project, workflowId));
						setProject(project);
						setView("dag");
						onNavigate?.();
						openWorkspace();
					}}
				>
					{ja ? "タスクグラフを開く" : "Open Task Graph"}
				</Button>
			</div>
			<strong>{flow.title}</strong>
			<div className={styles.row}>
				<span className={styles.meta}>
					{flow.archive
						? archiveLabel(flow.archive, ja)
						: link.complete
							? ja
								? "完了"
								: "Complete"
							: flow.scheduling === "paused"
								? ja
									? "一時停止中"
									: "Paused"
								: link.attention
									? ja
										? "要対応"
										: "Needs attention"
									: ja
										? "進行中"
										: "In progress"}{" "}
					· QC {current?.passed ?? flow.steps.filter((s) => s.qc?.verdict === "pass").length}/
					{current?.total ?? flow.steps.filter((s) => s.qcEligible !== false).length}
					{current && current.running > 0 && ` · ${ja ? "実行中" : "Running"} ${current.running}`}
				</span>
				{!decision && flow.canPause && !link.complete && (
					<Button
						hierarchy="tertiary"
						density="compact"
						data-mm-home="pause"
						disabled={!current || busy}
						onClick={() => ask("pause")}
					>
						{pause}
					</Button>
				)}
			</div>
			{!decision &&
				flow.steps
					.filter((s) => s.active)
					.map((s) => (
						<div key={s.id} className={styles.meta}>
							{ja ? "作業中" : "Working on"} · {s.title}
						</div>
					))}
			{status && feedback[status] && (!current?.complete || status !== "accepted") && (
				<output>{feedback[status]}</output>
			)}
			{frame !== undefined && !current ? (
				<>
					<output>{ja ? "最新の依頼を確認できませんでした。" : "Could not verify the latest request."}</output>
					<Button onClick={() => reload((n) => n + 1)}>{ja ? "再読み込み" : "Reload"}</Button>
				</>
			) : !current ? (
				<output className={styles.meta}>{ja ? "更新中…" : "Updating…"}</output>
			) : decision && !cards.length && !current.truncated ? (
				<span>{ja ? "この依頼は終了しました" : "This request has closed."}</span>
			) : null}
			{report && current && <Results key={report.id} card={report} frame={current} ja={ja} />}
			{current &&
				cards
					.filter((card) => card.kind !== "complete" || !!onNavigate)
					.map((card) => (
						<Question
							key={card.key}
							retry={retryButtons(card, "card")}
							proposal={
								step &&
								!busy &&
								proposal === card &&
								link.rebuild?.id === card.id &&
								link.rebuild.key === card.key &&
								link.rebuild.taskId === step.id ? (
									<ChatProposal
										key={JSON.stringify([token, card.id, step])}
										frame={current}
										step={step}
										card={proposal}
										call={call}
										ja={ja}
										instance={instance}
									/>
								) : null
							}
							call={call}
							frame={current}
							card={card}
							instance={instance}
							binding={link.binding}
							busy={busy}
							ja={ja}
							ask={ask}
						/>
					))}
			{current && onNavigate && !decision && !busy && !review && (
				<ArchiveAction
					key={JSON.stringify([token, current.cards[0]?.id])}
					call={call}
					ja={ja}
					link={link}
					flow={flow}
					frame={current}
				/>
			)}
			{current?.truncated && (
				<small>
					{ja ? "ほかの依頼は Studio の Home で確認できます。" : "See Studio Home for remaining requests."}
				</small>
			)}
			{review && valid && (
				<ConfirmSheet
					title={action}
					act={action}
					danger={["rejected", "close_failed", "reset-all"].includes(selected?.choice ?? "")}
					text={
						selected
							? wording(selected.card, ja, current.enabled).question
							: ja
								? "実行中の作業は続きます。"
								: "Work already in progress will continue."
					}
					onClose={() => ask(undefined)}
					onConfirm={submit}
				>
					<div className={styles.content}>
						<strong>
							{project} / {flow.title}
						</strong>
						<div>
							{workflowId} · {t("revision", flow.revision)}
						</div>
						{selected && (
							<>
								<strong>{selected.card.title}</strong>
								<Facts card={selected.card} ja={ja} title={flow.title} />
								{selected.card.kind === "recovery" && (
									<div>{wording(selected.card, ja, current.enabled).advice}</div>
								)}
								<div>{selected.answer}</div>
							</>
						)}
					</div>
				</ConfirmSheet>
			)}
		</section>
	);
}

// The optional AI summary and the verified local results have separate lifetimes.
// Remount collapsed when the current Home post changes or goes offline.
function Results({ card, frame, ja }: { card: HomeCard; frame: HomeCards; ja: boolean }) {
	const [expanded, toggle] = useState(false);
	const { question, advice } = wording(card, ja, frame.enabled);
	return (
		<div className={styles.content}>
			<Button
				data-mm-home="results"
				aria-expanded={expanded}
				hierarchy="secondary"
				density="compact"
				onClick={() => toggle((v) => !v)}
			>
				{expanded ? (ja ? "結果を閉じる" : "Hide results") : ja ? "結果を確認" : "View results"}
			</Button>
			{expanded && (
				<div data-mm-home="verified" className={styles.content}>
					<strong>{question}</strong>
					<Facts card={card} title={frame.title} ja={ja} />
					{advice && <div>{advice}</div>}
					<div className={styles.meta}>
						{ja
							? "変更ファイルはタスクグラフを開き、確認したい工程を選ぶと表示されます。"
							: "Open the Task Graph and select a step to see its changed files."}
					</div>
				</div>
			)}
		</div>
	);
}

function Facts({ card: c, ja, title }: { card: HomeCard; ja: boolean; title: string }) {
	const heading = `${title}\n${c.title}\n`;
	const body = c.requirements?.startsWith(heading) ? c.requirements.slice(heading.length) : c.requirements;
	return (
		<>
			{c.kind === "recovery" && c.status && (
				<div className={styles.target} data-mm-home="pause-reason">
					<strong>{ja ? "一時停止の理由" : "Reason for pause"}</strong>
					<div>
						{c.status.includes("[withheld]")
							? ja
								? "詳細を表示できません。Studio で実行履歴を確認してください。"
								: "Pause details are unavailable. Check the run history in Studio."
							: c.status}
					</div>
				</div>
			)}
			{c.approval && <ReworkNote approval={c.approval} ja={ja} className={styles.target} />}
			{c.approval && (
				<div className={styles.target}>
					<code>
						{c.approval.action} · {c.approval.runId}
						{"\n"}
						{c.approval.target}
						{c.approval.headSha && `\n${c.approval.headSha}`}
					</code>
				</div>
			)}
			{body && <div>{requirements(body, ja)}</div>}
			{c.criteria?.length ? (
				<ul>
					{c.criteria.map((s, i) => (
						<li key={String(i) + s}>{criterion(s, ja)}</li>
					))}
				</ul>
			) : null}
			{c.report && <div>{c.report}</div>}
			{c.results?.map((r) => (
				<div key={r.taskId}>
					<strong>{r.taskId}</strong> · {r.summary}
					{r.summary.length === 240 ? "…" : ""}
					<br />
					<code>{r.headSha}</code>
				</div>
			))}
		</>
	);
}
function Question({
	retry,
	proposal,
	card: c,
	call,
	frame,
	instance,
	binding,
	busy,
	ja,
	ask,
}: {
	retry: ReactNode;
	proposal: ReactNode;
	card: HomeCard;
	call: WorkspaceCall;
	frame: HomeCards;
	instance: string;
	binding: string;
	busy: boolean;
	ja: boolean;
	ask: (v: Review) => void;
}) {
	const part = homePart("answer", instance, frame.project, frame.workflowId, binding, c.key);
	const { text, write, failed } = useWords(part);
	const [attempt, setAttempt] = usePageSlot(replies, part);
	const rejected = !text && (attempt?.phase === "rejected" || attempt?.phase === "withheld");
	const withheld = rejected && attempt.phase === "withheld";
	const answer = rejected ? attempt.text : text;
	const sending = attempt?.phase === "sending";
	const clarify = c.options.some((o) => o.id === "clarify");
	const commit = c.approval?.action === "git.commit";
	const labels: Record<string, string> = {
		approved: commit ? "今回の編集とコミットを許可" : "このコミットの統合を許可",
		rejected: "今回は拒否",
		clarify: "回答を確認",
		resume: "作業を再開",
		accept_pass: "合格を採用",
		rework: "手直しを依頼",
		close_failed: "再試行せず調査を終了",
	};
	const { question, advice } = wording(c, ja, frame.enabled);
	return (
		<div className={styles.content} data-mm-kind={c.kind}>
			{c.title && <strong>{c.title}</strong>}
			{proposal || <div>{question}</div>}
			{!proposal && <Facts card={c} ja={ja} title={frame.title} />}
			{!proposal && advice && <div className={styles.meta}>{advice}</div>}
			{c.blockedCount ? (
				<div>
					{ja ? "回答待ちの後続工程" : "Steps waiting for this reply"} · {c.blockedCount}
				</div>
			) : null}
			{clarify && (
				<TextArea
					rows={2}
					disabled={busy || sending}
					maxLength={700}
					data-mm-home="answer"
					aria-label={ja ? "回答" : "Answer"}
					value={answer}
					onValueChange={(value) => {
						if (sending) return;
						if (rejected) setAttempt(undefined);
						write(value);
					}}
				/>
			)}
			{clarify && withheld && (
				<output role="alert">
					{attempt.reason === "length"
						? ja
							? "未送信です。回答は1～700文字で入力してください。"
							: "Answer not sent. Enter 1 to 700 characters."
						: attempt.reason === "format"
							? ja
								? "未送信です。伏せ字の代わりに有効なテキストで回答してください。"
								: "Answer not sent. Enter valid text, not a redaction placeholder."
							: ja
								? "未送信です。認証情報や長い識別子に見える文字列を除いてから、回答を確認してください。"
								: "Answer not sent. Remove possible credentials or long identifiers, then review your reply."}
				</output>
			)}
			{clarify && (failed || rejected) && <output>{draftWarning(ja)}</output>}
			{sending && <output>{ja ? "回答を送信中…" : "Sending answer…"}</output>}
			{isRetry(c) ? (
				retry
			) : (
				<div className={styles.actions}>
					{c.options.map((o) => {
						const label = ja
							? (labels[o.id] ?? o.label)
							: o.label === "Allow attempt"
								? "Allow edit and commit"
								: o.label === "Answer this step"
									? "Review reply"
									: o.label;
						return (
							<Button
								type="button"
								key={o.id}
								hierarchy={o.id === "rejected" || o.id === "close_failed" ? "secondary" : "primary"}
								density="compact"
								data-mm-reply={o.id}
								disabled={busy || sending || (o.id === "clarify" && (withheld || !answer.trim()))}
								onClick={() => ask({ card: c, choice: o.id, label, ...(o.id === "clarify" && { answer }) })}
							>
								{label}
							</Button>
						);
					})}
				</div>
			)}
			{c.planner && (
				<Discussion
					card={c}
					frame={frame}
					instance={instance}
					binding={binding}
					call={call}
					ja={ja}
					disabled={busy}
				/>
			)}
			{!proposal && !c.options.length && c.kind !== "complete" && c.kind !== "exhausted" && (
				<small>
					{ja ? "詳細な確認は Studio の Home で行ってください。" : "Open Studio Home for a full review."}
				</small>
			)}
		</div>
	);
}
