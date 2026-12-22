// The shared transcript stores only an opaque link. Matching the original
// session and conversation, plus reading the live card, remain owner-only.
import { bool, method, obj, Session, type SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { mmPlugin } from "./plugin.ts";

const session = str<SessionId>({ min: 1, max: 128 });
const receipt = str({
	min: 36,
	max: 36,
	pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
});
export const EntryRoute = obj({ session, conversation: ConversationKey, receipt });
export type EntryRoute = Static<typeof EntryRoute>;
export const HomeEntry = mmPlugin.entry<{ receipt: string }>("home-card");

export const ReturnEntry = mmPlugin.remote("return-entry", {
	version: 1,
	params: { session },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { place: method(obj({ conversation: ConversationKey, receipt }), bool()) },
});
