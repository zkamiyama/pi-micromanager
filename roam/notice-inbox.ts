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
export type History = (key: string, write: boolean) => Promise<boolean>;

// A readwrite transaction serializes tabs sharing one origin and browser profile.
// The value contains no speech, transcript or credentials.
export const unseen: History = (key, write) =>
	new Promise((resolve, reject) => {
		const request = indexedDB.open("mm-narration-v1", 1);
		request.onupgradeneeded = () => request.result.createObjectStore("heard");
		request.onerror = () => reject(request.error);
		request.onsuccess = () => {
			const db = request.result;
			try {
				const tx = db.transaction("heard", write ? "readwrite" : "readonly", { durability: "strict" });
				const store = tx.objectStore("heard");
				const read = store.getKey(key);
				let fresh = false;
				read.onsuccess = () => {
					fresh = read.result === undefined;
					if (fresh && write) store.add(1, key);
				};
				tx.oncomplete = () => resolve(fresh);
				tx.onabort = () => reject(tx.error);
			} catch (error) {
				reject(error);
			} finally {
				db.close();
			}
		};
	});

type Alert = { row: Row; text: string; claim?: string | undefined };
export function subscribe(
	scope: string,
	pull: Pull,
	send: (row: Row, text: string, guard: Guard) => boolean,
	states: () => Alert[],
	fail: () => void,
	history: History = unseen,
) {
	let alive = true,
		timer: ReturnType<typeof setTimeout> | undefined,
		origin = "";
	let state: State = { errors: 0, requests: 0, since: 0, items: [] };
	const scheduled = new Set<string>(),
		done = new Set<string>();
	// Existing Home cards remain visible. Only transitions after joining are audible.
	for (const { claim } of states()) if (claim) done.add(`s:${claim}`);
	const offer = async (id: string, row: Row, text: string, check: string) => {
		if (!alive || done.has(id) || scheduled.has(id)) return;
		const key = JSON.stringify([origin, scope, id]);
		if (!(await history(key, false))) {
			done.add(id);
			return;
		}
		if (!alive) return;
		const guard = async () => {
			try {
				if (!alive) return false;
				if (check) {
					let result: NoticePage;
					try {
						result = await pull({ errors: state.errors, requests: state.requests, check });
					} catch {
						return false;
					}
					if (!alive || result.origin !== origin || !result.pending) return false;
				}
				const play = await history(key, true);
				done.add(id);
				return alive && play;
			} catch {
				if (alive) fail();
				return false;
			} finally {
				scheduled.delete(id);
			}
		};
		if (send(row, text, guard)) scheduled.add(id);
	};
	const tick = async () => {
		let delay = 450;
		try {
			let page: NoticePage;
			try {
				if (!origin) {
					const first = await pull({ errors: 0, requests: 0, check: "start" });
					if (!alive || !first.start) return;
					origin = first.origin;
					state = { ...state, ...first.start };
				}
				page = await pull({ errors: state.errors, requests: state.requests, check: "" });
			} catch {
				return;
			}
			if (!alive) return;
			if (origin && origin !== page.origin) {
				fail();
				return;
			}
			origin = page.origin;
			state = receive(state, page);
			if (page.errors.length === 64 || page.approvals.length === 64) delay = 0;
			for (const { row, text, claim } of states()) if (claim) await offer(`s:${claim}`, row, text, `s:${claim}`);
			for (const item of state.items) {
				const { id, taskId, runId, seat, check } = item;
				await offer(
					check ? `a:${check}` : id,
					{ taskId, runId, seat, live: false, entries: [], model: "" },
					!check
						? "エラーが発生しました。"
						: item.commit
							? "コミットの承認をお願いします。"
							: "承認をお願いします。",
					check ? `a:${check}` : "",
				);
			}
			state.items = state.items.filter((x) => !done.has(x.check ? `a:${x.check}` : x.id));
		} catch {
			if (alive) fail();
		} finally {
			if (alive) timer = setTimeout(tick, delay);
		}
	};
	void tick();
	return () => {
		alive = false;
		clearTimeout(timer);
	};
}
