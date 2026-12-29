/** A plan describes obligations, never Windows authority. Persist them in the
 * existing frozen criteria shared by implementation, review and recovery. */
import type { TaskSpec } from "./workflow.js";

export const lanes = ["portable", "stage-c", "hyb-scg0"] as const;
export type VerificationLane = (typeof lanes)[number];
const prefix = "MM verification v1: ";
export const fullScope =
  "The full requirements and constraints hold. No out-of-scope changes or weakened checks.";
const obligations: Record<VerificationLane, string> = {
  portable: "No Windows execution or physical GPU. Do not claim a hardware result.",
  "stage-c":
    "Guarded Windows build, CPU stage_c_pixel_layout_contract 1/1 only. No renderer. Require the matching measured receipt at independent QC.",
  "hyb-scg0":
    "SCG-0 only. No PT, series substitution or warm-up. Wait on contention; lock and recheck authority, GPU and processes. PID samples ~100 ms: private <14 GiB, free >12 GiB, runtime <600 s. Kill on breach or gap >=500 ms. Log and investigate errors/unknowns; never replay. Require normal exit, saved raw telemetry, outputs and independent QC on this SHA before use.",
};
// Keep all six user criteria and the existing seven-item QC limit.
export function verificationCriteria(lane: VerificationLane): string[] {
  return [`${prefix}${lane}. ${obligations[lane]} ${fullScope}`];
}

export function selectedLane(spec?: TaskSpec): VerificationLane | undefined {
  return spec?.kind === "implementation" && !spec.systemPurpose ? spec.verification : undefined;
}

export function validVerification(spec: TaskSpec, enrolled: boolean) {
  const lane = selectedLane(spec);
  const criteria = spec.acceptanceCriteria ?? [];
  const labels = criteria.filter((c) => c.trimStart().startsWith(prefix)).length;
  if (lane === undefined)
    return (
      spec.verification === undefined &&
      labels === 0 &&
      (!enrolled || spec.kind !== "implementation" || !!spec.systemPurpose)
    );
  return (
    lanes.includes(lane) &&
    labels === 1 &&
    verificationCriteria(lane).every((c) => criteria.includes(c)) &&
    (lane === "stage-c" || !criteria.some((c) => c.includes("stage_c_pixel_layout_contract")))
  );
}

// Call only for an enrolled project or a tagged task. An untagged follow-up
// must not inherit renderer access. Preserve the legacy CPU-only gate.
export function windowsAccess(trusted: boolean, lane: VerificationLane | undefined, cpu: boolean) {
  if (!trusted || lane === "portable") return "none";
  if (lane === "hyb-scg0" && !cpu) return "hyb";
  return cpu && (!lane || lane === "stage-c") ? "cpu" : "none";
}

// Hardware permission, a current fence, and the deadline are prerequisites
// outside this classifier. The OS probe's entire stdout must match.
export function probeDecision(observed: unknown, exclusive: boolean) {
  if (observed === "busy") return "wait";
  if (observed !== "free") return "stop";
  return exclusive ? "execute" : "lock";
}
