// Lay out prerequisites first. Use columns on desktop and rows for
// wide parallel groups. A step always lists its inputs in accessible text.
import { ChevronRightIcon, LockIcon, TaskAltIcon } from "@earendil-works/pi-roam/v1/web";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Row } from "./activity.ts";
import styles from "./app.module.css";
import { integrationWaits, type StepApproval } from "./approval-status.ts";
import { CardLog } from "./card-log.tsx";
import { useGraphView } from "./graph-view.tsx";
import { criterion, prerequisiteNames, requirements, stepName } from "./home-copy.ts";
import { useUiMessages } from "./messages.ts";
import { AgentTrail, type Visit } from "./participants.tsx";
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

function finished(status: string) {
	return ["done", "passed", "integrated", "failed", "rejected"].includes(status);
}

function nodeStatus(step: Step, logs: Row[], approval: boolean, demo: boolean) {
	const paused = ["waiting", "queued", "stopping", "held", "needs_human"].includes(step.status);
	if (paused) return step.status;
	if (approval) return "approval";
	if (finished(step.status)) return step.status;
	// A task may remain in "running" between actual worker sessions. The
	// simulation has no sessions, and the feed can precede a dashboard poll.
	const live =
		!!step.active || logs.some((r) => r.live) || (step.status === "running" && (demo || step.active === undefined));
	if (!live) return step.status === "running" ? "inactive" : step.status;
	return step.role === "qc" || logs.some((r) => r.live && r.seat === "qc") ? "checking" : "running";
}

function focusedDescription(step: Step, ja: boolean) {
	if (!step.description) return step.brief;
	const lines = step.description.split("\n");
	// Studio prefixes a generated scope with the goal and step title, both already visible.
	const scope = lines[1] === step.title && lines[2] === step.brief && step.brief ? lines.slice(2) : lines;
	return requirements(scope.map((line) => criterion(line, ja)).join("\n"), ja);
}

// The button stays in normal flow. ResizeObserver remeasures the wires
// throughout the short height animation, including interrupted transitions.
function useCardHeight(focus: string | undefined, loading: boolean) {
	const button = useRef<HTMLButtonElement>(null);
	const last = useRef<
		{ height: number; width: number; text: string; loading: boolean; motion?: Animation } | undefined
	>(undefined);
	useLayoutEffect(() => {
		const el = button.current;
		if (!el || !el.animate) return;
		const before = last.current;
		if (focus || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
			before?.motion?.cancel();
			last.current = undefined;
			return;
		}
		const text = el.textContent ?? "";
		const width = el.offsetWidth;
		if (before?.text === text && before.width === width && before.loading === loading) return;
		const from = before?.motion?.playState === "running" ? el.offsetHeight : before?.height;
		before?.motion?.cancel();
		const height = el.offsetHeight;
		const motion =
			from && height && (before?.width === width || (loading && height < from)) && Math.abs(from - height) > 1
				? el.animate(
						[
							{ height: `${from}px`, overflow: "clip" },
							{ height: `${height}px`, overflow: "clip" },
						],
						{
							// A new stage can also change the column width. Hold only the box while reloading.
							// Stale text is removed immediately. A failed reconnect must still collapse.
							delay: loading && height < from ? 3000 : 0,
							fill: "backwards",
							duration: 180,
							easing: "cubic-bezier(.2,.75,.3,1)",
						},
					)
				: undefined;
		last.current = { height, width, text, loading, ...(motion && { motion }) };
	});
	return button;
}

