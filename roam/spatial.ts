import type { Row } from "./activity.ts";

export const voices = {
	implementer: [0, 1, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
	qc: [2, 3, 18, 19, 20, 21, 22, 23],
	senior: [4, 24, 25, 26],
	planner: [5, 27],
	home: [28, 29],
};
export type Role = keyof typeof voices;
export function roleOf(row: Row): Role | undefined {
	switch (row.seat) {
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

export class Cast {
	positions = new Map<string, number>();
	parts = new Map<string, number>();
	assign(id: string, role: Role) {
		let pan = this.positions.get(id);
		if (pan === undefined) {
			const existing = [...this.positions.values()];
			const distance = (x: number) => Math.min(...existing.map((y) => Math.abs(x - y)));
			pan = Math.random() - 0.5;
			for (let i = 0; i < 24; i++) {
				const x = Math.random() - 0.5;
				if (distance(x) > distance(pan)) pan = x;
			}
			this.positions.set(id, pan);
		}
		const key = `${id}/${role}`;
		let voice = this.parts.get(key);
		if (voice === undefined) {
			const used = [...this.parts.values()];
			const cost = (v: number) => used.filter((n) => n === v).length;
			const min = Math.min(...voices[role].map(cost));
			const pool = voices[role].filter((v) => cost(v) === min);
			voice = pool[Math.floor(Math.random() * pool.length)] ?? 0;
			this.parts.set(key, voice);
		}
		return { pan, voice: `v${voice}` };
	}
}

// The stream can skip partial snapshots. Only the committed text is authoritative.
export class SpeechCursor {
	private seen = new Set<string>();
	take(row: Row, enabled: boolean, since = 0) {
		const out: string[] = [];
		for (const e of row.entries) {
			if (e.kind !== "message_completed") continue;
			const key = JSON.stringify([e.at, e.text]);
			if (this.seen.has(key)) continue;
			this.seen.add(key);
			if (!enabled || e.at < since) continue;
			const text = e.text
				.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
				.replace(/[*#`]+/g, "")
				.trim();
			for (const part of text.match(/[^。！？!?\n]{1,110}[。！？!?]*/gu) ?? [])
				if (part.trim()) out.push(part.trim());
		}
		this.seen = new Set([...this.seen].slice(-24));
		return out;
	}
}
