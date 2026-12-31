// The post ID is the exact Home decision. The key groups successive versions
// of one question for display and drafts, never for accepting a reply.
import type { DagScope } from "./dag-api.ts";
import type { Approval } from "./wire.ts";

export type HomeScope = Pick<DagScope, "project" | "workflowId">;
export interface HomeCard {
	id: string;
	key: string;
	kind:
		| "permission"
		| "clarification"
		| "intervention"
		| "recovery"
		| "paused"
		| "review"
		| "compare"
		| "complete"
		| "exhausted";
	taskId?: string;
	title?: string;
	planner?: string;
	question: string;
	advice: string;
	status?: string;
	options: { id: string; label: string }[];
	requirements?: string;
	criteria?: string[];
	approval?: Pick<Approval, "action" | "target" | "runId" | "rework"> & { headSha?: string };
	report?: string;
	summary?: string;
	blockedCount?: number;
	results?: { taskId: string; summary: string; headSha: string }[];
}
export interface HomeCards extends DagScope {
	notifyChat?: boolean;
	localControl?: "yolo" | "siblings";
	title: string;
	enabled: boolean;
	complete: boolean;
	total: number;
	passed: number;
	running: number;
	cards: HomeCard[];
	truncated: boolean;
}
export interface HomeReply extends DagScope {
	id: string;
	choice: string;
	answer?: string;
}
export interface HomeReceipt {
	status: "accepted" | "stale" | "withheld" | "unconfirmed";
	// Older hosts can still report a content refusal. Never echo a reply.
	reason?: "length" | "format" | "sensitive";
}
export interface HomeAdviceRequest extends DagScope {
	id: string;
	requestId: string;
}
export interface HomeAsk extends HomeAdviceRequest {
	text: string;
	discussion: string[];
}
export type HomeAdvice =
	| { status: "pending" | "stale" | "withheld" | "unavailable" }
	| { status: "answered"; message: string; recommend: string };
export interface HomeApi {
	"home.cards": [HomeScope, HomeCards];
	"home.reply": [HomeReply, HomeReceipt];
	"home.ask": [HomeAsk, HomeAdvice];
	"home.advice": [HomeAdviceRequest, HomeAdvice];
}
