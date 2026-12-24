import { Button } from "@earendil-works/elanor-react";
import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { CallSplitIcon, requestForm, useMe } from "@earendil-works/pi-roam/v1/web";
import { type ComponentType, useEffect, useState } from "react";
import { useDashboard } from "./hook.ts";
import { type NoticeInput, Reminder } from "./inbox.ts";
import { useUiMessages } from "./messages.ts";

function Description({ input }: { input: NoticeInput }) {
	const { t } = useUiMessages();
	if (input.kind === "permission") return t("approvals");
	return t("status", input.kind === "clarification" ? "waiting" : "needs_human");
}

function ReadStatus({ input }: { input: NoticeInput }) {
	const { call, links } = useDashboard();
	const ja = useUiMessages().t("locale") === "ja";
	const [state, set] = useState<"unknown" | "unread" | "seen" | "saving" | "failed">("unknown");
	const { binding, decision } = input;
	const available = links?.some((l) => l.binding === binding);
	useEffect(() => {
		if (!call || !available) return;
		let live = true;
		const refresh = async () => {
			try {
				const r = await call("home.notice", { binding, decision });
				if (live) set((prev) => (r.seen ? "seen" : prev === "unknown" ? "unread" : prev));
			} catch {
				/* An unavailable read cannot change a receipt. */
			}
		};
		void refresh();
		const timer = setInterval(() => void refresh(), 5000);
		return () => {
			live = false;
			clearInterval(timer);
		};
	}, [call, available, binding, decision]);
	if (!call || !available || state === "unknown") return null;
	if (state === "seen") return <small>{ja ? "確認済み · 要対応" : "Read · Still needs action"}</small>;
	return (
		<div>
			<Button
				type="button"
				hierarchy="tertiary"
				disabled={state === "saving"}
				onClick={async () => {
					set("saving");
					try {
						const r = await call("home.seen", { binding, decision });
						set(r.seen ? "seen" : "failed");
					} catch {
						set("failed");
					}
				}}
			>
				{ja ? "既読にする" : "Mark as read"}
			</Button>
			<small>
				{state === "failed"
					? ja
						? "保存できませんでした"
						: "Could not save"
					: ja
						? "承認や回答は行いません"
						: "Does not approve or reply"}
			</small>
		</div>
	);
}

// The host's generic Decline action dismisses just the reminder. Only
// ChatCard can submit a decision, using Studio's fresh owner-only state.
export function inboxForm(self: FacetSelf, Card: ComponentType<{ binding: string; decision: string }>) {
	requestForm(
		self,
		Reminder,
		function ReminderForm({ input, status, canAnswer, pending, refreshing }) {
			const me = useMe();
			if (me?.kind !== "person" || !me.owner || status !== "open" || !canAnswer || pending || refreshing)
				return null;
			return (
				<div data-mm-inbox="">
					<ReadStatus key={input.binding + input.decision} input={input} />
					<Card key={`${input.binding}:${input.decision}`} binding={input.binding} decision={input.decision} />
				</div>
			);
		},
		{ icon: CallSplitIcon, description: Description },
	);
}
