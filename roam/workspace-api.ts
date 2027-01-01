// The browser has no access to arbitrary Studio methods, URLs or credentials.
import { lit, obj, oneOf, type Static, str, union } from "@earendil-works/pi-roam/v1";
import type { ArchiveApi } from "./archive-api.ts";
import type { DagApi } from "./dag-api.ts";
import type { HomeApi } from "./home-api.ts";
import type { KnowledgeApi } from "./knowledge-api.ts";
import type { Rejection } from "./launch-rejection.ts";
import type { NodeApi } from "./node-api.ts";
import type { Origin } from "./return-link.ts";
import type { RolesApi } from "./roles-api.ts";

export interface GoalContext {
	routing: string;
	version: string;
	autoStart: boolean;
	autoFollow: boolean;
	home: string;
	planner: string;
	canCreate: boolean;
}
export type PlanStep = {
	title: string;
	requirements: string;
	constraints: string;
	nonGoals: string;
	criteria: string[];
	after: number[];
};
export type Task = { project: string; goal: string; create: boolean; steps: PlanStep[] };
export type Destination = { project: string; workflowId: string; started: boolean; existing: boolean };
export type Progress =
	| { phase: "planning" | "starting" | "unknown" }
	| { phase: "failed"; reason?: Rejection }
	| { phase: "answer"; message: string }
	| { phase: "review"; ticket: string; tasks: Task[]; message: string; updatesHome?: string }
	| { phase: "complete"; results: Destination[] };
export interface GoalInput {
	allProjects?: true;
	replyTo?: Origin;
	project: string;
	text: string;
	requestId: string;
	routing: string;
	version: string;
	autoStart: boolean;
	homeUpdates: boolean;
	memoryDigest?: string;
	query?: string;
	evidenceDigest?: string;
}
export type LocalMode = { project: string; enabled: boolean; version: string };
export type AttemptLimit = {
	project: string;
	inherited: number;
	limit: number | null;
	version: string;
	choices: { attempts: number; qcRounds: number; stop: number | null }[];
};
export type Repository = { project: string; source: string; default: boolean; version: string };
interface GoalsApi {
	"attempts.get": [{ project: string }, AttemptLimit];
	"attempts.set": [{ project: string; version: string; limit: number | null }, AttemptLimit];
	"repository.get": [{ project: string }, Repository];
	"repository.set": [{ project: string; source: string | null; version: string }, Repository];
	"goal.create": [{ project: string }, { project: string }];
	"goal.destination": [Origin, { project: string | null }];
	"goal.yolo": [LocalMode, LocalMode];
	"goal.context": [{ project: string }, GoalContext];
	"goal.submit": [GoalInput, Progress];
	"goal.status": [{ requestId: string }, Progress];
	"goal.start": [{ requestId: string; ticket: string; steps: PlanStep[][]; homeUpdates: boolean }, Progress];
}
export type WorkspaceApi = GoalsApi & ArchiveApi & HomeApi & KnowledgeApi & RolesApi & DagApi & NodeApi;
export type WorkspaceCall = <K extends keyof WorkspaceApi>(
	op: K,
	input: WorkspaceApi[K][0],
) => Promise<WorkspaceApi[K][1]>;
export const Work = obj({
	instance: str({ min: 1, max: 128 }),
	op: oneOf(
		"archive.save",
		"archive.page",
		"archive.failures",
		"goal.context",
		"goal.match",
		"attempts.get",
		"attempts.set",
		"repository.get",
		"repository.set",
		"goal.create",
		"goal.destination",
		"goal.yolo",
		"goal.submit",
		"goal.status",
		"goal.start",
		"home.lesson",
		"home.cards",
		"home.reply",
		"home.ask",
		"home.advice",
		"knowledge.list",
		"knowledge.preview",
		"knowledge.save",
		"knowledge.forget",
		"knowledge.search",
		"dag.info",
		"dag.preview",
		"dag.apply",
		"node.rebuild",
		"node.approveAndResume",
		"node.attempt",
		"node.info",
		"node.errors",
		"node.timeline",
		"node.act",
		"roles.list",
		"roles.check",
		"roles.save",
	),
	payload: str({ min: 2, max: 131072 }),
});
export type Work = Static<typeof Work>;
export const WorkReply = union([
	obj({ ok: lit(true), value: str({ max: 393216 }) }),
	obj({ ok: lit(false), error: str({ max: 400 }) }),
]);
export type WorkReply = Static<typeof WorkReply>;