function Node({
	visits,
	step,
	steps,
	selected,
	open,
	logs,
	loading,
	status,
	sources,
	focus,
}: {
	visits: readonly Visit[];
	step: Step;
	steps: readonly Step[];
	selected: boolean;
	open: () => void;
	logs: Row[];
	loading: boolean;
	status: string;
	sources: string[] | undefined;
	focus: string | undefined;
}) {
	const { t } = useUiMessages();
	const ja = t("locale") === "ja";
	const button = useCardHeight(focus, loading);
	const done = ["passed", "integrated", "done"].includes(status);
	const label = sources
		? t("awaitingIntegration")
		: status === "approval"
			? t("approvalNeeded")
			: status === "checking"
				? ja
					? "QC 実行中"
					: "QC running"
				: t("status", status);
	const running = step.active && (status === "running" || status === "checking");
	const focused = focus === step.id;
	const description = focused && focusedDescription(step, ja);
	const next = focused ? steps.filter((s) => s.dependsOn.includes(step.id)) : [];
	const related = useId();
	const needs = focused ? steps.filter((s) => step.dependsOn.includes(s.id)) : [];
	const number = (s: Step) => String(steps.indexOf(s) + 1).padStart(2, "0");
	const names = (linked: Step[]) => linked.map((s) => `${number(s)} ${stepName(s, ja)}`).join(" · ");
	return (
		<div
			data-mm-step={step.id}
			inert={!!focus && focus !== step.id}
			data-status={step.status}
			data-state={status}
			className={styles.step}
		>
			<button
				ref={button}
				type="button"
				aria-haspopup="dialog"
				aria-describedby={!needs.length && step.dependsOn.length ? related : undefined}
				aria-expanded={selected}
				onClick={open}
				className={styles.open}
			>
				<span className={styles.line}>
					<span className={styles.identity}>
						<span className={styles.ordinal}>{number(step)}</span>
						{t("status", step.role)}
					</span>
					<span className={styles.badge}>
						{done ? <TaskAltIcon /> : status === "blocked" ? <LockIcon /> : <span className={styles.dot} />}
						{label}
					</span>
				</span>
				<strong>{stepName(step, ja)}</strong>
				{sources && (
					<span className={styles.brief}>
						{t("integrationFrom")} · {prerequisiteNames({ ...step, dependsOn: sources }, steps, ja)}
					</span>
				)}
				{!focused && step.brief && (
					<span className={styles.brief} title={step.brief}>
						{step.brief}
					</span>
				)}
				<AgentTrail visits={visits} ja={ja} detailed={focused} />
				{logs.map((r) => (
					<CardLog key={r.runId} row={r} multiple={logs.length > 1 || r.seat !== step.role} />
				))}
				{!!running && !logs.length && (
					<span className={styles.muted}>{ja ? "実行状況を確認中…" : "Checking activity…"}</span>
				)}
				{description && <span className={styles.brief}>{description}</span>}
				{(needs.length > 0 || next.length > 0) && (
					<span className={styles.connections}>
						{needs.length > 0 && (
							<span>
								<b>{t("needs")}</b> {names(needs)}
							</span>
						)}
						{next.length > 0 && (
							<span>
								<b>{ja ? "後続の工程" : "Next"}</b> {names(next)}
							</span>
						)}
					</span>
				)}
				<span className={styles.line}>
					<span className={styles.meta} data-mm-step-meta="">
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
							<span>
								{ja
									? `前提 ${step.dependsOn.length}件`
									: step.dependsOn.length === 1
										? "1 prerequisite"
										: `${step.dependsOn.length} prerequisites`}
							</span>
						)}
					</span>
					<ChevronRightIcon />
				</span>
			</button>
			{!needs.length && step.dependsOn.length > 0 && (
				<span hidden id={related}>
					{t("needs")} · {prerequisiteNames(step, steps, ja)}
				</span>
			)}
		</div>
	);
}

type Edge = { key: string; d: string; from: string; to: string };
type Bounds = { x: number; y: number; width: number; height: number; row: number };
type Layout = ReturnType<typeof connections>;

// Return the attachment in cross-axis, flow-axis order for either direction.
function port(card: Bounds, across: boolean, side: -1 | 1) {
	return across ? [card.y, card.x + (side * card.width) / 2] : [card.x, card.y + (side * card.height) / 2];
}

