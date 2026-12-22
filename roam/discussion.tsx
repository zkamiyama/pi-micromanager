// Home can explain this particular question. Never send the Coding transcript,
// turn model text into a choice, or retry the billable request on remount.
import { Button, TextArea } from "@earendil-works/elanor-react";
import { plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import styles from "./chat-cards.module.css";
import type { HomeAdvice, HomeAdviceRequest, HomeCard, HomeCards } from "./home-api.ts";
import { mmPlugin } from "./plugin.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

type Exchange = { text: string; message: string };
type Thread = {
	open: boolean;
	draft: string;
	history: Exchange[];
	pending?: { [K in keyof HomeAdviceRequest]: HomeAdviceRequest[K] };
	failed?: boolean;
};
const initial: Thread = { open: false, draft: "", history: [] };
const discussion = plugin(mmPlugin.name).pageSlot<Thread>("home-discussion", { initial });

function settle(thread: Thread, requestId: string, result: HomeAdvice): Thread {
	if (thread.pending?.requestId !== requestId || result.status === "pending") return thread;
	const { draft, history, open } = thread;
	if (result.status !== "answered") return { open, draft, history, failed: true };
	return { open, draft: "", history: [...history, { text: draft, message: result.message }].slice(-2) };
}

export function Discussion({
	instance,
	binding,
	card,
	frame,
	call,
	ja,
	disabled,
}: {
	instance: string;
	binding: string;
	card: HomeCard;
	frame: HomeCards;
	call: WorkspaceCall;
	ja: boolean;
	disabled: boolean;
}) {
	const [thread, edit] = usePageSlot(discussion, JSON.stringify([instance, binding, card.id, card.planner]));
	const { draft, open, pending, history, failed } = thread;
	const sending = useRef(false);
	useEffect(() => {
		if (!pending) return;
		let gone = false;
		let timer: ReturnType<typeof setTimeout>;
		const read = async () => {
			const result = await call("home.advice", pending).catch(() => ({ status: "unavailable" as const }));
			if (gone) return;
			if (result.status === "pending") timer = setTimeout(read, 1200);
			else edit((t) => settle(t, pending.requestId, result));
		};
		timer = setTimeout(read, 1200);
		return () => {
			gone = true;
			clearTimeout(timer);
		};
	}, [pending, call, edit]);
	const send = async () => {
		if (pending || disabled || !draft.trim() || sending.current) return;
		sending.current = true;
		const { project, workflowId, revision, generation } = frame;
		const request = { project, workflowId, revision, generation, id: card.id, requestId: crypto.randomUUID() };
		edit({ history, draft, open, pending: request });
		try {
			const result = await call("home.ask", {
				...request,
				text: draft.trim(),
				discussion: history.flatMap((e) => [`Owner: ${e.text}`.slice(0, 1000), `Home: ${e.message}`]),
			});
			edit((t) => settle(t, request.requestId, result));
		} catch {
			// The acknowledgement can be lost. The read-only poll will resolve it.
		} finally {
			sending.current = false;
		}
	};
	const label = ja ? "Home に相談" : "Ask Home";
	return (
		<div className={styles.discussion}>
			<Button
				hierarchy="tertiary"
				type="button"
				density="compact"
				data-mm-home="discuss"
				aria-expanded={open}
				onClick={() => edit((t) => ({ ...t, open: !t.open }))}
			>
				{open ? (ja ? "相談を閉じる" : "Hide discussion") : label}
			</Button>
			{open && (
				<>
					{history.map((e) => (
						<div className={styles.exchange} key={JSON.stringify(e)}>
							<div className={styles.meta}>
								{ja ? "自分" : "You"} · {e.text}
							</div>
							<div data-mm-home="advice">
								<strong>Home</strong> · {e.message}
							</div>
						</div>
					))}
					<TextArea
						rows={2}
						data-mm-home="prompt"
						aria-label={label}
						maxLength={1000}
						value={draft}
						disabled={!!pending || disabled}
						onValueChange={(draft) => edit((t) => ({ ...t, draft }))}
						placeholder={ja ? "この作業のリスクは？" : "What are the risks of this action?"}
					/>
					<div className={styles.meta}>
						{ja
							? `質問、直近のやり取り、案件の情報を ${card.planner} に送ります。料金が発生する場合があります。相談しても作業は承認されません。`
							: `${card.planner} will receive your question, recent discussion and goal details. Charges may apply. Asking a question won’t approve work.`}
					</div>
					<Button
						type="button"
						data-mm-home="ask"
						density="compact"
						disabled={disabled || !!pending || !draft.trim()}
						onClick={send}
					>
						{pending ? (ja ? "回答中…" : "Waiting for Home…") : ja ? "質問を送る" : "Send question"}
					</Button>
					{failed && (
						<output>
							{ja
								? "回答を確認できませんでした。案件の状態と質問内容を確認してください。"
								: "No answer received. Check the request before asking again."}
						</output>
					)}
				</>
			)}
		</div>
	);
}
