// A page hold follows the opaque receipt across app switches and reloads.
// Drafts live separately. A receipt never restores input or replays a write.
import { announce, Notice } from "@earendil-works/elanor-react";
import { bool, nullable, str } from "@earendil-works/pi-roam/v1";
import { homePath, navigate, plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { type Launch, launchState } from "./draft-state.ts";
import { reviewRetry } from "./drafts.ts";
import styles from "./launch.module.css";
import { describeRejection } from "./launch-rejection.ts";
import { useUiMessages } from "./messages.ts";
import { mmPlugin } from "./plugin.ts";
import type { Origin, ReturnLink } from "./return-link.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

const web = plugin(mmPlugin.name);
export type Transfer = { instance: string; project: string; replyTo: Origin | undefined };
export const transferred = web.pageSlot<(Transfer & { screen: string }) | undefined>("transferred-goal", {
	initial: undefined,
});
export const submitted = web.pageSlot<
	| {
			project: string;
			text: string;
			requestId: string;
			draftKey: string;
			temporary: boolean;
			autoStart: boolean;
			homeUpdates: boolean;
			hadEvidence?: boolean;
			replyTo?: Origin;
	  }
	| undefined
>("submitted", {
	initial: undefined,
});
export const selection = web.pageSlot<string>("selection", { initial: "" });
export const activity = web.pageSlot<string>("launch", {
	initial: "",
	stored: { version: 1, schema: str({ max: 36 }) },
});
export const state = web.pageSlot<Launch | undefined>("progress", { initial: undefined });
export const view = web.pageSlot<"dag" | "goal" | "models" | "memory" | "overview">("section", { initial: "dag" });
export const originKey = (o?: Origin) => (o ? JSON.stringify([o.workspace, o.session, o.conversation]) : "");
export const handoff = web.pageSlot<{ origin: string; text: string } | undefined>("handoff", { initial: undefined });
export const destination = (project: string, id: string) => JSON.stringify([project, id]);
export const scope = web.pageSlot<string | null>("project", {
	initial: null,
	stored: { version: 1, schema: nullable(str({ max: 128 })) },
});
export const attachment = web.pageSlot<
	{ project: string; query: string; count: number; evidenceDigest: string; routing: string } | undefined
>("evidence", { initial: undefined });
// Only the reminder survives a reload. The excerpt, query, digest and
// permission to share it still belong to one open workspace editor.
export const expectsEvidence = web.pageSlot<boolean>("expects-evidence", {
	initial: false,
	stored: { version: 1, schema: bool(), evict: "last" },
});
export const openWorkspace = () => navigate(homePath([], mmPlugin.app("app")));

export const openCard = web.pageSlot<string>("open-home-card", { initial: "" });
export function Tracker({
	id,
	call,
	instance,
	links,
}: {
	id: string;
	call: WorkspaceCall;
	instance: string;
	links?: ReturnLink[] | undefined;
}) {
	const [, show] = usePageSlot(openCard);
	const [seen, hide] = useState(false);
	const [result, update] = usePageSlot(state, instance + id);
	const [source, sent] = usePageSlot(submitted, instance);
	const [, keepRetry] = usePageSlot(reviewRetry, JSON.stringify([instance, id]));
	const { pending, polling, review, keepSource } = launchState(result?.phase);
	useEffect(() => {
		if (!keepSource && source?.requestId === id) sent((value) => (value?.requestId === id ? undefined : value));
	}, [keepSource, id, source, sent]);
	const [, choose] = usePageSlot(selection, instance);
	const [, setView] = usePageSlot(view);
	const [, setProject] = usePageSlot(scope, instance);
	const [, remember] = usePageSlot(activity);
	const { t } = useUiMessages();
	const ja = t("locale") === "ja";
	useEffect(() => {
		if (!polling) return;
		hide(false);
		let gone = false;
		let timer: ReturnType<typeof setTimeout>;
		let misses = 0;
		const poll = async () => {
			try {
				const next = await call("goal.status", { requestId: id });
				if (gone) return;
				if (next.phase === "unknown" && ++misses < 4) {
					timer = setTimeout(poll, 1000);
					return;
				}
				if (next.phase === "planning" || next.phase === "starting") {
					misses = 0;
					update((last) => (last?.phase === next.phase ? last : next));
					timer = setTimeout(poll, 1000);
					return;
				}
				if (next.phase === "review") keepRetry((last) => (last?.ticket === next.ticket ? last : undefined));
				else if (next.phase !== "unknown") keepRetry(undefined);
				update(next);
			} catch {
				if (gone) return;
				if (++misses >= 4) update({ phase: "unknown" });
				else timer = setTimeout(poll, 1500);
			}
		};
		timer = setTimeout(poll, 500);
		return () => {
			gone = true;
			clearTimeout(timer);
		};
	}, [id, call, polling, update, keepRetry]);
	const failure = result?.phase === "failed" && result.reason ? describeRejection(result.reason, ja) : undefined;
	const complete = result?.phase === "complete";
	const rows = complete ? result.results : [];
	const progress = !result
		? ja
			? "前回の依頼の状況を確認中…"
			: "Checking the previous request…"
		: result.phase === "starting" || result.phase === "dispatching"
			? ja
				? "実行を準備中…"
				: "Starting…"
			: ja
				? "タスクグラフを生成中…"
				: "Generating Task Graph…";
	const titles = rows.map((r) => {
		const status = r.started
			? ja
				? "実行を開始しました"
				: "Started"
			: r.existing
				? ja
					? "既存のタスクグラフ"
					: "Existing Task Graph"
				: ja
					? "開始できませんでした"
					: "Did not start";
		return `${status} · ${r.project}${rows.length > 1 ? ` · ${r.workflowId.slice(-6)}` : ""}`;
	});
	// Live notices announce when an active request ends. They do not read
	// an informational title on mount. Report the whole batch once so a
	// warning from another project cannot replace the successful starts.
	const toast = useRef<HTMLDivElement>(null);
	const announcement = pending ? progress.replace(/…$/, "") : titles.join(ja ? "。" : ". ");
	useEffect(() => {
		if (announcement && toast.current) announce(announcement, toast.current);
	}, [announcement]);
	const dismiss = () => {
		keepRetry(undefined);
		sent((value) => (value?.requestId === id ? undefined : value));
		remember((current) => (current === id ? "" : current));
	};
	const dismissLabel = ja ? "閉じる" : "Dismiss";
	if (review && seen) return null;
	if (complete && rows.length)
		return (
			<div ref={toast} className={styles.toast} lang={t("locale")} data-mm-notice="complete">
				{rows.map((r, index) => {
					const link = links?.find(
						(l) => l.receipt === id && l.project === r.project && l.workflowId === r.workflowId,
					);
					return (
						<Notice.Root
							key={JSON.stringify([r.project, r.workflowId])}
							live={false}
							semantic={r.started ? "information" : "warning"}
							onClose={dismiss}
						>
							<Notice.Icon />
							<Notice.Title>{titles[index]}</Notice.Title>
							<Notice.Actions>
								{link && (
									<Notice.Action
										data-mm-open-card={link.workflowId}
										onClick={() => {
											dismiss();
											show(link.binding);
										}}
									>
										{link.attention ? (ja ? "要対応" : "Review request") : ja ? "案件を見る" : "View goal"}
									</Notice.Action>
								)}
								<Notice.Action
									data-mm-open={r.workflowId}
									onClick={() => {
										if (r.started || r.existing) {
											choose(destination(r.project, r.workflowId));
											setProject(r.project);
											setView("dag");
										} else setView("overview");
										dismiss();
										openWorkspace();
									}}
								>
									{r.started || r.existing
										? ja
											? "タスクグラフを開く"
											: "Open Task Graph"
										: ja
											? "全案件"
											: "Overview"}
								</Notice.Action>
							</Notice.Actions>
							<Notice.Close
								aria-label={rows.length > 1 ? (ja ? "通知をすべて閉じる" : "Dismiss all") : dismissLabel}
							/>
						</Notice.Root>
					);
				})}
			</div>
		);
	return (
		<div ref={toast} className={styles.toast} lang={t("locale")} data-mm-notice={result?.phase ?? "checking"}>
			<Notice.Root
				active={pending}
				live
				onClose={review ? () => hide(true) : dismiss}
				semantic={pending || result?.phase === "review" ? "information" : "warning"}
			>
				{pending ? (
					<Notice.Icon>
						<span className={styles.spinner} />
					</Notice.Icon>
				) : (
					<Notice.Icon />
				)}
				<Notice.Title>
					{pending
						? progress
						: result?.phase === "review"
							? ja
								? "タスクグラフを確認してください"
								: "Task Graph ready for review"
							: result?.phase === "answer"
								? ja
									? "タスクグラフを生成できませんでした"
									: "No Task Graph generated"
								: complete
									? ja
										? "新しく開始した作業はありません。"
										: "No new workflows started."
									: result?.phase === "failed"
										? (failure ??
											(ja
												? "処理を完了できませんでした。再送前に進捗と設定を確認してください。"
												: "Request failed. Check progress and settings before retrying."))
										: ja
											? "結果を確認できません。再送せず、進捗を確認してください。"
											: "Outcome unknown. Check progress before sending again."}
				</Notice.Title>
				{!pending && !complete && (
					<Notice.Actions>
						{review ? (
							<Notice.Action
								onClick={() => {
									hide(true);
									if (source?.requestId === id) setProject(source.project);
									setView("goal");
									openWorkspace();
								}}
							>
								{ja ? "開く" : "Open"}
							</Notice.Action>
						) : (
							<Notice.Action onClick={() => update(undefined)}>
								{ja ? "もう一度確認" : "Check again"}
							</Notice.Action>
						)}
					</Notice.Actions>
				)}
				{!pending && <Notice.Close aria-label={dismissLabel} />}
			</Notice.Root>
		</div>
	);
}
