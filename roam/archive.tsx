import { Button } from "@earendil-works/elanor-react";
import { ConfirmSheet } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import type { ArchivePage, Disposition, LaunchFailure } from "./archive-api.ts";
import styles from "./chat-cards.module.css";
import type { HomeCards } from "./home-api.ts";
import { describeRejection } from "./launch-rejection.ts";
import type { Origin, ReturnLink } from "./return-link.ts";
import type { Flow } from "./wire.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

export function archiveLabel(outcome: Disposition, ja: boolean) {
	return outcome === "completed" ? (ja ? "完了" : "Completed") : ja ? "廃止・未達" : "Retired · not verified";
}

export function ArchiveAction({
	call,
	ja,
	link,
	flow,
	frame,
}: {
	call: WorkspaceCall;
	ja: boolean;
	link: ReturnLink;
	flow: Flow;
	frame: HomeCards;
}) {
	const [review, ask] = useState(false);
	const [state, set] = useState<"ready" | "saving" | "unconfirmed" | "saved">("ready");
	const sent = useRef(false);
	const [post] = frame.cards;
	if (
		!post ||
		flow.archive ||
		flow.scheduling !== "paused" ||
		flow.canResume ||
		flow.canPause ||
		flow.approvals.length ||
		link.attention ||
		link.rebuild ||
		frame.cards.length !== 1 ||
		frame.truncated ||
		frame.enabled ||
		frame.running ||
		frame.complete !== link.complete ||
		post.options.length
	)
		return null;
	const complete = post.kind === "complete" && frame.complete && flow.complete;
	const exhausted =
		post.kind === "exhausted" &&
		!frame.complete &&
		!flow.complete &&
		flow.steps.some((s) => s.id === post.taskId && s.status === "exhausted");
	if (!complete && !exhausted) return null;
	const disposition = complete ? "completed" : "retired";
	const label = complete
		? ja
			? "完了として保管"
			: "Archive as completed"
		: ja
			? "廃止して保管"
			: "Retire and archive";
	const { project, workflowId, revision, generation } = frame;
	const save = async () => {
		if (sent.current) return;
		sent.current = true;
		ask(false);
		set("saving");
		try {
			const receipt = await call("archive.save", {
				binding: link.binding,
				project,
				workflowId,
				revision,
				generation,
				disposition,
				id: post.id,
			});
			set(
				receipt.workflowId === workflowId && receipt.disposition === disposition && receipt.archivedAt > 0
					? "saved"
					: "unconfirmed",
			);
		} catch {
			set("unconfirmed");
		}
	};
	if (state === "saving") return <output>{ja ? "保管中…" : "Archiving…"}</output>;
	if (state === "saved") return <output>{ja ? "保管しました" : "Archived"}</output>;
	if (state === "unconfirmed")
		return (
			<output>
				{ja
					? "保管を確認できません。再操作の前にアーカイブを確認してください。"
					: "Unconfirmed. Check Archive before trying again."}
			</output>
		);
	return (
		<div className={styles.actions}>
			<Button hierarchy="secondary" density="compact" data-mm-home="archive-review" onClick={() => ask(true)}>
				{label}
			</Button>
			{review && (
				<ConfirmSheet
					title={label}
					act={label}
					danger={!complete}
					onClose={() => ask(false)}
					onConfirm={save}
					text={
						ja
							? "案件一覧から移動し、再開と編集を禁止します。成果、コミット、QC 履歴は残ります。"
							: "Remove this graph from Goals and prevent further edits or restarts. Results, commits and QC history are kept."
					}
				>
					<div className={styles.content}>
						<strong>
							{project} / {flow.title}
						</strong>
						<code>
							{workflowId} · r{revision} · g{generation}
						</code>
						<div>
							QC {frame.passed}/{frame.total} · {archiveLabel(disposition, ja)}
						</div>
						{exhausted && (
							<div>
								{post.title} · {post.status}
							</div>
						)}
						<div>
							{complete
								? ja
									? "このグラフの合格記録です。元の依頼全体の達成判定は変更しません。"
									: "This records the graph result, not a verdict on the wider goal."
								: ja
									? "試行上限に達しています。廃止しても合格にはなりません。"
									: "The attempt limit was reached. Retirement is not a pass."}
						</div>
					</div>
				</ConfirmSheet>
			)}
		</div>
	);
}

