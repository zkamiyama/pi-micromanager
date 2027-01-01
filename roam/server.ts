// Poll only while Roam holds the owner's dashboard. Studio owns all work and performs final command validation.
import { setTimeout as delay } from "node:timers/promises";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner, Http, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { Activity, type Batch } from "./activity.ts";
import { pullNotices, pullParticipants, send, snapshot, watchActivity, work } from "./bridge.ts";
import { chatFolder, LocationLookup } from "./chat-target.ts";
import { Dashboard, type Feed } from "./contract.ts";
import { serveNotifications } from "./dag-notify.ts";
import type { HomeCards } from "./home-api.ts";
import { serveInbox, syncInbox } from "./inbox-server.ts";
import { serveOrders } from "./order-server.ts";
import { mmPlugin } from "./plugin.ts";
import { approveAndResume } from "./rebuild-server.ts";
import { archiveCommand, returnIndex, routeGoal, serveRoutes } from "./return-server.ts";
import { spatialEnabled } from "./voice-config.ts";
import { serveVoices } from "./voice-server.ts";
import type { Outcome } from "./wire.ts";

export default defineFacet((host, facet) => {
	serveVoices(host);
	if (spatialEnabled)
		contribute(host, mmPlugin.id("spatial"), (self) =>
			self.contribute(Http, {
				csp: {
					"worker-src": ["'self'", "blob:"],
					"media-src": ["'self'", "blob:"],
					"script-src": ["'wasm-unsafe-eval'"],
				},
			}),
		);
	serveRoutes(host);
	serveNotifications(host);
	serveOrders(host);
	host.serve(
		LocationLookup,
		(_params, _principal, _admitted, self) => {
			const machines = self.registry(MachineConnections);
			return { folder: (origin, ctx) => chatFolder(origin, ctx, machines.value) };
		},
		{ admit: admitOwner, untraced: true },
	);
	serveInbox(facet);
	host.serve(
		Activity,
		(params, _principal, _admitted, self) => {
			const home = self.registry(ServerRuntime).value.home;
			const latest = self.writable<Batch | null>(null);
			const scope = { ...params, generation: params.generation === -1 ? null : params.generation };
			self.onLive(async ({ abortSignal: signal }) => {
				if (!signal) return;
				while (!signal.aborted) {
					try {
						await watchActivity(home, scope, signal, (batch) => latest.set(batch));
					} catch {
						/* Lost, stale or malformed streams all withdraw the preview. */
					}
					if (signal.aborted) return;
					latest.set(null);
					await delay(1200, undefined, { signal }).catch(() => {});
				}
			});
			return {
				participants: (q, ctx) => pullParticipants(home, scope, q, ctx.abortSignal),
				notices: (q, ctx) =>
					pullNotices(
						home,
						{ ...q, instance: params.instance, workflowId: params.workflowId, project: params.project },
						ctx.abortSignal,
					),
				latest: self.derive([latest], ([value]) => value),
			};
		},
		{ admit: admitOwner, untraced: true },
	);
	host.serve(
		Dashboard,
		(_params, principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime).value;
			const home = runtime.home;

			const returns = returnIndex(runtime, principal);
			const feed = self.writable<Feed>({ status: "loading" });
			let reading: Promise<void> | undefined;
			let writing = false;
			let lifetime: AbortSignal | undefined;
			let previous: string | undefined;
			const refresh = async () => {
				const value = await snapshot(home, lifetime);
				if (lifetime?.aborted) return;
				// Chord compares by identity. Do not broadcast an unchanged snapshot on every tick.
				const links = value ? await returns(value, lifetime).catch(() => []) : [];
				if (lifetime?.aborted) return;
				const next = JSON.stringify([value, links]);
				if (next === previous) return;
				previous = next;
				feed.set(
					value ? { status: "ready", snapshot: value, ...(links.length && { links }) } : { status: "offline" },
				);
			};
			self.onLive(async (ctx) => {
				lifetime = ctx.abortSignal;
				while (!lifetime?.aborted) {
					if (!writing) {
						reading = refresh();
						await reading;
						reading = undefined;
					}
					await delay(3000, undefined, { signal: lifetime }).catch(() => {});
				}
			});
			return {
				feed: self.derive([feed], ([current]) => current),
				work: async (command, ctx) => {
					const current = feed.value;
					if (
						lifetime?.aborted ||
						ctx.abortSignal?.aborted ||
						current.status !== "ready" ||
						current.snapshot.mode !== "workspace" ||
						command.instance !== current.snapshot.instance
					)
						return { ok: false as const, error: "Workspace unavailable." };
					const signal =
						lifetime && ctx.abortSignal
							? AbortSignal.any([lifetime, ctx.abortSignal])
							: (lifetime ?? ctx.abortSignal);
					if (
						command.op === "archive.save" ||
						command.op === "archive.page" ||
						command.op === "archive.failures"
					) {
						const saving = command.op === "archive.save";
						const unavailable = { ok: false as const, error: "Archive unavailable. Check the current goal." };
						if (principal.kind !== "person" || writing) return unavailable;
						if (saving) writing = true;
						try {
							await reading;
							const live = feed.value;
							if (
								!signal ||
								signal.aborted ||
								live.status !== "ready" ||
								live.snapshot.instance !== command.instance
							)
								return unavailable;
							const reply = await archiveCommand(home, command, principal.person, ctx, live.links ?? [], signal);
							if (saving && !signal.aborted) await refresh();
							return reply;
						} catch {
							return unavailable;
						} finally {
							if (saving) writing = false;
						}
					}
					if (
						(command.op === "goal.yolo" || command.op === "attempts.get" || command.op === "attempts.set") &&
						principal.kind !== "person"
					)
						return { ok: false as const, error: "Owner only." };
					if (command.op === "home.lesson") return { ok: false as const, error: "Worker only." };
					if ((command.op === "repository.set" || command.op === "repository.get") && principal.kind !== "person")
						return { ok: false as const, error: "Owner only." };
					if (command.op === "node.approveAndResume") {
						if (principal.kind !== "person" || writing)
							return { ok: false as const, error: "Owner review unavailable." };
						writing = true;
						try {
							await reading;
							return await approveAndResume(home, command, signal);
						} finally {
							writing = false;
						}
					}
					if (command.op === "goal.destination") {
						const lookup = await ctx.get(LocationLookup, {});
						let folder = "";
						try {
							folder = await lookup.folder(JSON.parse(command.payload), ctx);
						} finally {
							lookup.release();
						}
						return work(
							home,
							{ instance: command.instance, op: "goal.match", payload: JSON.stringify({ folder }) },
							signal,
						);
					}
					if (principal.kind === "person" && command.op === "home.reply") {
						if (writing) return { ok: false as const, error: "Another decision is being saved." };
						writing = true;
						try {
							await reading;
							let target: { binding: string; decision: string } | undefined;
							try {
								const { project, workflowId, id } = JSON.parse(command.payload);
								const link = current.links?.find((l) => l.project === project && l.workflowId === workflowId);
								if (link) {
									const frame = await work(
										home,
										{
											instance: command.instance,
											op: "home.cards",
											payload: JSON.stringify({ project, workflowId }),
										},
										signal,
									);
									const card =
										frame.ok && (JSON.parse(frame.value) as HomeCards).cards.find((c) => c.id === id);
									if (card) target = { binding: link.binding, decision: card.key };
								}
							} catch {
								/* The authoritative decision is still handled by Studio. */
							}
							const reply = await work(home, command, signal);
							if (target && reply.ok && JSON.parse(reply.value).status === "accepted") {
								try {
									await syncInbox(ctx, principal.person, target.binding, [], target.decision);
								} catch {
									/* Never retry an accepted decision. */
								}
							}
							return reply;
						} finally {
							writing = false;
						}
					}
					if (command.op === "goal.submit" && principal.kind === "person") {
						try {
							command = await routeGoal(command, principal.person, ctx);
						} catch {
							return { ok: false as const, error: "Invalid goal origin." };
						}
					}
					return work(home, command, signal);
				},
				send: async (command, ctx): Promise<Outcome> => {
					if (writing) return "stale";
					writing = true;
					try {
						// Finish any older read first. No pre-command snapshot can arrive after the write's refresh.
						await reading;
						const current = feed.value;
						if (lifetime?.aborted || ctx.abortSignal?.aborted || current.status !== "ready") return "denied";
						if (command.instance !== current.snapshot.instance) return "stale";
						const signal =
							lifetime && ctx.abortSignal
								? AbortSignal.any([lifetime, ctx.abortSignal])
								: (lifetime ?? ctx.abortSignal);
						const result = await send(home, command, signal);
						if (!lifetime?.aborted) await refresh();
						return result;
					} finally {
						writing = false;
					}
				},
			};
		},
		{ admit: admitOwner, untraced: true },
	);
});
