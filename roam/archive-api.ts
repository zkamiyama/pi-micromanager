import { arr, int, nullable, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import type { DagScope } from "./dag-api.ts";
import type { LaunchReport } from "./launch-report.ts";
import type { Origin } from "./return-link.ts";

const id = str({ min: 1, max: 128 });
const count = int({ min: 0, max: Number.MAX_SAFE_INTEGER });
const Disposition = oneOf("completed", "retired");
export type Disposition = Static<typeof Disposition>;
const Entry = obj({
	project: id,
	workflowId: id,
	revision: count,
	generation: count,
	disposition: Disposition,
	archivedAt: count,
	title: str({ max: 500 }),
	stopped: opt(id),
	reason: opt(str({ max: 500 })),
	steps: arr(
		obj({
			id,
			title: str({ max: 200 }),
			status: id,
			attempts: count,
			qcRounds: count,
			verdict: opt(id),
			runId: opt(id),
			headSha: opt(id),
			summary: opt(str({ max: 240 })),
		}),
	),
});
export const ArchivePage = obj({ entries: arr(Entry), next: nullable(obj({ project: id, before: count })) });
export type ArchivePage = Static<typeof ArchivePage>;
export type LaunchFailure = Pick<LaunchReport, "requestId" | "stage" | "reason" | "updatedAt">;
export interface ArchiveApi {
	"archive.failures": [{ origin: Origin }, LaunchFailure[]];
	"archive.save": [
		DagScope & { binding: string; id: string; disposition: Disposition },
		{ workflowId: string; disposition: Disposition; archivedAt: number },
	];
	"archive.page": [{ origin: Origin; cursor: ArchivePage["next"] }, ArchivePage];
}
