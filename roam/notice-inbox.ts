import type { NoticePage, Pull, Row } from "./activity.ts";

type Item = { id: string; taskId: string; runId: string; seat: string; check: string; commit: boolean };
type State = { since: number; errors: number; requests: number; items: Item[] };
export function receive(s: State, page: NoticePage): State {
	const next = { ...s, items: [...s.items] };
	for (const e of page.errors) {
		if (e.seq <= next.errors) continue;
		next.errors = e.seq;
		if (e.at >= s.since)
			next.items.push({ id: `e${e.seq}`, taskId: e.taskId, runId: e.runId, seat: e.seat, check: "", commit: false });
	}
	for (const a of page.approvals) {
		if (a.seq <= next.requests) continue;
		next.requests = a.seq;
		if (a.state !== "pending") next.items = next.items.filter((x) => x.check !== a.id);
		else if (a.event === "pending")
			next.items.push({
				id: `a${a.seq}`,
				taskId: a.taskId,
				runId: a.runId,
				seat: "",
				check: a.id,
				commit: a.action === "git.commit",
			});
	}
	return next;
}
export type Guard = () => Promise<boolean>;
export function subscribe(pull: Pull, send: (row: Row, text: string, guard: Guard) => boolean) {
	let alive = true;
	const scheduled = new Set<string>();
	let timer = 0;
	const tick = async () => {
		try {
			const page = await pull({ errors: 0, requests: 0, check: "" });
			if (!alive) return;
			// The host returns only outstanding receipts. A tab never advances a
			// shared cursor on read; racing clients may prepare the same waveform.
			const state = receive({ errors: 0, requests: 0, since: 0, items: [] }, page);
			for (const item of state.items) {
				const { id, taskId, runId, seat, check } = item;
				if (scheduled.has(id)) continue;
				const guard = async () => {
					if (!alive || !scheduled.has(id)) return false;
					try {
						const result = await pull({
							errors: 0,
							requests: 0,
							check: check ? `a:${check}` : `e:${id.slice(1)}`,
						});
						return alive && result.pending;
					} catch {
						return false;
					} finally {
						scheduled.delete(id);
					}
				};
				if (
					send(
						{ taskId, runId, seat, live: false, entries: [], model: "" },
						!check
							? "エラーが発生しました。"
							: item.commit
								? "コミットの承認をお願いします。"
								: "承認をお願いします。",
						guard,
					)
				)
					scheduled.add(id);
			}
		} catch {
			/* Re-read shared outstanding receipts after reconnect. */
		}
		if (alive) timer = window.setTimeout(tick, 450);
	};
	void tick();
	return () => {
		alive = false;
		clearTimeout(timer);
	};
}