function LaunchFailures({ call, origin, ja }: { call: WorkspaceCall; origin: Origin; ja: boolean }) {
	const [rows, show] = useState<LaunchFailure[] | null>();
	const [loading, wait] = useState(false);
	const read = async () => {
		wait(true);
		try {
			show(await call("archive.failures", { origin }));
		} catch {
			show(null);
		} finally {
			wait(false);
		}
	};
	if (!origin.session || origin.workspace !== origin.session || !origin.conversation) return null;
	return (
		<section className={styles.card}>
			<Button type="button" data-mm-home="launch-failures" disabled={loading} hierarchy="secondary" onClick={read}>
				{ja ? "最近の発注失敗" : "Recent launch failures"}
			</Button>
			{loading ? (
				<output>{ja ? "確認中…" : "Checking…"}</output>
			) : rows === null ? (
				<output>{ja ? "発注履歴を確認できませんでした。" : "Could not verify launch history."}</output>
			) : (
				rows && (
					<>
						<span className={styles.meta}>
							{ja
								? "直近の発注記録から、この会話のDAG起動前の失敗を最大4件表示します。"
								: "Up to four pre-launch failures in this conversation from recent requests."}
						</span>
						{rows.length === 0 && (
							<output>{ja ? "該当する記録はありません。" : "No matching recent records."}</output>
						)}
						{rows.map((row) => (
							<article key={row.requestId} className={styles.content}>
								<strong>
									{row.stage}
									{row.reason && ` · ${row.reason.code}`}
								</strong>
								<div>
									{(row.reason && describeRejection(row.reason, ja)) ??
										(ja ? "詳細な拒否理由は記録されていません。" : "No rejection detail recorded.")}
								</div>
								<div className={styles.meta}>
									{row.updatedAt && new Date(row.updatedAt).toLocaleString(ja ? "ja" : "en")}{" "}
									<code>{row.requestId}</code>
								</div>
							</article>
						))}
					</>
				)
			)}
		</section>
	);
}

type Cursor = ArchivePage["next"];
export function ArchiveHistory({ call, origin, ja }: { call: WorkspaceCall; origin: Origin; ja: boolean }) {
	const [pages, select] = useState<Cursor[]>([null]);
	const [page, show] = useState<ArchivePage | null>();
	const { workspace, session, conversation } = origin;
	useEffect(() => {
		let closed = false;
		show(undefined);
		void call("archive.page", {
			origin: { workspace, session, conversation },
			cursor: pages[pages.length - 1] ?? null,
		}).then(
			(data) => {
				if (!closed) show(data);
			},
			() => {
				if (!closed) show(null);
			},
		);
		return () => {
			closed = true;
		};
	}, [call, pages, workspace, session, conversation]);
	if (page === undefined) return <output>{ja ? "履歴を確認中…" : "Loading history…"}</output>;
	return (
		<div data-mm-home="archive-history">
			<LaunchFailures call={call} origin={origin} ja={ja} />
			{page === null ? (
				<output>{ja ? "履歴を確認できませんでした。" : "Could not verify history."}</output>
			) : page.entries.length === 0 ? (
				<output>
					{page.next || pages.length > 1
						? ja
							? "このページに履歴はありません。"
							: "No entries on this page."
						: ja
							? "この会話に保管済みの案件はありません。"
							: "No archived goals in this conversation."}
				</output>
			) : (
				page.entries.map((row) => (
					<section key={`${row.project}/${row.workflowId}`} className={styles.card}>
						<div className={styles.row}>
							<strong>
								{archiveLabel(row.disposition, ja)} · {row.project}
							</strong>
							<span className={styles.meta}>
								{new Date(row.archivedAt).toLocaleDateString(ja ? "ja" : "en")}
							</span>
						</div>
						<strong>{row.title}</strong>
						<div className={styles.meta}>
							<code>{row.workflowId}</code> · r{row.revision} · g{row.generation}
						</div>
						{row.stopped && (
							<div className={styles.target}>
								{row.stopped} · {row.reason}
							</div>
						)}
						<details>
							<summary>
								QC {row.steps.filter((s) => s.verdict === "pass").length}/{row.steps.length} ·{" "}
								{ja ? "工程と判定履歴" : "Steps and verdicts"}
							</summary>
							{row.steps.map((s) => (
								<div key={s.id} className={styles.content}>
									<strong>
										{s.id} · {s.title}
									</strong>
									<div>
										{s.status} · {ja ? "試行" : "Attempts"} {s.attempts} · QC {s.qcRounds} {s.verdict}
									</div>
									{s.summary && <div>{s.summary}</div>}
									{s.runId && (
										<code>
											{s.runId} · {s.headSha}
										</code>
									)}
								</div>
							))}
						</details>
					</section>
				))
			)}
			<div className={styles.actions}>
				{pages.length > 1 && <Button onClick={() => select(pages.slice(0, -1))}>{ja ? "前へ" : "Previous"}</Button>}
				{page?.next && <Button onClick={() => select([...pages, page.next])}>{ja ? "次へ" : "Next"}</Button>}
				<Button hierarchy="tertiary" onClick={() => select([null])}>
					{ja ? "再読み込み" : "Reload"}
				</Button>
			</div>
		</div>
	);
}
