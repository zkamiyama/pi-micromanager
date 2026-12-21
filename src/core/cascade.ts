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
export function retryAllowed(attempts:number, c:Cascade):boolean {
  return attempts<c.ceiling && (attempts<c.limit || c.permit===attempts+1);
}

/** Advisors have no input to the verification gate. */
export function checkedVerdict(testsPassed:boolean, verdict:"pass"|"fail"|"inconclusive"){
  return testsPassed ? verdict : "fail";
}
