import {
	type Ctx,
	checkValue,
	type FacetSelf,
	Me,
	type PersonId,
	PI_WORKSPACE,
	Request,
	type RequestId,
	RequestInbox,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import { NoticeInput, Reminder } from "./inbox.ts";
import { actionable, disposition } from "./inbox-policy.ts";

export function serveInbox(self: FacetSelf) {
	serveRequestTypes(self, [Reminder]);
}

// Run as the signed-in owner. A personal reminder can be withdrawn by its
// author when Studio settles it from another surface, even after a restart.
export async function syncInbox(
	ctx: Ctx,
	person: PersonId,
	binding: string,
	pending: readonly { id: string; kind: string }[],
	accepted?: string,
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
			if (input.binding !== binding || (accepted !== undefined && accepted !== input.decision)) continue;
			const action = disposition(wanted.delete(input.decision), accepted === input.decision);
			if (action === "keep") continue;
			if (action === "answer") {
				if (row.canAnswer)
					await withTicks(await ctx.get(Request, { request: row.request }), "respond")?.answer(
						{ answer: {} },
						ctx,
					);
				continue;
			}
			await withTicks(await ctx.get(Request, { request: row.request }), "ask")?.withdraw({}, ctx);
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
