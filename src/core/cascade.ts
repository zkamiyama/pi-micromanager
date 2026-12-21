/** One additional tier per repeated visit. Only the host can release a stop. */
export type Cascade = {
  limit:number;
  ceiling:number;
  fingerprint:string;
  permit?:number;
  reset?:"reset-qc"|"reset-all";
  rethink?:boolean;
};
export function stage(failures:number, after:number, auditors:number):number {
  if(failures<after)return -1;
  return Math.min(failures-after,auditors+1);
}
/** Total attempts bound paid work. Only a proved consecutive streak advances
 * the advisor. A gap without a sealed non-failure is not a streak reset. */
export function cascadeReview(attempts:number, failures:number, complete:boolean, after:number, auditors:number) {
  if (!complete || failures > attempts) return "missing";
  if (attempts >= after + auditors + 1) return "owner";
  return stage(failures, after, auditors);
}

/** A comparison may narrow the task budget. Each retry needs room for QC. */
export function recoveryBudget(attempts:number, ceiling:number, comparisonLimit:number, used:number, rounds:number) {
  const remaining = Math.max(0, Math.min(ceiling, comparisonLimit) - attempts);
  return { remaining, canRetry: remaining > 0 && used < rounds };
}

export function retryAllowed(attempts:number, c:Cascade):boolean {
  return attempts<c.ceiling && (attempts<c.limit || c.permit===attempts+1);
}

/** Advisors have no input to the verification gate. */
export function checkedVerdict(testsPassed:boolean, verdict:"pass"|"fail"|"inconclusive"){
  return testsPassed ? verdict : "fail";
}
