import { Button } from "@earendil-works/elanor-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Pull, Row } from "./activity.ts";
import { Mixer } from "./mixer.ts";
import styles from "./narrator.module.css";
import { subscribe } from "./notice-inbox.ts";
import { Cast, NoticeCursor, type Role, roleOf, SpeechCursor, voices } from "./spatial.ts";
import { ageEnabled } from "./voice-config.ts";
import type { Approval, Step } from "./wire.ts";

const roles: Role[] = ["implementer", "qc", "senior", "planner", "supervisor"];
const defaults: Record<Role, number> = { implementer: 0, qc: 45, senior: 64, planner: 78, supervisor: 95, home: 50 };
function ageTable(values: Record<Role, number>) {
	const table = Array(30).fill(50);
	for (const role of roles) for (const v of voices[role]) table[v] = values[role];
	return table;
}
const keyOf = (r: Row) => `${r.taskId}/${r.runId}`;
const empty: Row[] = [];
export function Narrator({
	rows,
	steps,
	voiceAddress,
	ja,
	approvals,
	noticeScope,
	pull,
}: {
	voiceAddress?: ((name: string) => Promise<string>) | undefined;
	noticeScope?: string;
	pull?: Pull | undefined;
	approvals?: readonly Approval[];
	rows: Row[] | undefined;
	steps: readonly Step[];
	ja: boolean;
}) {
	const [notices] = useState(() => new NoticeCursor());
	const [cast] = useState(() => new Cast());
	const controls = useRef<HTMLDivElement>(null);
	const settings = useRef<HTMLButtonElement>(null);
	const restore = useRef(65);
	const [cursors] = useState(() => new Map<string, SpeechCursor>());
	const mixer = useRef<Mixer | undefined>(undefined);
	const [state, set] = useState<"off" | "loading" | "on" | "error">("off");
	const [ages, setAges] = useState(defaults);
	function changeAges(next: Record<Role, number>) {
		setAges(next);
		if (mixer.current) mixer.current.ages = ageTable(next);
	}
	const [loaded, progress] = useState(0);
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
		? { implementer: "実装", qc: "QC", senior: "上位QC", planner: "計画", supervisor: "監督", home: "Home" }
		: {
				implementer: "Build",
				qc: "QC",
				senior: "Senior QC",
				planner: "Planner",
				supervisor: "Supervisor",
				home: "Home",
			};
	const enabled = state === "on" || state === "loading";
	const since = useRef(0);
	const stop = useCallback((error = false) => {
		const previous = mixer.current;
		mixer.current = undefined;
		previous?.close();
		set(error ? "error" : "off");
		show([]);
		count(0);
	}, []);
	function start(value = volume) {
		try {
			const fail = () => {
				if (mixer.current === audio) stop(true);
			};
			const audio = new Mixer((keys, n) => {
				show(keys);
				count(n);
			}, fail);
			audio.ages = ageTable(ages);
			mixer.current = audio;
			audio.attach(controls.current?.closest<HTMLElement>("[data-mm-audio-root]") ?? undefined);
			audio.volume(value / 100);
			since.current = Date.now();
			progress(0);
			set("loading");
			void audio
				.start((n) => {
					if (mixer.current === audio) progress(n);
				}, voiceAddress)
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
	const live = useRef({ pull, current, steps });
	live.current = { pull, current, steps };
	useEffect(() => {
		if (!enabled || !noticeScope) return;
		return subscribe(
			noticeScope,
			async (q) => {
				const read = live.current.pull;
				if (!read) throw Error("Disconnected");
				return read(q);
			},
			(row, text, guard) => {
				const env = live.current;
				const index = env.steps.findIndex((s) => s.id === row.taskId);
				const key = keyOf(row);
				const known = env.current.find((r) => keyOf(r) === key);
				row = known ?? { ...row, seat: row.seat || env.steps[index]?.role || "planner" };
				const role = roleOf(row) ?? "planner";
				if (muted.includes(role) || muted.includes(key) || (solo && solo !== key)) {
					return false;
				}
				draining.set(key, { ...row, live: false, entries: [] });
				mixer.current?.say(
					key,
					[{ text: index < 0 ? text : `工程${index + 1}、${text}`, ...cast.assign(row.taskId, role) }],
					true,
					guard,
				);
				return true;
			},
			() => new NoticeCursor().take([], live.current.steps, [], 0, false),
			() => stop(true),
		);
	}, [noticeScope, enabled, cast, draining, stop, muted, solo]);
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
		if (enabled && !noticeScope)
			for (const { row, text } of notices.take(current, steps, approvals ?? [], since.current)) {
				const key = keyOf(row);
				const role = roleOf(row);
				if (!role || muted.includes(role) || muted.includes(key) || (solo && solo !== key)) continue;
				if (!draining.has(key)) draining.set(key, { ...row, live: false, entries: [] });
				mixer.current?.say(key, [{ text, ...cast.assign(row.taskId, role) }], true);
			}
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
			for (const parts of cursor.take(row, active, since.current)) {
				const voice = cast.assign(row.taskId, role);
				mixer.current?.say(
					key,
					parts.map((text) => ({ text, ...voice })),
				);
			}
		}
	}, [noticeScope, notices, approvals, steps, rows, current, enabled, solo, muted, cast, cursors, draining, playing]);
	const toggle = (id: string) => mute((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
	useEffect(() => {
		if (!open) return;
		const outside = (e: Event) => {
			if (e.target instanceof Node && !controls.current?.contains(e.target)) expand(false);
		};
		const pressEscape = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				expand(false);
				settings.current?.focus();
			}
		};
		document.addEventListener("pointerdown", outside);
		document.addEventListener("focusin", outside);
		document.addEventListener("keydown", pressEscape);
		return () => {
			document.removeEventListener("pointerdown", outside);
			document.removeEventListener("focusin", outside);
			document.removeEventListener("keydown", pressEscape);
		};
	}, [open]);
	function change(n: number) {
		level(n);
		if (!n) {
			stop();
			return;
		}
		restore.current = n;
		if (!mixer.current) start(n);
		else mixer.current.volume(n / 100);
	}
	const title = enabled ? (ja ? "全ミュート" : "Mute all") : ja ? "読み上げ開始" : "Listen";
	const config = ja ? "音声設定" : "Mixer";
	return (
		<div className={styles.panel} ref={controls}>
			<div className={styles.volume}>
				<button
					type="button"
					className={styles.icon}
					aria-label={title}
					title={title}
					data-mm-speech="toggle"
					data-state={state}
					aria-pressed={enabled}
					onClick={() => {
						expand(false);
						if (enabled) stop();
						else change(volume || restore.current);
					}}
				>
					<svg viewBox="0 0 24 24" aria-hidden="true">
						<path d="M3 9h4l5-4v14l-5-4H3z" />
						{enabled ? (
							<>
								<path d="M15.5 8.5a5 5 0 0 1 0 7" />
								{volume > 45 && <path d="M18 5a9 9 0 0 1 0 14" />}
							</>
						) : (
							<path d="m16 9 6 6m0-6-6 6" />
						)}
					</svg>
				</button>
				{!open && (
					<div className={styles.fly}>
						<div>
							<input
								aria-label={ja ? "音量" : "Volume"}
								aria-orientation="vertical"
								type="range"
								min="0"
								max="100"
								value={enabled ? volume : 0}
								onChange={(e) => change(Number(e.target.value))}
							/>
							<span>{enabled ? volume : 0}</span>
						</div>
					</div>
				)}
			</div>
			<button
				ref={settings}
				type="button"
				className={styles.icon}
				aria-label={config}
				title={config}
				aria-expanded={open}
				onClick={() => expand(!open)}
			>
				<svg viewBox="0 0 24 24" aria-hidden="true">
					<path d="M10 3h4l.6 2.1 1.9 1.1 2.2-.5 2 3.5-1.6 1.6v2.4l1.6 1.6-2 3.5-2.2-.5-1.9 1.1L14 21h-4l-.6-2.1-1.9-1.1-2.2.5-2-3.5 1.6-1.6v-2.4L3.3 9.2l2-3.5 2.2.5 1.9-1.1z" />
					<circle cx="12" cy="12" r="3.1" />
				</svg>
			</button>
			{state === "loading" && (
				<output aria-live="polite" className={styles.note}>
					{ja ? "音声を準備中" : "Loading voices"} {loaded}/3
				</output>
			)}
			{state === "error" && !open && (
				<div role="alert" className={styles.alert}>
					{ja ? "音声を再試行してください" : "Retry audio"}
				</div>
			)}
			{open && (
				<div className={styles.body}>
					<div className={styles.head}>
						<strong>{config}</strong>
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
					<div className={styles.head}>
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
					{ageEnabled && (
						<details>
							<summary style={{ cursor: "pointer" }}>
								{ja ? "声の年齢感 · 若い → 年配" : "Voice age · Young → Older"}
							</summary>
							{roles.map((r) => (
								<label
									key={r}
									style={{
										display: "grid",
										gridTemplateColumns: "6em 1fr 3em",
										gap: "0.4em",
										alignItems: "center",
										minHeight: "32px",
									}}
								>
									{labels[r]}
									<input
										type="range"
										data-mm-age={r}
										aria-label={labels[r] + (ja ? "の年齢感" : " voice age")}
										min={0}
										max={100}
										step={1}
										style={{ width: "100%", minWidth: 0 }}
										value={ages[r]}
										onChange={(e) => changeAges({ ...ages, [r]: e.currentTarget.valueAsNumber })}
									/>
									<output>{ages[r]}</output>
								</label>
							))}
							<Button hierarchy="tertiary" onClick={() => changeAges(defaults)}>
								{ja ? "年齢感を初期値に戻す" : "Reset voice ages"}
							</Button>
							<div className={styles.note}>
								{ja
									? "次の合成から反映します。数値は実年齢ではありません。"
									: "Applies to newly synthesized speech. Values are relative."}
							</div>
						</details>
					)}
					<div className={styles.note}>
						{ja
							? "通常の報告は最新を優先します。エラーや承認要求はスキップしません。"
							: "Newer reports take priority. Errors and approval requests are kept."}
					</div>
					{visible.map((row) => {
						const key = keyOf(row);
						const role = roleOf(row);
						if (!role || (!row.live && !mixer.current?.pending(key))) return null;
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
