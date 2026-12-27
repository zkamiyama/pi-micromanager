// A live target is an opaque binding to one run and session, never a role name.
import type { DagScope } from "./dag-api.ts";
import type { Outcome } from "./wire.ts";

export type NodeScope = DagScope & { taskId: string };
export type NodeAction =
	| { action: "steer" | "followUp"; target: string; text: string }
	| { action: "abort"; target: string }
	| { action: "investigate"; text: string }
	| { action: "cancel" | "rework" | "accept_pass" | "close_failed"; amendmentId: string }
	| { action: "extend" };
export type NodeRequest = NodeScope & NodeAction & { requestId: string };
export interface NodeRun {
	runId: string;
	seat: string;
	model: string;
	phase: string;
	target?: string;
	summary?: string;
	headSha?: string;
	files?: string[];
	verdict?: string;
	checks?: { verdict: string; file: string; line: number; evidence: string }[];
}
export type AttemptPick = { index: number; effort: string };
export type AttemptChange = {
	version: number;
	catalog: string;
	auto: boolean;
	implementer: AttemptPick | null;
	qc: AttemptPick | null;
};
type Profile = { provider: string; model: string; effort?: string };
type SeatPolicy = { base: Profile; effective: Profile; pending: AttemptPick | null };
export type AttemptSettings = {
	version: number;
	auto: boolean;
	canAuto: boolean;
	failures: number;
	implementer: SeatPolicy;
	qc: SeatPolicy;
};
export interface NodeInfo {
	canTune?: boolean;
	rebuild?: { direction: string; investigations: string[]; profile: string };
	description: string;
	criteria: string[];
	qcBudget: number;
	actions: NodeAction["action"][];
	runs: NodeRun[];
	activity: { kind: string; text: string; runId: string }[];
	amendment?: {
		id: string;
		status: "planning" | "armed" | "activated";
		instruction: string;
		rationale: string;
		summary: string;
	};
}
export type NodeReceipt = { requestId: string; status: "accepted" | "stale" | "failed" | "withheld" | "unconfirmed" };
export interface Incident {
	seq: number;
	at: number;
	runId: string;
	seat: string;
	kind: "error" | "stall" | "reminder";
	tool?: string;
}
export interface NodeApi {
	"node.timeline": [
		{ project: string; workflowId: string; before: string; run: string },
		{ items: Chain[]; more: boolean },
	];
	"node.errors": [NodeScope & { before: number }, Incident[]];
	"node.approveAndResume": [NodeScope, { approved: true; resume: Outcome }];
	"node.rebuild": [NodeScope & { approve: boolean }, { approved: boolean }];
	"node.attempt": [NodeScope & { change: AttemptChange | null }, AttemptSettings];
	"node.info": [NodeScope, NodeInfo];
	"node.act": [NodeRequest, NodeReceipt];
}
export interface Chain {
	id: string;
	task: string;
	run: string;
	ref: string;
	at: number;
	steps: { at: number; event: string; detail: string; parent?: number }[];
}
