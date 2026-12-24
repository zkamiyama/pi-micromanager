import type { ModelProfile } from "./ledger.js";

export type AttemptSeat = "implementer" | "qc";
export interface AttemptPolicy {
  version: number;
  implementer: ModelProfile | null;
  qc: ModelProfile | null;
  auto: (ModelProfile & { levels: string[] }) | null;
}

export function nextAttempt(policy: AttemptPolicy, seat: AttemptSeat,
  base: ModelProfile, failures: number): { model: ModelProfile; after: AttemptPolicy } {
  const after = { ...policy, [seat]: null, version: policy.version + 1 };
  const manual = policy[seat];
  if (manual) return { model: manual, after };
  const auto = policy.auto;
  if (seat !== "implementer" || !auto || !failures ||
      base.provider !== auto.provider || base.model !== auto.model || base.effort !== auto.effort)
    return { model: base, after };
  const levels = auto.levels;
  const start = base.effort ? levels.indexOf(base.effort) : levels.indexOf("low");
  if (start < 0) return { model: base, after };
  const effort = levels[Math.min(start + failures, levels.length - 1)]!;
  return { model: { ...base, effort }, after };
}
