// Use board coordinates even during motion. Only a whole-graph overview
// may shrink the board. Focus enlarges the card's box and reflows its text.
import { IconButton } from "@earendil-works/elanor-react";
import { ChevronLeftIcon, ChevronRightIcon, createPortal, OpenInFullIcon } from "@earendil-works/pi-roam/v1/web";
import {
	type KeyboardEvent,
	type PointerEvent,
	type RefObject,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import styles from "./app.module.css";

type Box = { x: number; y: number; width: number; height: number };
type Geometry = { width: number; height: number; bounds: Map<string, Box> };
type GraphStep = { id: string; dependsOn: readonly string[]; active: boolean; finished: boolean };
type Position =
	| { mode: "focus"; id: string; slotHeight: number | undefined; follow?: "card" | "view" }
	| { mode: "fit" }
	| { mode: "natural" };

// Steps are in display order, prerequisites first. A snapshot can skip several
// completed steps. Prefer the shortest path, then the first card in graph order.
function followStep(id: string, steps: GraphStep[]) {
	const distances = new Map<string, number>();
	let next: string | undefined;
	let nearest = Infinity;
	let pending = false;
	for (const step of steps) {
		let distance = step.id === id ? 0 : Infinity;
		for (const parent of step.dependsOn) distance = Math.min(distance, (distances.get(parent) ?? Infinity) + 1);
		if (distance === Infinity) continue;
		distances.set(step.id, distance);
		if (!step.finished) pending = true;
		if (step.active && distance < nearest) {
			if (distance === 0) return id;
			next = step.id;
			nearest = distance;
		}
	}
	// Hold the last card across a scheduling gap, including QC on that same step.
	return next ?? (pending ? id : undefined);
}

function frameBoard(graph: HTMLElement, board: HTMLElement, layout: Geometry, focus?: Box) {
	const dashboard = graph.closest<HTMLElement>("[data-mm-dashboard]");
	const rect = graph.getBoundingClientRect();
	const top = Math.max(0, dashboard?.getBoundingClientRect().top ?? 0);
	const bottom = Math.min(window.innerHeight, dashboard?.getBoundingClientRect().bottom ?? window.innerHeight);
	const width = graph.clientWidth;
	const available = bottom - top;
	const header = rect.top + (dashboard?.scrollTop ?? 0) - top;
	const height = Math.floor(Math.max(Math.min(210, available * 0.5), available - header - 16));
	const target = focus ?? { x: layout.width / 2, y: layout.height / 2, width: layout.width, height: layout.height };
	if (width <= 0 || height <= 0 || !target.width || !target.height) return;
	const inset = focus ? Math.min(18, width * 0.02) : 0;
	const scale = Math.min(
		(width - 2 * inset) / target.width,
		(height - 2 * inset) / target.height,
		focus ? Infinity : 1,
	);
	const visible = focus ? height : Math.min(height, Math.ceil(layout.height * scale));
	graph.style.height = `${visible + 2}px`;
	graph.scrollLeft = 0;
	graph.scrollTop = 0;
	if (focus) {
		board.style.setProperty("--focus-width", `${focus.width * scale}px`);
		board.style.setProperty("--focus-height", `${focus.height * scale}px`);
	}
	const zoom = focus ? 1 : scale;
	const x = width / 2 - target.x * zoom;
	const y = visible / 2 - target.y * zoom;
	board.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
}

export function useGraphView(
	board: RefObject<HTMLDivElement | null>,
	layout: Geometry | undefined,
	steps: GraphStep[],
	ja: boolean,
	host: HTMLElement | null | undefined,
) {
	const graph = useRef<HTMLElement>(null);
	const [view, setView] = useState<Position>({ mode: "natural" });
	const active = steps.filter((step) => step.active).map((step) => step.id);
	const id = view.mode === "focus" ? view.id : undefined;
	const nextId = id && followStep(id, steps);
	const fit = () => setView({ mode: "fit" });
	const move = (delta: number) => {
		if (!active.length) return;
		setView((current) => {
			const index = current.mode === "focus" ? active.indexOf(current.id) : -1;
			const start = index < 0 ? (delta > 0 ? -1 : 0) : index;
			const id = active[(start + delta + active.length) % active.length];
			if (current.mode === "focus" && id === current.id) return current;
			// Snapshot the slot once before reflow. Feeding a transformed DOM
			// measurement back to ResizeObserver can shrink it a fraction per frame.
			return { mode: "focus", id, slotHeight: layout?.bounds.get(id)?.height };
		});
	};
	useLayoutEffect(() => {
		if (!id || nextId === id) return;
		if (!nextId) {
			setView({ mode: "fit" });
			return;
		}
		// A new step and its incoming edges may arrive together. Measure its
		// natural slot before expanding it. Leave keyboard focus in any other UI.
		const slot = layout?.bounds.get(nextId);
		if (!slot) return;
		setView({
			mode: "focus",
			id: nextId,
			slotHeight: slot.height,
			follow: graph.current?.contains(document.activeElement) ? "card" : "view",
		});
	}, [id, nextId, layout]);
	useLayoutEffect(() => {
		const el = graph.current;
		const node = board.current;
		if (!el || !node || !layout || view.mode === "natural") return;
		const update = () => frameBoard(el, node, layout, id ? layout.bounds.get(id) : undefined);
		update();
		const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : undefined;
		const dashboard = el.closest<HTMLElement>("[data-mm-dashboard]");
		if (dashboard) resize?.observe(dashboard);
		if (el.parentElement) resize?.observe(el.parentElement);
		window.addEventListener("resize", update);
		return () => {
			resize?.disconnect();
			window.removeEventListener("resize", update);
		};
	}, [board, layout, view, id]);
	useLayoutEffect(() => {
		const el = graph.current;
		if (!el || view.mode === "natural" || (view.mode === "focus" && view.follow === "view")) return;
		const parent = el.closest<HTMLElement>("[data-mm-dashboard]");
		if (parent) {
			const frame = parent.getBoundingClientRect(),
				rect = el.getBoundingClientRect();
			if (rect.top < frame.top || rect.bottom > frame.bottom) parent.scrollTop += rect.bottom - frame.bottom + 12;
		}
		if (id) {
			// Enter can open the same inspector as a tap, without scrolling
			// the unscaled card into view while its transform is moving.
			const target = el.querySelector<HTMLButtonElement>("[data-mm-step]:not([inert]) > button");
			(target ?? el).focus({ preventScroll: true });
		}
	}, [view, id]);
	const onKeyDown = (event: KeyboardEvent | globalThis.KeyboardEvent) => {
		if (
			event.defaultPrevented ||
			event.altKey ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			("nativeEvent" in event ? event.nativeEvent : event).isComposing
		)
			return;
		if ((event.target as HTMLElement).closest("input,textarea,select,[contenteditable=true]")) return;
		if (event.key === "Escape" && id) fit();
		else if (active.length && (event.key === "ArrowLeft" || event.key === "ArrowRight"))
			move(event.key === "ArrowRight" ? 1 : -1);
		else return;
		event.preventDefault();
		event.stopPropagation();
	};
	// A pointer over the board also works before the first click. Don't
	// take arrow keys away from Roam inputs, dialogs or tab navigation.
	useEffect(() => {
		const hovered = (event: globalThis.KeyboardEvent) => {
			if (event.target === document.body && graph.current?.matches(":hover")) onKeyDown(event);
		};
		document.addEventListener("keydown", hovered);
		return () => document.removeEventListener("keydown", hovered);
	});
	const start = useRef<{ x: number; y: number; pointer: number } | undefined>(undefined);
	const suppress = useRef(false);
	const onPointerDown = (event: PointerEvent) => {
		suppress.current = false;
		start.current = undefined;
		if (!active.length || !event.isPrimary || event.button !== 0) return;
		start.current = { x: event.clientX, y: event.clientY, pointer: event.pointerId };
		(event.target as Element).setPointerCapture?.(event.pointerId);
	};
	const onPointerUp = (event: PointerEvent) => {
		const origin = start.current;
		start.current = undefined;
		if (!origin || origin.pointer !== event.pointerId) return;
		const dx = event.clientX - origin.x,
			dy = event.clientY - origin.y;
		if (Math.abs(dx) < 44 || Math.abs(dx) < 1.6 * Math.abs(dy)) return;
		suppress.current = true;
		move(dx < 0 ? 1 : -1);
	};
	const label = ja ? "実行中の工程に移動" : "Focus a running step";
	const prev = ja ? "前の工程を表示（実行中のみ）" : "Previous running step";
	const next = ja ? "次の工程を表示（実行中のみ）" : "Next running step";
	const all = ja ? "全体表示" : "Fit graph";
	const buttons = (
		<div className={styles.viewButtons}>
			{active.length > 1 && (
				<IconButton
					onKeyDown={onKeyDown}
					aria-label={prev}
					title={prev}
					hierarchy="tertiary"
					data-mm-focus="previous"
					onClick={() => move(-1)}
				>
					<ChevronLeftIcon />
				</IconButton>
			)}
			{active.length > 1 && (
				<span className={styles.viewCount} aria-live="polite">
					{id && active.includes(id) ? `${active.indexOf(id) + 1} / ${active.length}` : null}
				</span>
			)}
			{!!active.length && (
				<IconButton
					onKeyDown={onKeyDown}
					aria-label={active.length === 1 ? label : next}
					title={active.length === 1 ? label : next}
					hierarchy="tertiary"
					data-mm-focus="next"
					onClick={() => move(1)}
				>
					<ChevronRightIcon />
				</IconButton>
			)}
			<IconButton
				onKeyDown={onKeyDown}
				aria-label={all}
				title={all}
				hierarchy="tertiary"
				data-mm-focus="fit"
				onClick={fit}
			>
				<OpenInFullIcon />
			</IconButton>
		</div>
	);
	return {
		id,
		controls: host ? createPortal(buttons, host) : buttons,
		props: {
			ref: graph,
			style:
				view.mode === "focus" && view.slotHeight
					? ({ "--slot-height": `${view.slotHeight}px` } as React.CSSProperties)
					: undefined,
			tabIndex: 0,
			"data-mm-graph": view.mode,
			"data-focus": id,
			"data-follow": view.mode === "focus" && view.follow ? "" : undefined,
			"data-swipe": active.length > 0,
			onKeyDown,
			onPointerDown,
			onPointerUp,
			onPointerCancel: () => {
				start.current = undefined;
			},
			onClickCapture: (event: React.MouseEvent) => {
				if (!suppress.current || !event.detail) return;
				suppress.current = false;
				event.preventDefault();
				event.stopPropagation();
			},
		},
	};
}
