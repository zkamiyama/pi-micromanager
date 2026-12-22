import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { CallSplitIcon, requestForm, useMe, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ComponentType } from "react";
import { type NoticeInput, Reminder } from "./inbox.ts";
import { messages } from "./messages.ts";

function Description({ input }: { input: NoticeInput }) {
	const { t } = useMessages(messages);
	if (input.kind === "permission") return t("approvals");
	return t("status", input.kind === "clarification" ? "waiting" : "needs_human");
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
					<Card key={`${input.binding}:${input.decision}`} binding={input.binding} decision={input.decision} />
				</div>
			);
		},
		{ icon: CallSplitIcon, description: Description },
	);
}
