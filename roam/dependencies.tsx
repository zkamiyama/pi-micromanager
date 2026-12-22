// Lay out prerequisites first. Use columns on desktop and rows for
// wide parallel groups. A step always lists its inputs in accessible text.
import { ChevronRightIcon, LockIcon, TaskAltIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Row } from "./activity.ts";
import styles from "./app.module.css";
import { CardLog } from "./card-log.tsx";
import { messages } from "./messages.ts";
import type { Step } from "./wire.ts";

function levels(steps: readonly Step[]) {
	const byId = new Map(steps.map((s) => [s.id, s]));
	const seen = new Set<string>();
	const rows: Step[][] = [];
	let rest = steps;
	while (rest.length) {
		const row = rest.filter((s) => s.dependsOn.every((id) => seen.has(id) || !byId.has(id)));
		if (!row.length) return [...rows, [...rest]];
		rows.push(row);
		for (const s of row) seen.add(s.id);
		rest = rest.filter((s) => !seen.has(s.id));
	}
	return rows;
}

function Node({
	step,
	selected,
	open,
	index,
	logs,
	approval,
}: {
	step: Step;
	selected: boolean;
	open: () => void;
	index: number;
	logs: Row[];
	approval: boolean;
}) {
	const { t } = useMessages(messages);
	const ja = t("locale") === "ja";
	const done = ["passed", "integrated", "done"].includes(step.status);
	const paused = ["waiting", "queued", "stopping"].includes(step.status);
	const live = logs.some((r) => r.live);
	const status = paused
		? step.status
		: approval
			? "approval"
			: live
				? logs.some((r) => r.live && r.seat === "qc")
					? "checking"
					: "running"
				: step.status;
	const label =
		status === "approval"
			? ja
				? "承認待ち"
				: "Approval needed"
			: status === "checking"
				? ja
					? "QC 実行中"
					: "QC running"
				: t("status", status);
	const running = step.active && !paused;
	return (
		<div data-mm-step={step.id} data-status={step.status} data-state={status} className={styles.step}>
			<button type="button" aria-pressed={selected} onClick={open} className={styles.open}>
				<span className={styles.line}>
					<span className={styles.identity}>
						<span className={styles.ordinal}>{String(index + 1).padStart(2, "0")}</span>
						{t("status", step.role)}
					</span>
					<span className={styles.badge}>
						{done ? <TaskAltIcon /> : status === "blocked" ? <LockIcon /> : <span className={styles.dot} />}
						{label}
					</span>
				</span>
				<strong>{step.title}</strong>
				{step.brief && (
					<span className={styles.brief} title={step.brief}>
						{step.brief}
					</span>
				)}
				{logs.map((r) => (
					<CardLog key={r.runId} row={r} multiple={logs.length > 1 || r.seat !== step.role} />
				))}
				{!!running && !logs.length && (
					<span className={styles.muted}>{ja ? "実行状況を確認中…" : "Checking activity…"}</span>
				)}
				<span className={styles.line}>
					<span className={styles.meta}>
						{step.attempts > 0 && (
							<span>
								{ja ? "試行 " : "Attempt "}
								{step.attempts}
							</span>
						)}
						{step.qcEligible !== false && (
							<span>
								QC {step.qcRounds}
								{step.qcBudget != null && `/${step.qcBudget}`}
								{step.qc && <> · {t("status", step.qc.verdict)}</>}
							</span>
						)}
						{!step.attempts && !!step.dependsOn.length && (
							<span>{ja ? `前提 ${step.dependsOn.length}件` : `${t("needs")} ${step.dependsOn.length}`}</span>
						)}
					</span>
					<ChevronRightIcon />
				</span>
				{step.dependsOn.length > 0 && (
					<span className={styles.accessible}>
						{t("needs")} · {step.dependsOn.join(", ")}
					</span>
				)}
			</button>
		</div>
	);
}

type Edge = { key: string; d: string; active: boolean };

