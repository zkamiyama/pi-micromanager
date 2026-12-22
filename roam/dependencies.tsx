// Lay out prerequisites first. Keep each level on its own row, including
// wide parallel groups. A step always lists its inputs in accessible text.
import { CheckIcon, ChevronRightIcon, LockIcon, TaskAltIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import styles from "./app.module.css";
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

function Node({ step, selected, open, index }: { step: Step; selected: boolean; open: () => void; index: number }) {
	const { t } = useMessages(messages);
	const done = ["passed", "integrated", "done"].includes(step.status);
	return (
		<div data-mm-step={step.id} data-status={step.status} className={styles.step}>
			<button type="button" aria-pressed={selected} onClick={open} className={styles.open}>
				<span className={styles.line}>
					<span className={styles.badge}>
						{done ? <TaskAltIcon /> : step.status === "blocked" ? <LockIcon /> : <span className={styles.dot} />}
						{t("status", step.status)}
					</span>
					<span className={styles.ordinal}>{String(index + 1).padStart(2, "0")}</span>
				</span>
				<strong>{step.title}</strong>
				<span className={styles.line}>
					<span className={styles.meta}>
						{t("status", step.role)}
						{step.qc && <> · QC {step.qc.verdict === "pass" ? <CheckIcon /> : t("status", step.qc.verdict)}</>}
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
	const positions = new Map<string, { x: number; top: number; bottom: number; row: number }>();
	const rowTops = new Map<number, number>();
	for (const node of board.querySelectorAll<HTMLElement>("[data-mm-step]")) {
		const id = node.dataset.mmStep;
		if (!id) continue;
		const r = node.getBoundingClientRect();
		const row = rowTops.get(r.top) ?? rowTops.size;
		rowTops.set(r.top, row);
		positions.set(id, {
			x: r.left - box.left + r.width / 2,
			top: r.top - box.top,
			bottom: r.bottom - box.top,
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
			const lane = a + x < box.width ? 8 : box.width - 8;
			const d =
				end.row === start.row + 1
					? `M ${a} ${b} C ${a} ${middle} ${x} ${middle} ${x} ${y}`
					: `M ${a} ${b} v 5 H ${lane} V ${y - 5} H ${x} V ${y}`;
			lines.push({ key: JSON.stringify([id, step.id]), d, active: selected === id || selected === step.id });
		}
	}
	return lines;
}

export function Dependencies({
	steps,
	selected,
	onOpen,
}: {
	steps: readonly Step[];
	selected?: string | undefined;
	onOpen: (step: Step) => void;
}) {
	const { t } = useMessages(messages);
	const rows = useMemo(() => levels(steps), [steps]);
	const order = rows.flat();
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
			<div ref={board} className={styles.board}>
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
								index={order.indexOf(step)}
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
