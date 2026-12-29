// The only Studio data exposed by the owner dashboard. Validate the local socket
// and the Roam remote with the same closed schemas, including at version skew.

import { arr, bool, int, lit, nullable, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import type { ReturnLink } from "./return-link.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

const id = str({ max: 512 });
const token = str({ min: 1, max: 1024 });
const count = int({ min: 0, max: Number.MAX_SAFE_INTEGER });

const Step = obj({
	id,
	title: str(),
	role: str(),
	status: str(),
	dependsOn: arr(id),
	attempts: count,
	active: opt(count),
	brief: opt(str({ max: 240 })),
	qcBudget: opt(count),
	qcEligible: opt(bool()),
	qcRounds: count,
	qc: opt(obj({ verdict: str(), headSha: str(), runId: str() })),
	description: opt(str()),
});
export type Step = Static<typeof Step>;

const Approval = obj({
	id,
	taskId: id,
	action: str(),
	target: str(),
	headSha: str(),
	runId: str(),
	rework: opt(obj({ attempt: int({ min: 2, max: Number.MAX_SAFE_INTEGER }), reason: str({ max: 750 }) })),
	token: opt(token),
});
export type Approval = Static<typeof Approval>;

const Flow = obj({
	project: id,
	id,
	title: str(),
	revision: count,
	generation: nullable(count),
	scheduling: oneOf("running", "paused", "off"),
	complete: opt(bool()),
	archive: opt(oneOf("completed", "retired")),
	canPause: bool(),
	canResume: bool(),
	steps: arr(Step),
	approvals: arr(Approval),
});
export type Flow = Static<typeof Flow>;

export const Snapshot = obj({
	version: lit(1),
	instance: id,
	mode: oneOf("demo", "standalone", "workspace"),
	projects: opt(arr(id)),
	runUsage: opt(obj({ running: count, uncertain: count, limit: int({ min: 1, max: 32 }) })),
	localModes: opt(arr(obj({ project: id, enabled: bool(), version: id }))),
	flows: arr(Flow),
	truncated: bool(),
});
export type Snapshot = Static<typeof Snapshot>;

export const Command = obj({
	instance: id,
	project: id,
	workflowId: id,
	revision: count,
	generation: nullable(count),
	action: oneOf("pause", "resume", "approve", "decline"),
	token: opt(token),
});
export type Command = Static<typeof Command>;

export const Outcome = oneOf("ok", "stale", "denied", "unknown");
export type Outcome = Static<typeof Outcome>;

export interface DashboardProps {
	links?: ReturnLink[] | undefined;
	call?: WorkspaceCall | undefined;
	status: "loading" | "denied" | "offline" | "ready";
	snapshot: Snapshot | null;
	pending: boolean;
	send: (command: Command) => Promise<Outcome>;
}