// Grid items stretch to the same top within each visual row. A wide level can
// wrap across several rows, so route edges around those extra rows too.
function connections(board: HTMLElement, rows: Step[][], topology: string) {
	const box = board.getBoundingClientRect();
	const layout = window.getComputedStyle(board);
	const across = layout.display === "flex" && layout.flexDirection === "row";
	// Measure in local coordinates to avoid feeding zoom back into the wire paths.
	const width = Number.parseFloat(layout.width) || box.width;
	const scale = box.width / width || 1;
	const height = box.height / scale;
	const span = across ? height : width;
	const bounds = new Map<string, Bounds>();
	const rowTops = new Map<number, number>();
	for (const node of board.querySelectorAll<HTMLElement>("[data-mm-step]")) {
		const id = node.dataset.mmStep;
		if (!id) continue;
		const r = node.getBoundingClientRect();
		const axis = across ? r.left : r.top;
		const row = rowTops.get(axis) ?? rowTops.size;
		rowTops.set(axis, row);
		bounds.set(id, {
			x: (r.left - box.left + r.width / 2) / scale,
			y: (r.top - box.top + r.height / 2) / scale,
			width: r.width / scale,
			height: r.height / scale,
			row,
		});
	}
	const lines: Edge[] = [];
	for (const step of rows.flat()) {
		const end = bounds.get(step.id);
		if (!end) continue;
		for (const id of step.dependsOn) {
			const start = bounds.get(id);
			if (!start) continue;
			const [a, b] = port(start, across, 1);
			const [x, y] = port(end, across, -1);
			if (b >= y) continue;
			const middle = (b + y) / 2;
			const lane = a + x < span ? 8 : span - 8;
			const d = across
				? end.row === start.row + 1
					? `M ${b} ${a} C ${middle} ${a} ${middle} ${x} ${y} ${x}`
					: `M ${b} ${a} h 6 V ${lane} H ${y - 6} V ${x} H ${y}`
				: end.row === start.row + 1
					? `M ${a} ${b} C ${a} ${middle} ${x} ${middle} ${x} ${y}`
					: `M ${a} ${b} v 5 H ${lane} V ${y - 5} H ${x} V ${y}`;
			lines.push({ key: JSON.stringify([id, step.id]), d, from: id, to: step.id });
		}
	}
	return { lines, across, bounds, topology, width, height };
}

// Keep a growing wire attached to its prerequisite even while it moves.
function reveal(from: string, before: Layout, after: Layout) {
	const old = before.bounds.get(from);
	const next = after.bounds.get(from);
	let transform = "none";
	if (old && next) {
		const [a, b] = port(old, before.across, 1);
		const [x, y] = port(next, after.across, 1);
		const [dx, dy] = after.across ? [b - y, a - x] : [a - x, b - y];
		transform = `translate(${dx}px, ${dy}px)`;
	}
	return [
		{ strokeDasharray: "1", strokeDashoffset: 1, transform },
		{ strokeDasharray: "1", strokeDashoffset: 0, transform: "none" },
	];
}

