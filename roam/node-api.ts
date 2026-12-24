// A live target is an opaque binding to one run and session, never a role name.
import type { DagScope } from "./dag-api.ts";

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
export interface NodeInfo {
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