// Grid items stretch to the same top within each visual row. A wide level can
// wrap across several rows, so route edges around those extra rows too.
function connections(board: HTMLElement, rows: Step[][], selected?: string) {
	const box = board.getBoundingClientRect();
	const layout = window.getComputedStyle(board);
	const across = layout.display === "flex" && layout.flexDirection === "row";
	const positions = new Map<string, { x: number; top: number; bottom: number; row: number }>();
	const rowTops = new Map<number, number>();
	for (const node of board.querySelectorAll<HTMLElement>("[data-mm-step]")) {
		const id = node.dataset.mmStep;
		if (!id) continue;
		const r = node.getBoundingClientRect();
		const axis = across ? r.left : r.top;
		const row = rowTops.get(axis) ?? rowTops.size;
		rowTops.set(axis, row);
		positions.set(id, {
			x: across ? r.top - box.top + r.height / 2 : r.left - box.left + r.width / 2,
			top: across ? r.left - box.left : r.top - box.top,
			bottom: across ? r.right - box.left : r.bottom - box.top,
			row,
		});
	}
	const lines: Edge[] = [];
	for (const step of rows.flat()) {
		const end = positions.get(step.id);
		if (!end) continue;
		for (const id of step.dependsOn) {
			const start = positions.get(id);
			if (!start || start.bottom >= end.top) continue;
			const a = start.x,
				b = start.bottom,
				x = end.x,
				y = end.top;
			const middle = (b + y) / 2;
			const span = across ? box.height : box.width;
			const lane = a + x < span ? 8 : span - 8;
			const d = across
				? end.row === start.row + 1
					? `M ${b} ${a} C ${middle} ${a} ${middle} ${x} ${y} ${x}`
					: `M ${b} ${a} h 6 V ${lane} H ${y - 6} V ${x} H ${y}`
				: end.row === start.row + 1
					? `M ${a} ${b} C ${a} ${middle} ${x} ${middle} ${x} ${y}`
					: `M ${a} ${b} v 5 H ${lane} V ${y - 5} H ${x} V ${y}`;
			lines.push({ key: JSON.stringify([id, step.id]), d, active: selected === id || selected === step.id });
		}
	}
	return lines;
}

export function Dependencies({
	activity = [],
	approvals = [],
	steps,
	selected,
	onOpen,
}: {
	steps: readonly Step[];
	activity?: readonly Row[];
	approvals?: readonly { taskId: string }[];
	selected?: string | undefined;
	onOpen: (step: Step) => void;
}) {
	const { t } = useMessages(messages);
	const rows = useMemo(() => levels(steps), [steps]);
	const byStep = Map.groupBy(activity, (r) => r.taskId);
	const board = useRef<HTMLDivElement>(null);
	const [paths, draw] = useState<Edge[]>([]);
	useLayoutEffect(() => {
		const node = board.current;
		if (!node) return;
		const update = () => draw(connections(node, rows, selected));
		update();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(update);
		observer.observe(node);
		for (const step of node.querySelectorAll("[data-mm-step]")) observer.observe(step);
		return () => observer.disconnect();
	}, [rows, selected]);
	return (
		<section className={styles.graph} aria-label={t("graph")}>
			<div
				ref={board}
				className={styles.board}
				data-mm-board=""
				style={{ "--depth": Math.max(rows.length, 1) } as React.CSSProperties}
			>
				<svg className={styles.edges} aria-hidden="true" width="100%" height="100%">
					{paths.map((p) => (
						<path key={p.key} d={p.d} data-active={p.active} />
					))}
				</svg>
				{rows.map((row) => (
					<div key={row[0].id} className={styles.stage} data-width={Math.min(3, row.length)}>
						{row.map((step) => (
							<Node
								key={step.id}
								step={step}
								selected={step.id === selected}
								index={steps.indexOf(step)}
								logs={byStep.get(step.id) ?? []}
								approval={approvals.some((a) => a.taskId === step.id)}
								open={() => onOpen(step)}
							/>
						))}
					</div>
				))}
				{!steps.length && <span>{t("noTasks")}</span>}
			</div>
		</section>
	);
}
