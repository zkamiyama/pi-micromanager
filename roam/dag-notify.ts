import { setTimeout as delay } from "node:timers/promises";
import {
	type Ctx,
	callerKeyOf,
	checkValue,
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { OwnerAccess, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { snapshot, work } from "./bridge.ts";
import { DagEntry, eventFacts, noticeIdentity } from "./dag-event.ts";
import type { HomeCards } from "./home-api.ts";
import { eligible } from "./notify-policy.ts";
import { mmPlugin } from "./plugin.ts";
import { EntryRoute } from "./return-entry.ts";
import { eventKey, Routes, visibleReceipts } from "./return-server.ts";
import type { Progress } from "./workspace-api.ts";

type Caller = Ctx<PiRoamPrincipal>;
async function authorized(person: Parameters<typeof callerKeyOf>[0] & { kind: "person" }, ctx: Caller) {
	return (await ctx.get(OwnerAccess, { callerKey: callerKeyOf(person) })).owner;
}
async function read(home: string, instance: string, op: "home.cards" | "goal.status", input: object, ctx: Caller) {
	const r = await work(home, { op, instance, payload: JSON.stringify(input) }, ctx.abortSignal);
	if (!r.ok) throw Error("No current receipt");
	return JSON.parse(r.value);
}
// One server pump, independent of page count. An interrupted acknowledgement
// retries the same Durable request ID in the exact original conversation.
export function serveNotifications(host: FacetHost<PiRoamPrincipal>) {
	contribute(host, mmPlugin.id("dag-notifications"), (self) => {
		const server = self.registry(ServerRuntime);
		self.onLive(async (ctx) => {
			const home = server.value.home,
				routes = await ctx.get(Routes, {});
			const settled = new Set<string>();
			while (!ctx.abortSignal?.aborted) {
				try {
					const state = await snapshot(home, ctx.abortSignal);
					if (state?.mode === "workspace") {
						const { instance } = state;
						for (const [receipt, flows] of visibleReceipts(state)) {
							if (ctx.abortSignal?.aborted) return;
							const route = await routes.recipient({ receipt }, ctx);
							if (!route) continue;
							const { origin, person } = route;
							const address = { session: origin.session, conversation: origin.conversation, receipt };
							if (!origin.session || origin.session !== origin.workspace || checkValue(EntryRoute, address))
								continue;
							const { session, conversation } = address as EntryRoute;
							for (const flow of flows) {
								const { project, id: workflowId } = flow;
								const scope = { project, workflowId };
								const key = eventKey(receipt, project, workflowId, "complete");
								if (settled.has(key)) continue;
								try {
									const frame: HomeCards = await read(home, instance, "home.cards", scope, ctx);
									if (!frame.notifyChat) {
										if (frame.complete) settled.add(key);
										continue;
									}
									if (
										!frame.cards.length ||
										frame.revision !== flow.revision ||
										frame.generation !== flow.generation
									)
										continue;
									const launch: Progress = await read(
										home,
										instance,
										"goal.status",
										{ requestId: receipt },
										ctx,
									);
									const exact =
										launch.phase === "complete" &&
										launch.results.some(
											(r) =>
												r.project === project && r.workflowId === workflowId && (r.started || r.existing),
										);
									if (!exact) continue;
									const owner = await authorized({ kind: "person", person }, ctx);
									for (const card of frame.cards) {
										if (!eventFacts(frame, card, flow)) continue;
										const identity = noticeIdentity(card, flow);
										const event =
											card.kind === "complete" ? key : eventKey(receipt, project, workflowId, identity);
										const delivered = await routes.delivered({ key: event }, ctx);
										if (delivered) {
											if (event === key) settled.add(key);
											continue;
										}
										// Never replay a notice already sent under the original shared key.
										if (identity !== card.key) {
											const key = eventKey(receipt, project, workflowId, card.key);
											if (await routes.delivered({ key }, ctx)) continue;
										}
										if (!owner.value) continue;
										const worker = await ctx.get(SessionControl, { session });
										const live: HomeCards = await read(home, instance, "home.cards", scope, ctx);
										const same =
											live.project === project &&
											live.workflowId === workflowId &&
											live.revision === frame.revision &&
											live.generation === frame.generation;
										const item = live.cards.find(
											(x) => x.id === card.id && x.kind === card.kind && x.key === card.key,
										);
										if (!item || noticeIdentity(item, flow) !== identity) continue;
										const facts = eventFacts(live, item, flow);
										if (!facts || !eligible(owner.value, exact, same, live.notifyChat === true, delivered))
											continue;
										await worker.send(
											{
												conversation,
												author: { kind: "plugin", plugin: mmPlugin.name, name: "Task Graph" },
												requestId: `dag-${event}`,
												whenBusy: "followUp",
												text: JSON.stringify(facts),
												entry: {
													kind: DagEntry.kind,
													data: { receipt, project, workflowId, event, kind: card.kind },
												},
											},
											ctx,
										);
										await routes.confirm({ key: event }, ctx);
										if (event === key) settled.add(key);
									}
								} catch {
									/* Revocation, closed conversation or changed report: no fallback. */
								}
							}
						}
					}
				} catch {
					/* Host unavailable; recover from its snapshot, not a stale queue. */
				}
				await delay(3000, undefined, { signal: ctx.abortSignal }).catch(() => {});
			}
		});
	});
}
export async function saveLesson(
	home: string,
	principal: PiRoamPrincipal,
	q: {
		conversation: string;
		receipt: string;
		workflowId: string;
		project: string;
		event: string;
		taskId: string;
		text: string;
	},
	ctx: Caller,
) {
	const { conversation, receipt, workflowId, project, event, taskId, text } = q;
	const routes = await ctx.get(Routes, {});
	const route = await routes.recipient({ receipt }, ctx);
	if (
		!route ||
		principal.kind !== "worker" ||
		route.origin.session !== principal.session ||
		route.origin.workspace !== principal.session ||
		route.origin.conversation !== conversation ||
		event !== eventKey(receipt, project, workflowId, "complete")
	)
		return false;
	const owner = await authorized({ kind: "person", person: route.person }, ctx);
	const state = await snapshot(home, ctx.abortSignal);
	if (
		!owner.value ||
		!state ||
		!visibleReceipts(state)
			.get(receipt)
			?.some((f) => f.id === workflowId && f.project === project)
	)
		return false;
	const frame: HomeCards = await read(home, state.instance, "home.cards", { project, workflowId }, ctx);
	const complete = frame.cards.find((c) => c.kind === "complete" && c.results?.some((r) => r.taskId === taskId));
	if (!complete || !frame.complete || !frame.notifyChat || !owner.value) return false;
	const r = await work(
		home,
		{
			instance: state.instance,
			op: "home.lesson",
			payload: JSON.stringify({ project, workflowId, id: complete.id, taskId, text }),
		},
		ctx.abortSignal,
	);
	return r.ok && JSON.parse(r.value).recorded === true;
}
