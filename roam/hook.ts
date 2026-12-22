// A disconnected Roam page normally retains its last hold and waits to deliver actions on reconnect.
// Withdraw the hold here and cancel queued sends so a decision needs a live, authorized view.
import { withAbortSignal } from "@earendil-works/pi-roam/v1";
import { PageConnection, useAction, useHeld, useMe, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useMemo, useRef } from "react";
import { Dashboard } from "./contract.ts";
import type { DashboardProps } from "./wire.ts";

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
			snapshot: status === "ready" && feed?.status === "ready" ? feed.snapshot : null,
			pending,
			send: async (command) => {
				const signal = active.current?.sender === sender ? active.current?.signal : undefined;
				if (!sender || !signal || status !== "ready" || pending) return "denied";
				const result = await run((ctx) => sender(command, withAbortSignal(signal, ctx)));
				return result.kind === "done" ? result.value : "unknown";
			},
		};
	}, [me, connection, owner, hold.kind, available, feed, pending, sender, run]);
}
