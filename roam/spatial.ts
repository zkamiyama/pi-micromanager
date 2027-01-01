import type { Row } from "./activity.ts";
import { femaleSlot } from "./voice-slots.ts";
import type { Approval, Step } from "./wire.ts";

export const voices = {
	implementer: [0, 1, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
	qc: [2, 3, 18, 19, 20, 21],
	supervisor: [22, 23],
	senior: [4, 24, 25, 26],
	planner: [5, 27],
	home: [28, 29],
};
export type Role = keyof typeof voices;
export function roleOf(row: Row): Role | undefined {
	switch (row.seat) {
		case "supervisor":
		case "implementer":
		case "planner":
		case "home":
			return row.seat;
		case "architect":
			return "senior";
		case "qc":
		case "reviewer":
			return row.taskId === "mm-final-integration" ? "senior" : "qc";
		default:
			return undefined;
	}
}

// Start at the edges, then fill the gaps without moving existing nodes.
export function position(index: number) {
	if (index === 10) return 0;
	let side = Math.floor(index / 2);
	if (index < 10) return ((index % 2 ? 1 : -1) * (75 - 15 * side)) / 100;
	side = Math.floor((index - 11) / 2);
	let slots = 5;
	while (side >= slots) {
		side -= slots;
		slots *= 2;
	}
	return (index % 2 ? -1 : 1) * 0.75 * (1 - (side + 0.5) / slots);
}
export class Cast {
	private readonly groups = new Map<string, boolean>();
	positions = new Map<string, number>();
	parts = new Map<string, number>();
	assign(id: string, role: Role) {
		const pan = this.positions.get(id) ?? position(this.positions.size);
		this.positions.set(id, pan);
		const key = `${id}/${role}`;
		let voice = this.parts.get(key);
		if (voice === undefined) {
			const used = [...this.parts.values()];
			const cost = (v: number) => used.filter((n) => n === v).length;
			const group = this.groups.get(id);
			const candidates = voices[role].filter((v) => group === undefined || femaleSlot(v) === group);
			const min = Math.min(...candidates.map(cost));
			const pool = candidates.filter((v) => cost(v) === min);
			voice = pool[Math.floor(Math.random() * pool.length)] ?? 0;
			this.groups.set(id, femaleSlot(voice));
			this.parts.set(key, voice);
		}
		return { pan, voice: `v${voice}` };
	}
}

// The stream can skip partial snapshots. Only the committed text is authoritative.
export class SpeechCursor {
	private seen = new Set<string>();
	take(row: Row, enabled: boolean, since = 0) {
		const out: string[][] = [];
		for (const e of row.entries) {
			if (e.kind !== "message_completed") continue;
			const key = JSON.stringify([e.at, e.text]);
			if (this.seen.has(key)) continue;
			this.seen.add(key);
			if (!enabled || e.at < since) continue;
			// Formatting and sentence boundaries only. This path has no priority flag.
			const text = e.text
				.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
				.replace(/[*#`]+/g, "")
				.trim();
			const parts: string[] = [];
			for (const part of text.match(/[^。！？!?\n]{1,110}[。！？!?]*/gu) ?? [])
				if (part.trim()) parts.push(part.trim());
			if (parts.length) out.push(parts);
		}
		this.seen = new Set([...this.seen].slice(-24));
		return out;
	}
}

// Only typed receipts and workflow state enter this classifier. Never pass
// diagnostics, tool payloads or assistant prose to the alert synthesizer.
type Notice = { row: Row; text: string; claim?: string | undefined };
export class NoticeCursor {
	private receipts = new Set<string>();
	private pending = new Set<string>();
	private states = new Map<string, string>();
	private verdicts = new Set<string>();
	take(rows: readonly Row[], steps: readonly Step[], approvals: readonly Approval[], since: number, numbered = true) {
		const out: Notice[] = [];
		const byId = new Map(steps.map((step, i) => [step.id, { step, index: i + 1 }]));
		const emit = (row: Row, text: string, claim?: string) => {
			const item = byId.get(row.taskId);
			out.push({ row, claim, text: (numbered && item ? `工程${item.index}、` : "") + text });
		};
		for (const row of rows) {
			const key = JSON.stringify([row.taskId, row.runId]);

			for (const e of row.errors ??
				row.entries.filter((e) => e.kind === "error").map((e) => ({ id: e.at, at: e.at }))) {
				const receipt = JSON.stringify([key, e.id]);
				if (this.receipts.has(receipt)) continue;
				this.receipts.add(receipt);
				if (e.at >= since) emit(row, "エラーが発生しました。");
			}
		}
		const source = (taskId: string, runId?: string, seat?: string): Row => {
			const row = rows.find((r) => r.taskId === taskId && (runId ? r.runId === runId : r.live));
			if (row) return row;
			const fallback = {
				taskId,
				runId: runId ?? "notice",
				seat: seat ?? byId.get(taskId)?.step.role ?? "planner",
				model: "",
				entries: [],
				live: false,
			};
			return roleOf(fallback) ? fallback : { ...fallback, seat: "planner" };
		};
		// The wire snapshot contains only pending approvals. Tokens can rotate.

		for (const a of approvals) {
			const key = JSON.stringify([a.taskId, a.runId, a.id]);
			if (!this.pending.has(key))
				emit(
					source(a.taskId, a.runId),
					a.action === "git.commit" ? "コミットの承認をお願いします。" : "承認をお願いします。",
				);
			this.pending.add(key);
		}

		for (const step of steps) {
			const qc = step.qc;
			if (qc && (qc.verdict === "fail" || qc.verdict === "inconclusive")) {
				const key = JSON.stringify([step.id, qc.runId, qc.verdict]);
				if (!this.verdicts.has(key)) {
					this.verdicts.add(key);
					emit(
						source(step.id, qc.runId, "qc"),
						qc.verdict === "fail" ? "品質検査で不合格です。" : "品質検査の判定ができませんでした。",
						key,
					);
				}
			}
			const state = JSON.stringify([step.id, step.status, step.attempts]);
			if (this.states.get(step.id) === state) continue;
			this.states.set(step.id, state);
			if (step.status === "waiting") emit(source(step.id), "回答をお願いします。", state);
			else if (step.status === "needs_human") emit(source(step.id), "人の判断が必要です。", state);
			else if (step.status === "held") emit(source(step.id), "作業が保留になりました。", state);
			else if (step.status === "failed") emit(source(step.id), "作業に失敗しました。", state);
		}
		return out;
	}
}
