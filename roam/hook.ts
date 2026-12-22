// A disconnected Roam page normally retains its last hold and waits to deliver actions on reconnect.
// Withdraw the hold here and cancel queued sends so a decision needs a live, authorized view.
import { withAbortSignal } from "@earendil-works/pi-roam/v1";
import { PageConnection, useAction, useHeld, useMe, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useMemo, useRef } from "react";
import { Dashboard } from "./contract.ts";
import type { DashboardProps } from "./wire.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

const READ = ["feed"] as const;

/** Project the owner's live Roam hold to the dashboard. A lost acknowledgement is never a success. */
export function useDashboard(): DashboardProps {
	const me = useMe();
	const connection = useRegistry(PageConnection);
	const owner = me?.kind === "person" && me.owner;
	const available = owner && connection === "connected";
	const hold = useHeld(Dashboard, available ? {} : undefined, READ);
	const held = available && hold.kind === "ready" ? hold.held : undefined;
	const { run, pending } = useAction(held);
	const { overlap } = useAction(held);
	const feed = held?.data.feed;
	const sender = held?.plain.send;
	const active = useRef<{ sender: typeof sender; signal: AbortSignal } | undefined>(undefined);
	useLayoutEffect(() => {
		if (!sender) return;
		const controller = new AbortController();
		active.current = { sender, signal: controller.signal };
		return () => {
			active.current = undefined;
			controller.abort();
		};
	}, [sender]);
	const instance = feed?.status === "ready" && feed.snapshot.mode === "workspace" ? feed.snapshot.instance : undefined;
	const work = held?.plain.work;
	const call = useMemo<WorkspaceCall | undefined>(() => {
		if (!instance || !work || !sender) return undefined;
		return async (op, input) => {
			const signal = active.current?.sender === sender ? active.current.signal : undefined;
			if (!signal || signal.aborted) throw Error("Workspace disconnected.");
			const result = await overlap((ctx) =>
				work({ op, instance, payload: JSON.stringify(input) }, withAbortSignal(signal, ctx)),
			);
			if (result.kind !== "done" || signal.aborted)
				throw Error("Connection lost. Check the result before retrying.");
			if (!result.value.ok) throw Error(result.value.error);
			return JSON.parse(result.value.value);
		};
	}, [instance, work, sender, overlap]);
	return useMemo<DashboardProps>(() => {
		const status =
			!me || connection === undefined
				? "loading"
				: !owner || hold.kind === "unavailable"
					? "denied"
					: !available || hold.kind === "failed"
						? "offline"
						: (feed?.status ?? "loading");
		return {
			status,
			call,
			links: status === "ready" && feed?.status === "ready" ? feed.links : undefined,
			snapshot: status === "ready" && feed?.status === "ready" ? feed.snapshot : null,
			pending,
			send: async (command) => {
				const signal = active.current?.sender === sender ? active.current?.signal : undefined;
				if (!sender || !signal || status !== "ready" || pending) return "denied";
				const result = await run((ctx) => sender(command, withAbortSignal(signal, ctx)));
				return result.kind === "done" ? result.value : "unknown";
			},
		};
	}, [me, connection, owner, hold.kind, available, feed, pending, sender, run, call]);
}
