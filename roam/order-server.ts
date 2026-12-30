import { createHash } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { allow, callerKeyOf, constant, deny, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OwnerAccess, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine, scratchRootOf } from "@earendil-works/pi-roam/v1/server/environments";
import { pullLaunches, snapshot, work } from "./bridge.ts";
import { codingStatus } from "./coding-status.ts";
import { ControlIndex, delegationKey, serveControls } from "./control-server.ts";
import { saveLesson } from "./dag-notify.ts";
import { launchNote } from "./launch-report.ts";
import { CodingOrder } from "./order.ts";
import { confirmedProject, consistentDestination } from "./order-intent.ts";
import { routeGoal } from "./return-server.ts";
import type { GoalContext, Work } from "./workspace-api.ts";

// Five possible 180s model calls, four 10s document reads, plus 20s.
// This only bounds observation: the host owns the claim and its outcome.
export function statusDelay(elapsedMs: number, phase: string) {
	if (phase !== "planning" && phase !== "starting") return 0;
	const left = 960_000 - elapsedMs;
	return left > 0 ? Math.min(left, elapsedMs < 15_000 ? 1000 : 3000) : 0;
}

export function serveOrders(host: FacetHost<PiRoamPrincipal>) {
	serveControls(host);
	host.serve(
		CodingOrder,
		(_params, principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime),
				machines = self.registry(MachineConnections);
			return {
				lesson: (q, ctx) => saveLesson(runtime.value.home, principal, q, ctx),
				setRepository: async ({ person, project, source }, ctx) => {
					const stop =
						"Setting unconfirmed. Check the exact local Git path and project. Do not retry automatically.";
					if (principal.kind !== "worker") return stop;
					const owner = await ctx.get(OwnerAccess, { callerKey: callerKeyOf({ kind: "person", person }) });
					if (!owner.owner.value) return stop;
					const home = runtime.value.home,
						current = await snapshot(home, ctx.abortSignal);
					if (!current || current.mode !== "workspace" || current.truncated) return stop;
					const prior = await work(
						home,
						{ instance: current.instance, op: "repository.get", payload: JSON.stringify({ project }) },
						ctx.abortSignal,
					);
					if (!prior.ok) return stop;
					const version = JSON.parse(prior.value).version;
					const result = await work(
						home,
						{
							instance: current.instance,
							op: "repository.set",
							payload: JSON.stringify({ project, source, version }),
						},
						ctx.abortSignal,
					);
					if (!result.ok) return stop;
					const saved = JSON.parse(result.value);
					return saved.project === project
						? JSON.stringify({ project, repository: saved.source, appliesTo: "new DAGs only" })
						: stop;
				},
				status: (query, ctx) => codingStatus(runtime.value.home, principal, query, ctx),
				submit: async (
					{
						person,
						entry,
						ownerUnits,
						machine,
						folder,
						conversation,
						text,
						project: named,
						mode,
						confirmed,
						requireFolder,
					},
					ctx,
				) => {
					const stop = "Unable to verify the owner or workspace. Do not resubmit.";
					if (principal.kind !== "worker" || !text.trim() || ownerUnits > text.length) return stop;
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
					let checkpoint = "destination";
					let submitted = false;
					try {
						let project = named;
						const ask =
							"Nothing launched. Destination not verified. Clarify the project only if needed. Do not repeat this request.";
						if (confirmed) {
							const separator = "\n\nReferenced work: ";
							const boundary = ownerUnits;
							if (requireFolder || !named || !text.startsWith(separator, boundary)) return ask;
							project = confirmedProject(text.slice(boundary + separator.length), current.projects ?? [], named);
							if (!project) return ask;
						}
						if (!project || requireFolder) {
							if (!machine || !folder) return ask;
							const things = await ctx.get(Things, {});
							const info = await things.answerOf(
								{ workspace: session, thing: machine, callerKey: callerKeyOf({ kind: "person", person }) },
								ctx,
							);
							if (info?.kind !== ThisDevice.name || !info.ticks.includes("use")) return ask;
							const local = await reachMachine(things, machines.value, session, machine, ctx);
							if (!local) return ask;
							const scratch = join(scratchRootOf(local), session);
							if (folder === scratch || folder.startsWith(`${scratch}/`)) return ask;
							project = (await request("goal.match", { folder })).project;
							if (requireFolder && (!named || project !== named)) return ask;
						}
						if (!project || !current.projects?.includes(project)) return ask;
						if (!consistentDestination(text.slice(0, ownerUnits), current.projects, project)) return ask;
						checkpoint = "consent";
						const context: GoalContext = await request("goal.context", { project });
						if (!context.autoStart)
							return "No launch. Automatic start is disabled by the owner. Review the plan in DAG.";
						checkpoint = "route";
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
									codingMode: mode ?? "default",
									// Only a verified, unchanged acceptance includes the proposal itself.
									intentUnits: confirmed ? text.length : ownerUnits,
									replyTo: { workspace: session, session, conversation },
								}),
							},
							person,
							ctx,
						);
						if (!owner.owner.value || ctx.abortSignal?.aborted) return stop;
						submitted = true;
						const result = await work(home, command, ctx.abortSignal);
						if (result.ok) {
							let progress = JSON.parse(result.value);
							const since = performance.now();
							for (;;) {
								const wait = statusDelay(Math.floor(performance.now() - since), progress.phase);
								if (!wait) break;
								await delay(wait, undefined, { signal: ctx.abortSignal });
								if (!owner.owner.value) return stop;
								progress = await request("goal.status", { requestId });
							}
							if (!owner.owner.value || ctx.abortSignal?.aborted) return stop;
							if (
								progress.phase === "complete" &&
								progress.results.length > 0 &&
								progress.results.every((r: { started: boolean }) => r.started)
							) {
								const yolo = mode
									? mode === "yolo"
									: current.localModes?.find((m) => m.project === project)?.enabled;
								if (
									yolo &&
									progress.results.length === 1 &&
									progress.results[0].project === project &&
									!progress.results[0].existing
								) {
									const key = delegationKey(requestId, project, progress.results[0].workflowId);
									// A project default may change while Planner works. Only a
									// stable version or a graph-specific override can enroll.
									try {
										const after = mode ? current : await snapshot(home, ctx.abortSignal);
										const version = current.localModes?.find((m) => m.project === project)?.version;
										if (
											after?.instance === current.instance &&
											!after.truncated &&
											(mode === "yolo" ||
												(version &&
													after.localModes?.some(
														(m) => m.project === project && m.enabled && m.version === version,
													))) &&
											owner.owner.value &&
											!ctx.abortSignal?.aborted
										)
											await (await ctx.get(ControlIndex, {})).claim({ key }, ctx);
									} catch {
										// Failure to enroll does not undo or repeat a confirmed launch.
									}
								}
								return `Home started work in ${project} (local YOLO: ${yolo ? "on" : "off"}). Request ${requestId}. Progress is in this conversation. The host enforces project permissions.`;
							}
							if (progress.phase === "planning" || progress.phase === "starting")
								return `Request ${requestId}: ${progress.phase}. Use micromanager_status with this requestId. Do not submit again.`;
							if (progress.phase === "answer")
								return `Request ${requestId}: Planner returned no work. Ask the owner to clarify the goal.`;
						}
					} catch {
						/* Never send the original exception to the model. */
					}
					if (!owner.owner.value || ctx.abortSignal?.aborted) return stop;
					if (!submitted) return `Submission stopped at ${checkpoint} before sending to Home. Do not resubmit.`;
					// A lost acknowledgement can hide a running graph. Only look up the
					// same receipt, whose immutable origin was just reserved by routeGoal.
					const detail = await pullLaunches(home, instance, requestId, ctx.abortSignal).catch(() => undefined);
					if (!owner.owner.value || ctx.abortSignal?.aborted) return stop;
					return launchNote(requestId, detail?.items[0]);
				},
			};
		},
		{
			admit: (_p, principal) => constant(principal.kind === "worker" ? allow({}) : deny("Session worker required")),
			untraced: true,
		},
	);
}
