import { Button } from "@earendil-works/elanor-react";
import { useEffect, useRef, useState } from "react";
import type { Row } from "./activity.ts";
import { Mixer } from "./mixer.ts";
import styles from "./narrator.module.css";
import { Cast, type Role, roleOf, SpeechCursor } from "./spatial.ts";
import type { Step } from "./wire.ts";

const roles: Role[] = ["implementer", "qc", "senior", "planner"];
const keyOf = (r: Row) => `${r.taskId}/${r.runId}`;
const empty: Row[] = [];
export function Narrator({ rows, steps, ja }: { rows: Row[] | undefined; steps: readonly Step[]; ja: boolean }) {
	const [cast] = useState(() => new Cast());
	const [cursors] = useState(() => new Map<string, SpeechCursor>());
	const mixer = useRef<Mixer | undefined>(undefined);
	const [state, set] = useState<"off" | "loading" | "on" | "error">("off");
	const [volume, level] = useState(65);
	const [open, expand] = useState(false);
	const [muted, mute] = useState<string[]>([]);
	const [solo, focus] = useState("");
	const [playing, show] = useState<string[]>([]);
	const [waiting, count] = useState(0);
	const [last, remember] = useState<Row[]>(empty);
	const [draining] = useState(() => new Map<string, Row>());
	const current = rows ?? last;
	const visible = [
		...current,
		...[...draining.values()].filter(
			(r) => !current.some((c) => keyOf(c) === keyOf(r)) && mixer.current?.pending(keyOf(r)),
		),
	];
	const labels = ja
		? { implementer: "実装", qc: "QC", senior: "上位QC", planner: "監督", home: "Home" }
		: { implementer: "Build", qc: "QC", senior: "Senior QC", planner: "Planner", home: "Home" };
	const enabled = state === "on" || state === "loading";
	const since = useRef(0);
	function stop(error = false) {
		const previous = mixer.current;
		mixer.current = undefined;
		previous?.close();
		set(error ? "error" : "off");
		show([]);
		count(0);
	}
	function start() {
		try {
			const fail = () => {
				if (mixer.current === audio) stop(true);
			};
			const audio = new Mixer((keys, n) => {
				show(keys);
				count(n);
			}, fail);
			mixer.current = audio;
			audio.volume(volume / 100);
			since.current = Date.now();
			set("loading");
			void audio
				.start()
				.then(() => {
					if (mixer.current === audio) set("on");
				})
				.catch(fail);
		} catch {
			stop(true);
		}
	}
	useEffect(
		() => () => {
			mixer.current?.close();
			mixer.current = undefined;
		},
		[],
	);
	useEffect(() => {
		if (rows) remember(rows);
		const keys = new Set(current.map(keyOf));
		for (const row of current) draining.set(keyOf(row), { ...row, live: false, entries: [] });
		for (const [key, row] of draining) {
			if (keys.has(key)) continue;
			const role = roleOf(row);
			if (!role || muted.includes(role) || muted.includes(key) || (solo && solo !== key)) mixer.current?.stop(key);
			if (playing.includes(key) || mixer.current?.pending(key)) keys.add(key);
			else draining.delete(key);
		}
		if (solo && !keys.has(solo)) focus("");
		for (const row of current) {
			const role = roleOf(row);
			if (!role) continue;
			const key = keyOf(row);
			let cursor = cursors.get(key);

			if (!cursor) {
				cursor = new SpeechCursor();
				cursors.set(key, cursor);
			}
			const active = enabled && !muted.includes(role) && !muted.includes(key) && (!solo || solo === key);
			if (!active) mixer.current?.stop(key);
			for (const text of cursor.take(row, active, since.current)) {
				mixer.current?.say(key, { text, ...cast.assign(row.taskId, role) });
			}
		}
	}, [rows, current, enabled, solo, muted, cast, cursors, draining, playing]);
	const toggle = (id: string) => mute((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
	return (
		<div className={styles.panel}>
			<div className={styles.head}>
				<Button
					hierarchy={enabled ? "primary" : "tertiary"}
					data-mm-speech="toggle"
					onClick={() => (enabled ? stop() : start())}
				>
					{enabled ? (ja ? "全ミュート" : "Mute all") : ja ? "読み上げ開始" : "Listen"}
				</Button>
				<Button hierarchy="tertiary" aria-expanded={open} onClick={() => expand(!open)}>
					{ja ? "音声設定" : "Mixer"} {open ? "▴" : "▾"}
				</Button>
				<output>
					{state === "error"
						? ja
							? "音声を開始できません。再試行してください"
							: "Audio unavailable. Retry."
						: state === "loading"
							? ja
								? "音声を準備中…"
								: "Loading voices…"
							: enabled
								? playing.length
									? ja
										? `${playing.length}人が発話中`
										: `${playing.length} speaking`
									: ja
										? "新しい発言を待機中"
										: "Listening for new speech"
								: ""}
					{waiting > 0 ? ` · ${waiting}${ja ? "件待ち" : " queued"}` : ""}
				</output>
				{solo && (
					<Button hierarchy="tertiary" onClick={() => focus("")}>
						{ja ? "ソロ解除" : "Clear solo"}
					</Button>
				)}
			</div>
			{open && (
				<div className={styles.body}>
					<div className={styles.head}>
						<label>
							{ja ? "音量" : "Volume"}{" "}
							<input
								type="range"
								min="0"
								max="100"
								value={volume}
								onChange={(e) => {
									const n = Number(e.target.value);
									level(n);
									mixer.current?.volume(n / 100);
								}}
							/>{" "}
							{volume}%
						</label>
						{roles.map((r) => (
							<label key={r}>
								<input
									type="checkbox"
									checked={!muted.includes(r)}
									onChange={() => {
										if (visible.some((row) => roleOf(row) === r && keyOf(row) === solo)) focus("");
										toggle(r);
									}}
								/>
								{labels[r]}
							</label>
						))}
					</div>
					<div className={styles.note}>
						{ja
							? "ヘッドホン推奨 • 新しい公開本文のみ。次の文が届くと、その話者だけ最大1.2倍速になります。"
							: "Use headphones. New public text only. Queued voices catch up at up to 1.2×."}
					</div>
					{visible.map((row) => {
						const key = keyOf(row);
						const role = roleOf(row);
						if (!role || (!row.live && !playing.includes(key))) return null;
						const { voice, pan } = cast.assign(row.taskId, role);
						return (
							<div className={styles.line} key={key} data-speaking={playing.includes(key)}>
								<span>
									{playing.includes(key) ? "●" : "○"} {labels[role]} · {voice}
								</span>
								<span>{steps.find((s) => s.id === row.taskId)?.title ?? row.taskId}</span>
								<span>
									{pan < 0 ? "L" : "R"} {Math.round(Math.abs(pan) * 100)}%
								</span>
								<button
									type="button"
									disabled={muted.includes(role)}
									aria-pressed={muted.includes(key)}
									onClick={() => {
										if (solo === key) focus("");
										toggle(key);
									}}
								>
									{muted.includes(key) || muted.includes(role)
										? ja
											? "消音中"
											: "Muted"
										: ja
											? "消音"
											: "Mute"}
								</button>
								<button
									type="button"
									disabled={muted.includes(role) || muted.includes(key)}
									aria-pressed={solo === key}
									onClick={() => focus(solo === key ? "" : key)}
								>
									{ja ? "ソロ" : "Solo"}
								</button>
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
}
