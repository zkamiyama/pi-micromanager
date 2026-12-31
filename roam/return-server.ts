// Route a verified launch, never an agent message or a project name. The
// mapping is owned by this Pi, and survives losing the launch acknowledgement.
import { createHash } from "node:crypto";
import {
	BACKGROUND_CONTEXT,
	bool,
	type Ctx,
	checkValue,
	type FacetHost,
	json,
	method,
	nul,
	obj,
	PersonId,
	type PiRoamPrincipal,
	str,
	union,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ArchivePage, type LaunchFailure } from "./archive-api.ts";
import { pullLaunches, work } from "./bridge.ts";
import { retryOffer } from "./dag-event.ts";
import type { HomeCards } from "./home-api.ts";
import { actionable } from "./inbox-policy.ts";
import { syncInbox } from "./inbox-server.ts";
import { mmPlugin } from "./plugin.ts";
import { pendingRebuild, rebuildInProgress } from "./rebuild.ts";
import { EntryRoute } from "./return-entry.ts";
import { placeReturnEntry } from "./return-entry-server.ts";
import { Origin, type ReturnLink } from "./return-link.ts";
import type { Flow, Snapshot } from "./wire.ts";
import type { Progress, Work } from "./workspace-api.ts";

const Receipt = str({ pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", max: 36 });
const Target = obj({ receipt: Receipt, person: PersonId, origin: Origin });
export const Routes = mmPlugin.local("return-routes", {
	version: 1,
	params: {},
	members: {
		recipient: method(obj({ receipt: Receipt }), union([nul(), Target])),
		delivered: method(obj({ key: str() }), bool()),
		confirm: method(obj({ key: str() })),
		reserve: method(Target, bool()),
		lookup: method(
			obj({ receipt: Receipt, person: PersonId }),
			union([nul(), obj({ origin: Origin, placed: bool() })]),
		),
		placed: method(Target),
	},
});
const Records = mmPlugin.table("origins", {
	version: 1,
	columns: { receipt: str(), person: PersonId, origin: json(Origin, { version: 1 }), placed: bool() },
	key: ["receipt"],
});
const Deliveries = mmPlugin.table("delivered-events", { version: 1, columns: { key: str() }, key: ["key"] });
export function serveRoutes(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Routes, (_params, self) => {
		const table = self.table(Records),
			sent = self.table(Deliveries);
		return {
			recipient: ({ receipt }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(table, { receipt });
					return row ? { receipt, origin: row.origin, person: row.person } : null;
				}, ctx),
			delivered: ({ key }, ctx) => self.tx(async (tx) => !!(await tx.get(sent, { key })), ctx),
			confirm: ({ key }, ctx) =>
				self.tx(async (tx) => {
					tx.put(sent, { key });
					return null;
				}, ctx),
			reserve: (target, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(table, { receipt: target.receipt });
					if (row)
						return (
							row.person === target.person &&
							row.origin.workspace === target.origin.workspace &&
							row.origin.session === target.origin.session &&
							row.origin.conversation === target.origin.conversation
						);
					tx.put(table, { ...target, placed: false });
					return true;
				}, ctx),
			lookup: ({ receipt, person }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(table, { receipt });
					return row?.person === person ? { origin: row.origin, placed: row.placed } : null;
				}, ctx),
			placed: ({ receipt, person }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(table, { receipt });
					if (row?.person === person) tx.put(table, { ...row, placed: true });
					return null;
				}, ctx),
		};
	});
}

type Caller = Ctx<PiRoamPrincipal>;
// Strip the Roam address before entering Studio's strict goal contract.
export async function routeGoal(command: Work, person: PersonId, ctx: Caller): Promise<Work> {
	const { replyTo, ...goal } = JSON.parse(command.payload);
	if (replyTo === undefined) return command;
	if ((replyTo.workspace !== "pi" || replyTo.session || replyTo.conversation) && (!goal.project || goal.allProjects))
		throw Error("Choose a project");
	const receipt = goal.requestId;
	const target = { receipt, origin: replyTo, person };
	if (
		checkValue(Target, target) ||
		((replyTo.session || replyTo.conversation) &&
			(replyTo.workspace !== replyTo.session ||
				checkValue(EntryRoute, { session: replyTo.session, conversation: replyTo.conversation, receipt })))
	)
		throw Error("Invalid origin");
	if (!(await (await ctx.get(Routes, {})).reserve(target, ctx))) throw Error("Origin changed");
	return { ...command, payload: JSON.stringify({ ...goal, chat: true }) };
}

function digest(data: string) {
	return createHash("sha256").update(data).digest("hex");
}

