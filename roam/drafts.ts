import { arr, int, obj, oneOf, type Static, str } from "@earendil-works/pi-roam/v1";
import {
	type PageSlot,
	plugin,
	type StoredSlotValue,
	slotOf,
	useHost,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { mmPlugin } from "./plugin.ts";

const web = plugin(mmPlugin.name);
// Keep only text, separate from approval tickets, return routes and evidence.
export const words = web.pageSlot<string>("unsent", {
	initial: "",
	stored: { version: 1, schema: str(), evict: "last" },
});
// An answer footer without an unambiguous composer has no durable address.
export const unbound = web.pageSlot<string>("unbound-goal", { initial: "" });
export const unsaved = web.pageSlot<boolean>("draft-storage-error", { initial: false });

// The host owns the reviewed plan and one-use ticket. The device stores
// only changed fields for that receipt, never the ticket or model response.
const fieldPatch = obj({
	task: int({ min: 0 }),
	step: int({ min: 0 }),
	name: oneOf("title", "requirements", "constraints", "nonGoals", "links", "lines"),
	value: str(),
});
export const edits = web.pageSlot<Static<typeof fieldPatch>[]>("review-fields", {
	initial: [],
	stored: { version: 1, evict: "last", schema: arr(fieldPatch) },
});

// Only the open page can recover an unconsumed review after a disconnect.
// The ticket and the retry copy never go into browser storage.
export const reviewRetry = web.pageSlot<
	{ ticket: string; part: string; patches: Static<typeof fieldPatch>[]; declined: boolean } | undefined
>("review-retry", { initial: undefined });

export function useDraftRecord<T extends StoredSlotValue>(slot: PageSlot<T>, key: string) {
	const [value] = usePageSlot(slot, key);
	const handle = slotOf(useHost(), slot, key);
	const [failed, warn] = usePageSlot(unsaved, JSON.stringify([slot.name, key]));
	return {
		value,
		handle,
		failed,
		save(next: T) {
			warn(!handle.set(next));
		},
		clear() {
			handle.remove();
			warn(false);
		},
	};
}

export function useWords(part: string, temporary = false) {
	const record = useDraftRecord(temporary ? unbound : words, part);
	return {
		text: record.value,
		handle: record.handle,
		failed: !!record.value && (record.failed || temporary),
		write(value: string) {
			if (value) record.save(value);
			else record.clear();
		},
	};
}

export const draftWarning = (ja: boolean) =>
	ja
		? "この下書きは再読み込み後に復元できません。必要な内容をコピーしてください。"
		: "This draft won’t survive a reload. Copy it before leaving.";
