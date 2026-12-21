/** Pure report admission rules. See formal/ReportRouting.lean. */
export interface ReportVersion {
  revision: number;
  generation: number;
}

const natural = (n: number) => Number.isSafeInteger(n) && n >= 0;
const valid = (v: ReportVersion) =>
  natural(v?.revision) && natural(v?.generation);

/** Permissions can change while both counters stay fixed. */
export function mayReplace(
  previous: ReportVersion | undefined,
  next: ReportVersion,
): boolean {
  return (
    valid(next) &&
    (previous === undefined ||
      (valid(previous) &&
        previous.revision <= next.revision &&
        previous.generation <= next.generation))
  );
}

/** The host computes the flags from the current report and the owner's submitted choice. */
export function mayAnswer(
  current: ReportVersion,
  submitted: ReportVersion,
  sameRoute: boolean,
  sameQuestion: boolean,
  pending: boolean,
  offered: boolean,
): boolean {
  return (
    valid(current) &&
    valid(submitted) &&
    current.revision === submitted.revision &&
    current.generation === submitted.generation &&
    sameRoute === true &&
    sameQuestion === true &&
    pending === true &&
    offered === true
  );
}

/** The caller counts distinct proofs only for the selected implementation steps. */
export function mayComplete(
  selected: number,
  verified: number,
  stopped: boolean,
  blocked: boolean,
): boolean {
  return (
    natural(selected) &&
    selected > 0 &&
    selected === verified &&
    stopped === true &&
    blocked === false
  );
}
