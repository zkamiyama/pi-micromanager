// A receipt is a correlation key, not a capability. No free-form fields from
// the provider, planner, project, error objects, or diagnostics logs cross here.
import { arr, bool, checkValue, int, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";

import { describeRejection, Rejection, validRejection } from "./launch-rejection.ts";

export const RequestId = str({
	pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
	min: 36,
	max: 36,
});
const Stage = oneOf(
	"unknown",
	"admission",
	"claimed",
	"policy",
	"context",
	"planner",
	"provider",
	"model_limit",
	"model_error",
	"decode",
	"recheck",
	"validation",
	"destination",
	"steps",
	"queue",
	"preflight",
	"admit",
	"create",
	"registered",
	"configure",
	"start",
	"existing",
	"start_ack",
	"no_work",
	"receipt",
);
const PlannerCall = obj({
	phase: oneOf("read_or_plan", "plan"),
	startedAt: int({ min: 1, max: Number.MAX_SAFE_INTEGER }),
	budgetMs: int({ min: 1, max: 3_600_000 }),
	outcome: oneOf(
		"pending",
		"document",
		"response",
		"limit",
		"provider_failed",
		"provider_error",
		"cancelled",
		"timeout",
	),
	elapsedMs: opt(int({ min: 0, max: Number.MAX_SAFE_INTEGER })),
});
const Item = obj({
	requestId: RequestId,
	claimed: bool(),
	batch: bool(),
	phase: oneOf("planning", "starting", "unknown", "failed", "answer", "review", "complete"),
	launch: oneOf("not_recorded", "no_work", "unconfirmed", "started", "existing", "partial"),
	stage: Stage,
	failedAt: opt(Stage),
	reason: opt(Rejection),
	plannerCalls: opt(arr(PlannerCall)),
	timeline: arr(Stage),
	updatedAt: opt(int({ min: 1, max: Number.MAX_SAFE_INTEGER })),
});
const Page = obj({ items: arr(Item), partial: bool() });
export type LaunchReport = Static<typeof Item> & { diagnosis?: string | undefined };
export function parseLaunches(text: string, id?: string) {
	const value: unknown = JSON.parse(text);
	if (checkValue(Page, value) !== undefined) throw Error("Invalid launch observation");
	const page = value as Static<typeof Page>;
	if (
		page.items.length > (id ? 1 : 32) ||
		new Set(page.items.map((r) => r.requestId)).size !== page.items.length ||
		page.items.some(
			(r) =>
				(id !== undefined && r.requestId !== id) ||
				r.timeline.length > 64 ||
				(r.plannerCalls &&
					(!id ||
						!r.claimed ||
						!r.timeline.includes("provider") ||
						r.plannerCalls.length < 1 ||
						r.plannerCalls.length > 5 ||
						r.plannerCalls.some(
							(c, i, calls) =>
								(c.outcome === "pending") !== (c.elapsedMs === undefined) ||
								(i > 0 && calls[i - 1]?.outcome !== "document") ||
								(c.phase === "plan" && c.outcome === "document") ||
								(i === 4 && c.phase !== "plan"),
						))) ||
				(r.timeline.length && r.timeline.at(-1) !== r.stage) ||
				(!r.claimed && (r.batch || r.stage !== "admission" || r.timeline.length > 0)) ||
				(r.launch === "no_work" && (r.phase !== "answer" || r.batch)) ||
				r.batch !== !["not_recorded", "no_work"].includes(r.launch) ||
				(r.failedAt && !r.timeline.includes(r.failedAt)) ||
				(r.reason &&
					(!r.claimed ||
						r.timeline[0] !== "claimed" ||
						r.batch ||
						r.phase !== "failed" ||
						!r.failedAt ||
						r.failedAt !== r.stage ||
						!validRejection(r.reason, r.failedAt))) ||
				(["started", "existing", "partial"].includes(r.launch) && (!r.batch || r.phase !== "complete")),
		)
	)
		throw Error("Conflicting launch observation");
	// Only locally authored text follows the checked reason across the status boundary.
	return {
		...page,
		items: page.items.map(
			(row): LaunchReport => (row.reason ? { ...row, diagnosis: describeRejection(row.reason) } : row),
		),
	};
}

export function launchNote(id: string, report?: LaunchReport) {
	const facts =
		report?.requestId === id
			? `claimed=${report.claimed}, stage=${report.stage}, firstFailure=${report.failedAt ?? "not_recorded"}, phase=${report.phase}, batch=${report.batch}, launch=${report.launch}`
			: "No verified launch observation. Outcome unknown.";
	const reason = report?.requestId === id && report.reason;
	const detail = reason && describeRejection(reason);
	const explanation = detail
		? ` [${reason.code}] ${detail}`
		: report?.requestId === id && report.phase === "failed"
			? " No rejection detail recorded."
			: "";
	return `Request ${id}: ${facts}.${explanation} This is not task completion. Use micromanager_status with requestId to inspect. Do not resubmit.`;
}
