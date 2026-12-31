// Retry actions come from live Home data, not the assistant's numbered text.
import { Button } from "@earendil-works/elanor-react";
import { createPortal, plugin, slotOf, useHost, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import styles from "./chat-cards.module.css";
import type { HomeCard, HomeCards, HomeReceipt } from "./home-api.ts";
import { wording } from "./home-copy.ts";
import { mmPlugin } from "./plugin.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

type State = HomeReceipt["status"] | "checking" | "sending";
const attempts = plugin(mmPlugin.name).pageSlot<State | undefined>("retry-attempt", { initial: undefined });

// Roam's public "below" part is the row immediately after Elanor's composer.
// Portal only into that panel's own Header (before its InputGroup). This keeps
// the choices in normal flow and never searches another pane or moves the field.
export function RetryHeader({ children, openGoals, ja }: { children: ReactNode; openGoals: () => void; ja: boolean }) {
	const marker = useRef<HTMLSpanElement>(null);
	const [header, setHeader] = useState<Element | null>();
	useLayoutEffect(() => {
		const panel = marker.current?.closest("div")?.previousElementSibling;
		// Other composer layouts must not receive a decision in an arbitrary container.
		const top = panel?.firstElementChild;
		setHeader(
			panel &&
				window.getComputedStyle(panel).containerName === "composer" &&
				top?.tagName === "DIV" &&
				top.nextElementSibling?.querySelector("[contenteditable]")
				? top
				: null,
		);
	}, []);
	return (
		<>
			<span ref={marker} hidden />
			{header && createPortal(children, header)}
			{header === null && (
				<Button type="button" density="compact" aria-haspopup="dialog" onClick={openGoals}>
					{ja
						? "この入力欄では表示できません。案件で再試行の選択肢を確認"
						: "No composer header. Review retry options in Goals"}
				</Button>
			)}
		</>
	);
}

const names: Record<string, [string, string]> = {
	continue: ["実装と QC のセッションを引き継ぐ", "実装と QC のセッションを引き継いで1回の再試行を許可"],
	"reset-qc": ["実装は引き継ぎ、QC だけ新しくする", "実装は引き継ぎ、QC だけ新しくして1回の再試行を許可"],
	"reset-all": ["実装と QC のセッションを新しくする", "実装と QC のセッションを新しくして1回の再試行を許可"],
	rethink: ["一時停止のまま方針を再検討する", "一時停止のまま方針を再検討する"],
};

export function RetryButtons({
	frame,
	card,
	instance,
	call,
	ja: uiJapanese,
	place,
	children,
}: {
	frame: HomeCards;
	card: HomeCard;
	instance: string;
	call: WorkspaceCall;
	ja: boolean;
	place: "composer" | "notification" | "card";
	children: (ja: boolean) => ReactNode;
}) {
	const host = useHost();
	const composer = place === "composer";
	const [english, setEnglish] = useState(false);
	const ja = uiJapanese || (composer && !english);
	const { project, workflowId, revision, generation } = frame;
	const part = JSON.stringify([instance, project, workflowId, revision, generation, card.id]);
	const [status] = usePageSlot(attempts, part);
	const notice = useId();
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
		title: ja ? names[id][1] : label,
		text: ja && composer ? names[id][0] : ja ? names[id][1] : label,
	}));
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
	return (
		<div data-mm-retry={place} className={styles.retry} lang={ja ? "ja" : "en"}>
			{place !== "card" && (
				<div className={styles.retryHeading}>
					<strong>{ja ? "再試行をどうしますか？" : "Retry decision"}</strong>
					<span className={styles.meta}>
						<bdi>{project}</bdi> / <bdi>{card.taskId}</bdi>
					</span>
					{composer && !uiJapanese && !status && (
						<Button type="button" hierarchy="tertiary" density="compact" onClick={() => setEnglish(!english)}>
							{english ? "日本語" : "English"}
						</Button>
					)}
				</div>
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
				<>
					{place !== "card" && (
						<details className={styles.retryTerms}>
							<summary>
								<span>{ja ? "条件と残り回数" : "Terms and remaining budget"}</span>
								{composer && card.title && <> · {card.title}</>}
							</summary>
							<div className={styles.content}>
								<strong>
									{project} / {card.taskId} · {card.title}
								</strong>
								<div>
									{frame.title} · {workflowId} · {ja ? "リビジョン" : "Revision"} {revision}
								</div>
								{composer && (
									<>
										<div>{question}</div>
										<div className={styles.target}>{advice}</div>
									</>
								)}
								{children(ja)}
							</div>
						</details>
					)}
					<span className={styles.meta} id={notice}>
						{ja
							? "選択で確定します。実行開始は別操作です。"
							: "One click records your choice. Start is separate."}
					</span>
					<fieldset className={styles.retryActions} aria-label={card.title}>
						{labels.map((o) => (
							<Button
								key={o.id}
								type="button"
								data-mm-reply={o.id}
								density="compact"
								hierarchy={composer ? "tertiary" : "secondary"}
								semantic={o.id === "reset-all" ? "negative" : "neutral"}
								aria-describedby={notice}
								aria-label={`${o.number}. ${o.text}`}
								title={o.title}
								onClick={() => void submit(o.id)}
							>
								<span className={styles.choiceNumber}>{o.number}</span>
								<span>{o.text}</span>
							</Button>
						))}
					</fieldset>
				</>
			)}
		</div>
	);
}
