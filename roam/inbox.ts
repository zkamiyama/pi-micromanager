// Inbox retains only opaque references. The live owner hold resolves them
// against the original workflow before rendering any text or accepting input.
import { admin, obj, oneOf, type Static, str } from "@earendil-works/pi-roam/v1";
import { mmPlugin } from "./plugin.ts";

const opaque = str({ min: 64, max: 64, pattern: "^[a-f0-9]{64}$" });
export const NoticeInput = obj({
	binding: opaque,
	decision: opaque,
	kind: oneOf("permission", "clarification", "intervention"),
});
export type NoticeInput = Static<typeof NoticeInput>;
export const Reminder = mmPlugin.request("reminder", {
	version: 1,
	title: "Micromanager",
	input: NoticeInput,
	answer: obj({}),
	raisedBy: "people",
	answeredBy: { atLeast: admin },
	lasts: 90 * 86_400_000,
});
