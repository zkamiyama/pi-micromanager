import type { FacetHost, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import {
	bool,
	type Ctx,
	checkValue,
	type FacetSelf,
	Me,
	method,
	obj,
	PersonId as Person,
	type PersonId,
	PI_WORKSPACE,
	Request,
	type RequestId,
	RequestInbox,
	str,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import { NoticeInput, Reminder } from "./inbox.ts";
import { actionable, disposition } from "./inbox-policy.ts";
import { mmPlugin } from "./plugin.ts";

const key = { person: Person, binding: str({ max: 64 }), decision: str({ max: 64 }) };
const status = obj({ seen: bool(), answered: bool() });
export const Receipts = mmPlugin.local("inbox-receipts", {
	version: 1,
	params: {},
	members: {
		read: method(obj(key), status),
		mark: method(obj({ ...key, answered: bool() }), status),
	},
});
const ReadRows = mmPlugin.table("inbox-reads", {
	version: 1,
	columns: { person: Person, binding: str(), decision: str(), answered: bool() },
	key: ["person", "binding", "decision"],
});
export function serveInbox(self: FacetSelf, host: FacetHost<PiRoamPrincipal>) {
	host.serve(Receipts, (_params, local) => {
		const table = local.table(ReadRows);
		return {
			read: (target, ctx) =>
				local.tx(async (tx) => {
					const row = await tx.get(table, target);
					return { seen: !!row, answered: !!row?.answered };
				}, ctx),
			mark: ({ answered, ...target }, ctx) =>
				local.tx(async (tx) => {
					const row = await tx.get(table, target);
					const confirmed = answered || !!row?.answered;
					tx.put(table, { ...target, answered: confirmed });
					return { seen: true, answered: confirmed };
				}, ctx),
		};
	});

	serveRequestTypes(self, [Reminder]);
}

// Run as the signed-in owner. A personal reminder can be withdrawn by its
// author when Studio settles it from another surface, even after a restart.
export async function syncInbox(
	ctx: Ctx,
	person: PersonId,
	binding: string,
	pending: readonly { id: string; kind: string }[],
) {
	if (ctx.principal?.kind !== "person" || ctx.principal.person !== person) return;
	const me = (await ctx.get(Me, {})).me.value;
	if (me.kind !== "person" || !me.owner || me.person !== person) return;
	const wanted = new Map<string, NoticeInput>();
	for (const { id, kind } of pending) {
		if (!actionable(kind)) continue;
		const input: NoticeInput = {
			binding,
			decision: id,
			kind: kind === "permission" || kind === "clarification" ? kind : "intervention",
		};
		if (checkValue(NoticeInput, input)) return;
		wanted.set(id, input);
	}
	const pi = await ctx.get(Workspace, { workspace: PI_WORKSPACE });
	const inbox = await ctx.get(RequestInbox, {});
	let after: RequestId | undefined;
	do {
		const page = await inbox.page({ closed: false, limit: 100, ...(after && { after }) }, ctx);
		for (const row of page.rows) {
			if (
				row.workspace !== pi.info.value.workspace ||
				row.type !== Reminder.name ||
				!row.canWithdraw ||
				checkValue(NoticeInput, row.input)
			)
				continue;
			const input = row.input as NoticeInput;
			if (input.binding !== binding) continue;
			const active = wanted.delete(input.decision);
			if (active) continue;
			const { answered } = await (await ctx.get(Receipts, {})).read(
				{ person, binding, decision: input.decision },
				ctx,
			);
			const request = await ctx.get(Request, { request: row.request });
			if (disposition(active, answered) === "answer" && row.canAnswer)
				await withTicks(request, "respond")?.answer({ answer: {} }, ctx);
			else await withTicks(request, "ask")?.withdraw({}, ctx);
		}
		after = page.next;
	} while (after);
	if (!wanted.size) return;
	const workspace = withTicks(pi, "request");
	if (!workspace) return;
	for (const input of wanted.values()) {
		const key = `${binding}:${input.decision}`;
		const raise = (key: string) =>
			workspace.raise({ type: Reminder.name, input, key, why: "Micromanager", to: [person] }, ctx);
		let { status } = await raise(key);
		// A decision can outlive Roam's 90-day limit or become actionable
		// again. Key each renewal by its predecessor so racing tabs converge
		// and a native decline stays dismissed even after a restart.
		while (
			status !== "open" &&
			(status.kind === "expired" || (status.kind === "closed" && status.why === "withdrawn"))
		) {
			status = (await raise(`${key}:${status.request}`)).status;
		}
	}
}
