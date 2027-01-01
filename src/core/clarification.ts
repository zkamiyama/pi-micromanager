import type { Contest } from "./future-plan.js";

/** A clarification is data only. It cannot authorize an operation. */
export function canContinueInput(
  parked: boolean,
  answered: boolean,
  current: boolean,
  enabled: boolean,
  capacity: boolean,
) {
  return parked && answered && current && enabled && capacity;
}
export function failureRoute(
  kind: "auth" | "permission" | "transient" | "unknown",
  retries: number,
  safe: boolean,
) {
  if (kind === "auth" || kind === "permission") return "owner";
  return kind === "transient" && safe && retries < 2 ? "retry" : "review";
}
export function impact(
  tasks: Record<string, { status?: string; spec: { dependsOn?: { taskId: string }[] } }>,
  id: string,
  contests: readonly Contest[] = [],
) {
  // Every candidate must settle before the owner can redirect the original
  // edges. An unanswered alternative therefore holds the same consumers.
  const gates = new Map<string, string>();
  for (const contest of contests) {
    if (!contest.winner)
      for (const candidate of contest.candidates)
        gates.set(candidate.id, contest.target);
  }
  const children = new Map<string, string[]>();
  for (const [key, task] of Object.entries(tasks)) {
    // Old diagnosis and synthesis edges are retained in the journal.
    if (task.status !== undefined && task.status !== "blocked") continue;
    for (const { taskId } of task.spec.dependsOn ?? []) {
      const list = children.get(taskId);
      if (list) list.push(key);
      else children.set(taskId, [key]);
    }
  }
  const seen = new Set([id]);
  const visited = new Set<string>();
  for (const target of seen) {
    for (const parent of [target, gates.get(target)]) {
      if (!parent || visited.has(parent)) continue;
      visited.add(parent);
      for (const child of children.get(parent) ?? []) seen.add(child);
    }
  }
  return seen.size - 1;
}
/** Only a fresh, host-attested missing fact from a current worker is
 * eligible for extended local review. An owner decision cannot be inferred. */
export function mayDelegateInput(
  managed: boolean, live: boolean, missing: boolean, worker: boolean, distinct: boolean,
) {
  return managed && live && missing && worker && distinct;
}

/** Ordinary first-question screening; the caller also checks the separate
 * managed-owner gate before allowing a distinct follow-up. */
export function maySuggestSearch(
  access: boolean,
  reviewable: boolean,
  advised: boolean,
) {
  return !access && reviewable && advised;
}

/** A technical reply is a fact, not a decision. Older questions never acquire new authority. */
export function mayRelayFact(
  eligible: boolean,
  reviewable: boolean,
  missing: boolean,
  writer: boolean,
  sourced: boolean,
) {
  return eligible && reviewable && missing && writer && sourced;
}

/** Only an eligible missing-fact question can be private to a live review. A
 * crashed reviewer has no live lease, and a consumed claim cannot be replayed. */
export function screenBeforeHome(enabled: boolean, reviewable: boolean, missing: boolean,
  claimed: boolean, reviewing: boolean, withinAdmissionWindow: boolean) {
  return enabled && reviewable && missing && (claimed ? reviewing : withinAdmissionWindow);
}

/** Eligibility for one advisory consultation only, never permission to write. */
export function mayReviewGap(enabled:boolean, ready:boolean, first:boolean, budget:boolean,
  blocked:boolean, proved:boolean) {
  return enabled && ready && first && budget && !blocked && proved;
}

/** A negative eligibility diagnosis never grants access. */
export function mayExplainRefusal(first:boolean, eligibilityOnly:boolean, writer:boolean, live:boolean,
  refusedBeforeClaim:boolean, pixelOnly:boolean) {
  return first && eligibilityOnly && writer && live && refusedBeforeClaim && pixelOnly;
}

/** Permission to recheck a prior assertion, never a test result. */
export function mayRecheckMove(decision:boolean,review:boolean,attempt:boolean,original:boolean,moved:boolean,distinct:boolean) {
  return decision && review && attempt && original && moved && distinct;
}
