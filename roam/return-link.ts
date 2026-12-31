// The source is captured on the click, never inferred from the active app when planning ends.
import { arr, bool, int, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";

const part = str({ max: 128 });
export const Origin = obj({ workspace: str({ min: 1, max: 128 }), session: part, conversation: part });
export type Origin = Static<typeof Origin>;
const Decision = obj({ event: part, id: part, key: part, taskId: part });
export type Decision = Static<typeof Decision>;
export const ReturnLink = obj({
	receipt: part,
	binding: part,
	origin: Origin,
	project: part,
	workflowId: part,
	placed: bool(),
	stamp: part,
	attention: int({ min: 0 }),
	rebuild: opt(Decision),
	retries: opt(arr(Decision)),
	complete: bool(),
	summary: opt(str({ max: 700 })),
});
export type ReturnLink = Static<typeof ReturnLink>;
