import { createHash } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { allow, callerKeyOf, constant, deny, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OwnerAccess, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine, scratchRootOf } from "@earendil-works/pi-roam/v1/server/environments";
import { snapshot, work } from "./bridge.ts";
import { CodingOrder } from "./order.ts";
import { routeGoal } from "./return-server.ts";
import type { GoalContext, Work } from "./workspace-api.ts";

export function serveOrders(host: FacetHost<PiRoamPrincipal>) {
	host.serve(
		CodingOrder,
		(_params, principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime),
				machines = self.registry(MachineConnections);
			return {
				submit: async ({ person, entry, machine, folder, conversation, text }, ctx) => {
					const stop = "No automatic launch. Use DAG in this chat to review the project and settings.";
					if (principal.kind !== "worker" || !text.trim()) return stop;
					const owner = await ctx.get(OwnerAccess, { callerKey: callerKeyOf({ kind: "person", person }) });
					if (!owner.owner.value) return stop;
					const home = runtime.value.home;
					const current = await snapshot(home, ctx.abortSignal);
					if (!current || current.mode !== "workspace" || current.truncated) return stop;
					const { instance } = current;
					const request = async (op: Work["op"], input: object) => {
						const result = await work(home, { instance, op, payload: JSON.stringify(input) }, ctx.abortSignal);
						if (!result.ok) throw Error("Workspace unavailable");
						return JSON.parse(result.value);
					};
					const { session } = principal;
					const hash = createHash("sha256")
						.update(JSON.stringify([session, conversation, person, entry]))
						.digest("hex");
					const requestId = [
						hash.slice(0, 8),
						hash.slice(8, 12),
						`4${hash.slice(13, 16)}`,
						`a${hash.slice(17, 20)}`,
						hash.slice(20, 32),
					].join("-");
					try {
						const things = await ctx.get(Things, {});
						const info = await things.answerOf(
							{ workspace: session, thing: machine, callerKey: callerKeyOf({ kind: "person", person }) },
							ctx,
						);
						if (info?.kind !== ThisDevice.name || !info.ticks.includes("use")) return stop;
						const local = await reachMachine(things, machines.value, session, machine, ctx);
						if (!local) return stop;
						const scratch = join(scratchRootOf(local), session);
						if (!folder || folder === scratch || folder.startsWith(`${scratch}/`)) return stop;
						const { project } = await request("goal.match", { folder });
						if (!project || !current.projects?.includes(project)) return stop;
						const context: GoalContext = await request("goal.context", { project });
						if (!context.autoStart) return stop;
						const { revision } = await request("knowledge.list", { project });
						const recall = await request("knowledge.preview", { project, revision, text });
						if (recall.hints.length) return stop;
						const command = await routeGoal(
							{
								instance,
								op: "goal.submit",
								payload: JSON.stringify({
									project,
									text,
									requestId,
									autoStart: true,
									homeUpdates: context.autoFollow === true,
									routing: context.routing,
									version: context.version,
									memoryDigest: recall.memoryDigest,
									replyTo: { workspace: session, session, conversation },
								}),
							},
							person,
							ctx,
						);
						if (!owner.owner.value || ctx.abortSignal?.aborted) return stop;
						const result = await work(home, command, ctx.abortSignal);
						if (result.ok) {
							let progress = JSON.parse(result.value);
							for (let i = 0; i < 105 && (progress.phase === "planning" || progress.phase === "starting"); i++) {
								await delay(1000, undefined, { signal: ctx.abortSignal });
								if (!owner.owner.value) return stop;
								progress = await request("goal.status", { requestId });
							}
							if (progress.phase === "complete" && progress.results.some((r: { started: boolean }) => r.started))
								return `Home started work in ${project}. Progress is in this conversation. The host enforces project permissions.`;
							if (progress.phase === "planning" || progress.phase === "starting")
								return "Home is still planning. Do not submit again.";
							if (progress.phase === "answer") return "No work started. Ask the owner to clarify the goal.";
						}
					} catch {}
					return "Launch status unconfirmed. Check Home before retrying.";
				},
			};
		},
		{
			admit: (_p, principal) => constant(principal.kind === "worker" ? allow({}) : deny("Session worker required")),
			untraced: true,
		},
	);
}