function animateChanges(board: HTMLElement, before: Layout, after: Layout) {
	if (!board.animate || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
	const animations: Animation[] = [];
	const timing = { duration: 300, easing: "cubic-bezier(0.2, 0.75, 0.25, 1)" };
	// Transform the button inside each measured wrapper. Neither a resize nor
	// a live activity update will read an in-flight position as the new layout.
	for (const card of board.querySelectorAll<HTMLButtonElement>("[data-mm-step] > button")) {
		const id = card.parentElement?.dataset.mmStep;
		if (!id || id === board.parentElement?.dataset.focus) continue;
		const a = before.bounds.get(id);
		const b = after.bounds.get(id);
		if (!b?.width || !b.height) continue;
		if (!a) {
			animations.push(
				card.animate(
					[
						{ opacity: 0, transform: "scale(0.9)" },
						{ opacity: 1, transform: "none" },
					],
					{ ...timing, delay: 55, fill: "backwards" },
				),
			);
		} else if (a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height) {
			const transform = `translate(${a.x - b.x}px, ${a.y - b.y}px) scale(${a.width / b.width}, ${a.height / b.height})`;
			animations.push(card.animate([{ transform }, { transform: "none" }], timing));
		}
	}
	const oldPaths = new Map(before.lines.map((line) => [line.key, line.d]));
	const paths = board.querySelectorAll<SVGPathElement>("path[data-active]");
	const morph = window.CSS?.supports?.("d", 'path("M 0 0")');
	for (const [index, line] of after.lines.entries()) {
		const d = oldPaths.get(line.key);
		if (d === line.d) continue;
		// Interpolate matching route types with the cards. New links and
		// changes between a curve and a bypass draw from the prerequisite.
		// Leave the end path implicit so live log resizes can still update it.
		const frames =
			morph && d && d.includes(" C ") === line.d.includes(" C ")
				? [{ d: `path("${d}")`, offset: 0 }]
				: reveal(line.from, before, after);
		animations.push(paths[index].animate(frames, timing));
	}
	return () => {
		for (const motion of animations) motion.cancel();
	};
}

export function Dependencies({
	demo = false,
	controls,
	activity = [],
	participants = [],
	loading = false,
	approvals = [],
	steps,
	selected,
	onOpen,
}: {
	demo?: boolean;
	controls?: HTMLElement | null;
	steps: readonly Step[];
	activity?: readonly Row[];
	participants?: readonly Visit[];
	loading?: boolean;
	approvals?: readonly StepApproval[];
	selected?: string | undefined;
	onOpen: (step: Step) => void;
}) {
	const { t } = useUiMessages();
	const rows = useMemo(() => levels(steps), [steps]);
	const visits = Map.groupBy(participants, (r) => r.task);
	const byStep = Map.groupBy(activity, (r) => r.taskId);
	const board = useRef<HTMLDivElement>(null);
	const [layout, draw] = useState<Layout>();
	const waits = integrationWaits(steps, approvals, activity);
	const pending = new Set([...approvals.map((a) => a.taskId), ...waits.keys()]);
	const states = new Map(
		steps.map((step) => [step.id, nodeStatus(step, byStep.get(step.id) ?? [], pending.has(step.id), demo)]),
	);
	const order = rows.flat().map((step) => {
		const status = states.get(step.id) ?? step.status;
		return {
			id: step.id,
			dependsOn: step.dependsOn,
			active: status === "running" || status === "checking",
			finished: finished(status),
		};
	});
	const view = useGraphView(board, layout, order, t("locale") === "ja", controls);
	const previous = useRef<Layout>(undefined);
	const cancel = useRef<(() => void) | undefined>(undefined);
	useLayoutEffect(() => {
		const node = board.current;
		if (!node) return;
		const topology = JSON.stringify(rows.map((row) => row.map((step) => [step.id, step.dependsOn])));
		const update = () => draw(connections(node, rows, topology));
		update();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(update);
		observer.observe(node);
		for (const step of node.querySelectorAll("[data-mm-step]")) observer.observe(step);
		return () => observer.disconnect();
	}, [rows]);
	useLayoutEffect(() => {
		const before = previous.current;
		previous.current = layout;
		if (!board.current || !before || !layout) return;
		if (before.topology === layout.topology && before.across === layout.across) return;
		cancel.current?.();
		cancel.current = before.across === layout.across ? animateChanges(board.current, before, layout) : undefined;
	}, [layout]);
	useLayoutEffect(() => () => cancel.current?.(), []);
	return (
		<>
			{view.controls}
			<section className={styles.graph} aria-label={t("graph")} {...view.props}>
				<div
					ref={board}
					className={styles.board}
					data-mm-board=""
					style={{ "--depth": Math.max(rows.length, 1) } as React.CSSProperties}
				>
					<svg className={styles.edges} aria-hidden="true" width="100%" height="100%">
						{layout?.lines.map((p) => (
							<path key={p.key} d={p.d} pathLength={1} data-active={selected === p.from || selected === p.to} />
						))}
					</svg>
					{rows.map((row) => (
						<div key={row[0].id} className={styles.stage} data-width={Math.min(3, row.length)}>
							{row.map((step) => (
								<Node
									key={step.id}
									step={step}
									steps={steps}
									selected={step.id === selected}
									visits={visits.get(step.id) ?? []}
									logs={byStep.get(step.id) ?? []}
									loading={loading}
									status={states.get(step.id) ?? step.status}
									sources={waits.get(step.id)}
									focus={view.id}
									open={() => onOpen(step)}
								/>
							))}
						</div>
					))}
					{!steps.length && <span>{t("noTasks")}</span>}
				</div>
			</section>
		</>
	);
}