// An archive is private to the owner and original conversation. Do not send
// Pi addresses to Studio or accept a channel supplied by a browser.
export async function archiveCommand(
	home: string,
	command: Work,
	person: PersonId,
	ctx: Caller,
	links: readonly ReturnLink[],
	signal: AbortSignal,
) {
	const input = JSON.parse(command.payload);
	const channel = (origin: Origin) =>
		digest(JSON.stringify([person, origin.workspace, origin.session, origin.conversation]));
	if (command.op === "archive.save") {
		const { binding, ...fields } = input;
		const link = links.find(
			(l) => l.binding === binding && l.project === fields.project && l.workflowId === fields.workflowId,
		);
		if (
			!link ||
			link.attention ||
			link.rebuild ||
			link.complete !== (fields.disposition === "completed") ||
			Object.hasOwn(fields, "channel")
		)
			throw Error("Review the current goal");
		return work(home, { ...command, payload: JSON.stringify({ ...fields, channel: channel(link.origin) }) }, signal);
	}
	const { origin, cursor } = input;
	if (command.op === "archive.failures") {
		// No request selector, transcript, raw timeline or indication of other
		// conversations. A direct order can fail before a return card exists.
		if (
			Object.keys(input).length !== 1 ||
			checkValue(Origin, origin) ||
			!origin.session ||
			origin.workspace !== origin.session ||
			!origin.conversation
		)
			throw Error("Invalid launch origin");
		const routes = await ctx.get(Routes, {});
		const page = await pullLaunches(home, command.instance, undefined, signal);
		const failures: LaunchFailure[] = [];
		for (const row of page.items) {
			if (
				!row.claimed ||
				row.phase !== "failed" ||
				row.batch ||
				row.launch !== "not_recorded" ||
				row.timeline[0] !== "claimed" ||
				row.failedAt !== row.stage
			)
				continue;
			const saved = await routes.lookup({ person, receipt: row.requestId }, ctx);
			if (!saved || channel(saved.origin) !== channel(origin)) continue;
			const { requestId, stage, reason, updatedAt } = row;
			failures.push({ requestId, stage, reason, updatedAt });
			if (failures.length === 4) break;
		}
		if (signal.aborted) throw Error("Launch history unavailable");
		return { ok: true as const, value: JSON.stringify(failures) };
	}
	if (command.op !== "archive.page" || Object.keys(input).length !== 2 || checkValue(Origin, origin))
		throw Error("Invalid archive origin");
	const result = await work(
		home,
		{ ...command, payload: JSON.stringify({ channel: channel(origin), cursor }) },
		signal,
	);
	if (!result.ok) return result;
	const page: ArchivePage = JSON.parse(result.value);
	if (checkValue(ArchivePage, page) || page.entries.length > 8) throw Error("Invalid archive page");
	const routes = await ctx.get(Routes, {});
	for (const row of page.entries) {
		const receipt = row.workflowId.slice(4, -2);
		if (checkValue(Receipt, receipt)) throw Error("Invalid archive receipt");
		const saved = await routes.lookup({ person, receipt }, ctx);
		if (!saved || channel(saved.origin) !== channel(origin)) throw Error("Archive origin changed");
	}
	return result;
}

export function eventKey(receipt: string, project: string, workflow: string, identity: string) {
	return digest(JSON.stringify([receipt, project, workflow, identity]));
}

// A sleeping worker must not stall other conversations or Inbox. The durable
// submission ID is shared across timeouts, owner tabs and server restarts.
function delivery(runtime: ServerRuntime) {
	const delivering = new Set<string>();
	const posted = new Set<string>();
	return (receipt: string, person: PersonId, origin: Origin, signal?: AbortSignal, result?: string) => {
		const key = result ?? receipt;
		if (!origin.session || delivering.has(key) || posted.has(key)) return;
		const route = { session: origin.session, conversation: origin.conversation, receipt, ...(result && { result }) };
		if (checkValue(EntryRoute, route)) return;
		delivering.add(key);
		const timeout = AbortSignal.timeout(12000);
		const context = withAbortSignal(signal ? AbortSignal.any([signal, timeout]) : timeout, BACKGROUND_CONTEXT);
		void runtime.host
			.root(async (live) => {
				if (!(await placeReturnEntry(runtime, route as EntryRoute, live))) return;
				if (result) {
					posted.add(result);
					return;
				}
				await (await live.get(Routes, {})).placed({ receipt, person, origin }, live);
			}, context)
			.catch(() => {})
			.finally(() => delivering.delete(key));
	};
}

export function visibleReceipts(snapshot: Snapshot) {
	const visible = new Map<string, Flow[]>();
	for (const flow of snapshot.flows) {
		const receipt = /^wk-b([a-f0-9-]{36})-[0-5]$/.exec(flow.id)?.[1];
		if (!receipt || checkValue(Receipt, receipt)) continue;
		const group = visible.get(receipt) ?? [];
		group.push(flow);
		visible.set(receipt, group);
	}
	return visible;
}

