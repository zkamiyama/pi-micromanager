// Retry actions come from live Home data, not the assistant's numbered text.
import { Button } from "@earendil-works/elanor-react";
import { ConfirmSheet, plugin, slotOf, useHost, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import styles from "./chat-cards.module.css";
import type { HomeCard, HomeCards, HomeReceipt } from "./home-api.ts";
import { wording } from "./home-copy.ts";
import { mmPlugin } from "./plugin.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

type State = HomeReceipt["status"] | "checking" | "sending";
const attempts = plugin(mmPlugin.name).pageSlot<State | undefined>("retry-attempt", { initial: undefined });

const names: Record<string, [string, string, string]> = {
	continue: ["同じセッション", "Keep both", "同じセッションで1回の再試行を許可"],
	"reset-qc": ["QC のみ新規", "Fresh QC", "QC のみ新規セッションで1回の再試行を許可"],
	"reset-all": ["両方新規", "Both fresh", "実装と QC を新規セッションで1回の再試行を許可"],
	rethink: ["方針を再検討", "Reconsider", "一時停止したまま方針を再検討"],
};

export function RetryButtons({
	frame,
	card,
	instance,
	call,
	ja,
	place,
	children,
}: {
	frame: HomeCards;
	card: HomeCard;
	instance: string;
	call: WorkspaceCall;
	ja: boolean;
	place: "composer" | "notification" | "card";
	children: ReactNode;
}) {
	const host = useHost();
	const { project, workflowId, revision, generation } = frame;
	const part = JSON.stringify([instance, project, workflowId, revision, generation, card.id]);
	const [status] = usePageSlot(attempts, part);
	const [choice, choose] = useState<string>();
	const active = useRef(false);
	useLayoutEffect(() => {
		active.current = true;
		return () => {
			active.current = false;
		};
	}, []);
	const labels = card.options.map(({ id, label }, i) => ({
		id,
		number: i + 1,
		title: ja ? names[id][2] : label,
		short: names[id][ja ? 0 : 1],
	}));
	const selected = labels.find((o) => o.id === choice);
	const { question, advice } = wording(card, ja, frame.enabled);
	const messages: Record<State, string> = {
		checking: ja ? "最新の選択肢を確認中…" : "Checking choices…",
		sending: ja ? "送信中…" : "Saving…",
		accepted: ja ? "選択を記録しました。実行は一時停止中です。" : "Decision recorded. Scheduling remains paused.",
		stale: ja
			? "選択肢が変わりました。最新の依頼を確認してください。"
			: "The request changed. Review the current card.",
		withheld: ja ? "選択を記録できません。最新の依頼を確認してください。" : "Not recorded. Check the current card.",
		unconfirmed: ja
			? "結果が未確認です。再送せず、状態を確認してください。"
			: "Unconfirmed. Check status before taking further action.",
	};
	async function submit(id: string) {
		const slot = slotOf(host, attempts, part);
		if (!active.current || slot.read() || !slot.set("checking")) return;
		choose(undefined);
		try {
			const live = await call("home.cards", { project, workflowId });
			if (!active.current || JSON.stringify(live) !== JSON.stringify(frame)) {
				slot.set("stale");
				return;
			}
			if (!slot.set("sending")) return;
			const result = await call("home.reply", {
				project,
				workflowId,
				revision,
				generation,
				id: card.id,
				choice: id,
			});
			slot.set(result.status);
		} catch {
			slot.set("unconfirmed");
		}
	}
	const compact = place === "composer";
	return (
		<div data-mm-retry={place} className={styles.retry} lang={ja ? "ja" : "en"}>
			{place !== "card" && (
				<span className={styles.meta}>
					<strong>{ja ? "再試行の判断" : "Retry decision"}</strong> · <bdi>{project}</bdi> /{" "}
					<bdi>{card.taskId}</bdi>
				</span>
			)}
			{place === "notification" && (
				<>
					<strong>{card.title}</strong>
					<span>{question}</span>
					<span className={styles.meta}>{advice}</span>
				</>
			)}
			{status ? (
				<output>{messages[status]}</output>
			) : (
				<fieldset className={styles.retryActions} aria-label={card.title}>
					{labels.map((o) => (
						<Button
							key={o.id}
							type="button"
							data-mm-reply={o.id}
							density="compact"
							hierarchy="secondary"
							aria-haspopup="dialog"
							aria-label={`${o.number}. ${o.title}`}
							title={o.title}
							onClick={() => choose(o.id)}
						>
							<span className={styles.choiceNumber}>{o.number}</span>
							{compact ? o.short : o.title}
						</Button>
					))}
				</fieldset>
			)}
			{selected && !status && (
				<ConfirmSheet
					title={selected.title}
					act={selected.title}
					danger={selected.id === "reset-all"}
					text={question}
					onClose={() => choose(undefined)}
					onConfirm={() => submit(selected.id)}
				>
					<div className={styles.content}>
						<strong>
							{project} / {card.taskId} · {card.title}
						</strong>
						<div>
							{frame.title} · {workflowId} · {ja ? "リビジョン" : "Revision"} {revision}
						</div>
						<div className={styles.target}>{advice}</div>
						{children}
					</div>
				</ConfirmSheet>
			)}
		</div>
	);
}
