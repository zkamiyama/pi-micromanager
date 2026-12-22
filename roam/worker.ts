// A passive Durable write appends to the exact transcript, even mid-run.
// It carries no model context, cannot steer an agent and starts no new turn.
import { allow, constant, defineFacet, deny, until } from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { codingTools } from "./order-worker.ts";
import { HomeEntry, ReturnEntry } from "./return-entry.ts";

export default defineFacet((host) => {
	codingTools(host);
	host.serve(
		ReturnEntry,
		({ session }, _principal, _admitted, self) => {
			const worker = self.registry(WorkerRuntime);
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			return {
				place: async ({ conversation, receipt, result }, ctx) => {
					const id = conversationId(conversation);
					if (
						worker.value.session !== session ||
						!Number.isSafeInteger(id) ||
						conversationKey(id) !== conversation
					)
						return false;
					const open = await until(harness, (value) => value !== undefined, ctx);
					if (!open || open.closing) return false;
					await open.ready(ctx);
					if (open.closing) return false;
					const target = await open.durable.conversation(id, ctx);
					if (!target) return false;
					const requestId = `${HomeEntry.kind}:${receipt}${result ? `:${result}` : ""}`;
					return target.commit(async (tx) => {
						const previous = await tx.submissionByRequest(id, requestId);
						if (previous) return previous.type === "write" && previous.entry !== undefined;
						if (!(await tx.conversation(id))) return false;
						const current = settings.value;
						if (!current) throw new Error("Waiting for session settings");
						if (open.closing || current.ended || current.conversations.get(conversation)?.archived) return false;
						await target.admit(tx, {
							type: "write",
							requestId,
							entry: { kind: HomeEntry.kind, data: { receipt, ...(result && { result }) } },
						});
						return true;
					}, ctx);
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("Only the server can deliver a Home card")),
			untraced: true,
		},
	);
});