// One index per admitted owner. A different Studio must prove the original
// receipt again, even if it exposes a workflow with the same name.
export function returnIndex(runtime: ServerRuntime, principal: PiRoamPrincipal) {
	let instance = "";
	const verified = new Map<string, Progress>();
	const cached = new Map<string, { at: number; state: string; link: ReturnLink }>();
	const place = delivery(runtime);
	return async (snapshot: Snapshot, signal?: AbortSignal): Promise<ReturnLink[]> => {
		if (principal.kind !== "person" || snapshot.mode !== "workspace") return [];
		const { person } = principal;
		if (instance !== snapshot.instance) {
			verified.clear();
			cached.clear();
			instance = snapshot.instance;
		}
		const visible = visibleReceipts(snapshot);
		for (const id of verified.keys()) if (!visible.has(id)) verified.delete(id);
		if (!visible.size) {
			cached.clear();
			return [];
		}
		const current = new Set<string>();
		const read = async (op: "goal.status" | "home.cards", input: object) => {
			const result = await work(
				runtime.home,
				{ op, instance: snapshot.instance, payload: JSON.stringify(input) },
				signal,
			);
			if (!result.ok) throw Error("No current receipt");
			return result.value;
		};
		const links: ReturnLink[] = [];
		async function projectCard(ctx: Caller, flow: Flow, receipt: string, origin: Origin, placed: boolean) {
			const { project, id: workflowId } = flow;
			const binding = digest(JSON.stringify([person, receipt, project, workflowId]));
			current.add(binding);
			const state = JSON.stringify(flow);
			const previous = cached.get(binding);
			if (
				previous &&
				previous.state === state &&
				(!previous.link.complete || previous.link.summary) &&
				Date.now() - previous.at < 15000
			) {
				links.push({ ...previous.link, placed });
				if (placed && previous.link.summary) place(receipt, person, origin, signal, binding);
				return;
			}
			const raw = await read("home.cards", { project, workflowId });
			const frame: HomeCards = JSON.parse(raw);
			if (
				signal?.aborted ||
				frame.project !== project ||
				frame.workflowId !== workflowId ||
				frame.revision !== flow.revision ||
				frame.generation !== flow.generation
			)
				return;
			const pending = frame.cards
				.filter((c) => actionable(c.kind) && !rebuildInProgress(flow, frame, c))
				.map((c) => ({ id: c.key, kind: c.kind }));
			const summary = frame.complete && frame.cards.find((c) => c.kind === "complete")?.summary;
			const proposal = pendingRebuild(frame);
			const retries = frame.cards.flatMap((card) =>
				card.taskId && retryOffer(frame, card, flow)
					? [
							{
								event: eventKey(receipt, project, workflowId, card.key),
								key: card.key,
								id: card.id,
								taskId: card.taskId,
							},
						]
					: [],
			);
			const link = {
				...(retries.length && { retries }),
				...(proposal && {
					rebuild: {
						event: eventKey(receipt, project, workflowId, proposal.key),
						key: proposal.key,
						id: proposal.id,
						taskId: proposal.taskId,
					},
				}),
				...(summary && { summary }),
				binding,
				receipt,
				origin,
				project,
				workflowId,
				placed,
				stamp: digest(raw),
				attention: pending.length,
				complete: frame.complete,
			};
			links.push(link);
			if (placed && summary) place(receipt, person, origin, signal, binding);
			if (!frame.truncated && (pending.length || previous?.link.attention !== 0))
				await syncInbox(ctx, person, binding, pending);
			cached.set(binding, { link, state, at: Date.now() });
		}
		await runtime.host.root(
			async (ctx) => {
				const routes = await ctx.get(Routes, {});
				for (const [receipt, flows] of visible) {
					if (signal?.aborted) break;
					const row = await routes.lookup({ receipt, person }, ctx);
					if (!row) continue;
					let launch = verified.get(receipt);
					if (!launch) {
						try {
							launch = JSON.parse(await read("goal.status", { requestId: receipt }));
						} catch {
							continue;
						}
						if (launch?.phase !== "complete") continue;
						verified.set(receipt, launch);
					}
					if (launch.phase !== "complete") continue;
					const destinations = flows.filter((f) =>
						launch.results.some(
							(r) => r.project === f.project && r.workflowId === f.id && (r.started || r.existing),
						),
					);
					if (!destinations.length) continue;
					if (!row.placed) place(receipt, person, row.origin, signal);
					for (const flow of destinations) {
						if (signal?.aborted) break;
						// One destination can be reconciling while a sibling needs an answer.
						// Unavailable reads never clear reminders or authorize a retry.
						try {
							await projectCard(ctx, flow, receipt, row.origin, row.placed);
						} catch {}
					}
				}
			},
			signal ? withAbortSignal(signal, BACKGROUND_CONTEXT) : BACKGROUND_CONTEXT,
			{ principal },
		);
		for (const key of cached.keys()) if (!current.has(key)) cached.delete(key);
		return links;
	};
}
