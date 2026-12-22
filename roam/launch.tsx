// A page hold follows one request across app switches. Store just an opaque
// receipt ID on the device. Text, attachments and plans stay out of URLs.
import { Button, Notice, Stack } from "@earendil-works/elanor-react";
import { str } from "@earendil-works/pi-roam/v1";
import { homePath, navigate, plugin, useMe, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { AnswerFootProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import styles from "./app.module.css";
import { useDashboard } from "./hook.ts";
import { messages } from "./messages.ts";
import { mmPlugin } from "./plugin.ts";
import type { Progress, WorkspaceCall } from "./workspace-api.ts";

const web = plugin(mmPlugin.name);
export const draft = web.pageSlot<string>("goal-draft", { initial: "" });
export const submitted = web.pageSlot<{ project: string; text: string; requestId: string } | undefined>("submitted", {
	initial: undefined,
});
export const selection = web.pageSlot<string>("selection", { initial: "" });
export const activity = web.pageSlot<string>("launch", {
	initial: "",
	stored: { version: 1, schema: str({ max: 36 }) },
});
export const state = web.pageSlot<Progress | undefined>("progress", { initial: undefined });
export const view = web.pageSlot<"dag" | "goal" | "models" | "memory" | "overview">("section", { initial: "dag" });
export const handoff = web.pageSlot<string>("handoff", { initial: "" });
export const destination = (project: string, id: string) => JSON.stringify([project, id]);
const open = () => navigate(homePath([], mmPlugin.app("app")));

export function NewGoal({ answer = "" }: { answer?: string }) {
	const me = useMe();
	const { t } = useMessages(messages);
	const ja = t("locale") === "ja";
	const [, setView] = usePageSlot(view);
	const [, share] = usePageSlot(handoff);
	if (me?.kind !== "person" || !me.owner) return null;
	return (
		<Button
			hierarchy="secondary"
			data-mm-chat={answer ? "answer" : "goal"}
			onClick={() => {
				if (answer) share(answer);
				setView("goal");
				open();
			}}
		>
			{answer ? (ja ? "この回答を目標にする" : "Use answer as goal") : ja ? "新しい目標" : "New goal"}
		</Button>
	);
}
export function Foot(props: AnswerFootProps) {
	return (
		<Stack direction="row" gap="small" align="center" wrap="wrap">
			<props.BuiltIn {...props} />
			<NewGoal answer={props.answer.markdown} />
		</Stack>
	);
}
export function LaunchHold() {
	const [id] = usePageSlot(activity);
	return id ? <Watch key={id} id={id} /> : null;
}
function Watch({ id }: { id: string }) {
	const { snapshot, call } = useDashboard();
	return snapshot && call ? (
		<Tracker key={snapshot.instance} id={id} call={call} instance={snapshot.instance} />
	) : null;
}
export function Tracker({ id, call, instance }: { id: string; call: WorkspaceCall; instance: string }) {
	const [seen, hide] = useState(false);
	const [result, update] = usePageSlot(state, instance + id);
	const [source, sent] = usePageSlot(submitted, instance);
	const [, write] = usePageSlot(draft, JSON.stringify([instance, source?.project]));

	useEffect(() => {
		if (!source || source.requestId !== id || !result) return;
		if (result.phase === "answer" || (result.phase === "complete" && result.results.some((row) => row.started))) {
			write((current) => (current === source.text ? "" : current));
			sent(undefined);
		}
	}, [result, id, source, write, sent]);
	const [, choose] = usePageSlot(selection, instance);
	const [, setView] = usePageSlot(view);
	const [, remember] = usePageSlot(activity);
	const { t } = useMessages(messages);
	const ja = t("locale") === "ja";
	const pending = !result || result.phase === "planning" || result.phase === "starting";
	useEffect(() => {
		if (!pending) return;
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
					timer = setTimeout(poll, 1000);
					return;
				}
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
	}, [id, call, pending, update]);
	const complete = result?.phase === "complete";
	const rows = complete ? result.results : [];
	const started = rows.filter((row) => row.started);
	const review = result?.phase === "review" || result?.phase === "answer";
	const dismiss = () => remember((current) => (current === id ? "" : current));
	if (review && seen) return null;
	if (review)
		return (
			<div className={styles.toast} data-mm-notice={result.phase}>
				<Notice.Root>
					<Notice.Icon />
					<Notice.Title>
						{result.phase === "review"
							? ja
								? "DAG を確認できます"
								: "DAG ready for review"
							: ja
								? "Home から回答が届きました"
								: "Home replied"}
					</Notice.Title>
					<Notice.Actions>
						<Notice.Action
							onClick={() => {
								hide(true);
								setView("goal");
								open();
							}}
						>
							{ja ? "開く" : "Open"}
						</Notice.Action>
						<Notice.Action onClick={() => hide(true)}>{ja ? "閉じる" : "Dismiss"}</Notice.Action>
					</Notice.Actions>
				</Notice.Root>
			</div>
		);
	return (
		<div className={styles.toast} data-mm-notice={result?.phase ?? "planning"}>
			<Notice.Root
				active={pending}
				semantic={pending || (started.length === rows.length && complete) ? "information" : "warning"}
			>
				<Notice.Icon />
				<Notice.Title>
					{pending ? (
						<>
							<span className={styles.spinner} />
							{result?.phase === "starting"
								? ja
									? "実行を開始中…"
									: "Starting…"
								: ja
									? "DAG を生成中…"
									: "Generating DAG…"}
						</>
					) : complete && !started.length ? (
						ja ? (
							"新しく開始した作業はありません。"
						) : (
							"No new workflows started."
						)
					) : complete ? (
						ja ? (
							`実行を開始しました（${started.length} / ${rows.length} 件）`
						) : (
							`Started ${started.length} of ${rows.length} workflows`
						)
					) : result?.phase === "failed" ? (
						ja ? (
							"処理を完了できませんでした。再送前に進捗と設定を確認してください。"
						) : (
							"Request failed. Check progress and settings before retrying."
						)
					) : ja ? (
						"結果を確認できません。再送せず、進捗を確認してください。"
					) : (
						"Outcome unknown. Check progress before sending again."
					)}
				</Notice.Title>
				{!pending && (
					<Notice.Actions>
						{!complete && (
							<Notice.Action onClick={() => update(undefined)}>{ja ? "再照会" : "Check again"}</Notice.Action>
						)}
						<Notice.Action onClick={dismiss}>{ja ? "閉じる" : "Dismiss"}</Notice.Action>
					</Notice.Actions>
				)}
			</Notice.Root>
			{complete && (
				<Stack gap="small" align="stretch">
					{rows.map((r) => (
						<Button
							key={r.workflowId}
							data-mm-open={r.workflowId}
							hierarchy={r.started ? "primary" : "secondary"}
							onClick={() => {
								if (r.started || r.existing) {
									choose(destination(r.project, r.workflowId));
									setView("dag");
								} else setView("overview");
								dismiss();
								open();
							}}
						>
							{r.started
								? ja
									? "DAG を開く"
									: "Open DAG"
								: r.existing
									? ja
										? "既存の DAG"
										: "Existing DAG"
									: ja
										? "開始できませんでした"
										: "Did not start"}{" "}
							· {r.project} {rows.length > 1 ? r.workflowId.slice(-2) : ""}
						</Button>
					))}
				</Stack>
			)}
		</div>
	);
}
