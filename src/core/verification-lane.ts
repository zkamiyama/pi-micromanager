/** A plan names verification obligations, never execution authority. */
import type { TaskSpec } from "./workflow.js";

// Owner workspace checks use a protocol version, not a test name or an
// operator registry. Never alias them to an installed worker's frozen ID.
export type ProjectLane = "project-v1" | "project-exclusive-v1";
export type ExternalLane = ProjectLane | `${"check" | "exclusive"}-${string}-${string}`;
export type VerificationLane = "portable" | ExternalLane;

export function isProjectLane(lane: unknown): lane is ProjectLane {
  return lane === "project-v1" || lane === "project-exclusive-v1";
}

// A repository-relative, ordinary check file, never a shell command or argv.
// The host also verifies the committed blob and canonical on-disk file.
export function isProjectScript(entry: unknown): entry is string {
  return typeof entry === "string" && entry.length <= 200 &&
    /^(?:[a-zA-Z0-9_][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_][a-zA-Z0-9_.-]*\.(?:sh|mjs|py)$/.test(entry);
}

// For installed workers the entire value, including class and pin, is the profile identity.
export function isExternalLane(lane: unknown): lane is ExternalLane {
  return isProjectLane(lane) || (typeof lane === "string" && /^(?:check|exclusive)-[a-z][a-z0-9-]{0,38}-[0-9a-f]{64}$/.test(lane));
}
export function isExclusiveLane(lane: unknown): boolean {
  return lane === "project-exclusive-v1" || (isExternalLane(lane) && lane.startsWith("exclusive-"));
}
export function isVerificationLane(lane: unknown): lane is VerificationLane {
  return lane === "portable" || isExternalLane(lane);
}
export function externalAccess(trusted: boolean, lane: unknown, profiles: readonly string[]): boolean {
  return trusted === true && isExternalLane(lane) && Array.isArray(profiles) && profiles.includes(lane);
}

export const fullScope =
  "The full requirements and constraints hold. No out-of-scope changes or weakened checks.";

// Reserve the whole label family, including old versions, even inside a
// multi-line criterion. Only the exact current host criterion can satisfy it.
export function isVerificationLabel(text: string): boolean {
  return /\bMM\s+verification\b/iu.test(text);
}

// One bounded criterion leaves room for all six user criteria at QC.
export function verificationCriteria(lane: VerificationLane): string[] {
  if (!isVerificationLane(lane)) throw Error("Invalid verification lane");
  const obligation = lane === "portable"
    ? "Use portable checks only. No external execution or claims of external results."
    : isProjectLane(lane)
    ? "Run the required project check on the clean commit. " +
      (isExclusiveLane(lane) ? "Hold exclusive access and apply project watchdogs. " : "") +
      "Preserve limits and prohibitions. Never replay uncertainty. QC must inspect the script and observed output against all targets; exit zero alone is not proof."
    : "Use only this pinned profile on the committed SHA. " +
      (isExclusiveLane(lane) ? "Wait only on known contention; recheck authority and availability under lock. " : "") +
      "Stop on timeout, revocation or uncertainty; never replay. Require saved passing evidence and independent QC of the matching manifest.";
  return [`MM verification v2: ${lane}. ${obligation} ${fullScope}`];
}

export function validVerification(spec: TaskSpec, enrolled: boolean): boolean {
  const criteria = spec.acceptanceCriteria ?? [];
  if (!Array.isArray(criteria) || criteria.some(c => typeof c !== "string")) return false;
  const labels = criteria.filter(isVerificationLabel);
  const source = spec.kind === "implementation" && spec.systemPurpose === undefined;
  const lane = spec.verification;
  if (lane === undefined) return labels.length === 0 && (!enrolled || !source);
  return source && isVerificationLane(lane) && labels.length === 1 && labels[0] === verificationCriteria(lane)[0];
}

export function selectedLane(spec?: TaskSpec): VerificationLane | undefined {
  return spec && validVerification(spec, true) ? spec.verification : undefined;
}

// Permission, a current fence and the deadline are prerequisites outside this
// classifier. Only a known busy observation may repeat an admission check.
export function probeDecision(observed: unknown, exclusive: boolean) {
  if (observed === "busy") return "wait";
  if (observed !== "free") return "stop";
  return exclusive ? "execute" : "lock";
}
