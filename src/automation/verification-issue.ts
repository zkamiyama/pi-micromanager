/** Public finite diagnoses only. Never copy error text, tests or paths into a model prompt. */
export class PriorRegressionChange extends Error {
  constructor(readonly priorAttempt: number) {
    super("Prior regression test changed. Owner review required.");
  }
}
const causes = new Map([
  [
    "Missing or invalid regression test",
    "Required reproduction is missing or not a regular sandbox input.",
  ],
  ["QC SHA mismatch; refuse to finalize verdict", "The inspected QC commit differs from its frozen SHA."],
  ["Uncommitted files in inspected worktree", "The verified checkout is not clean."],
  ["Git workspace has uncommitted/untracked files", "The verified checkout is not clean."],
  [
    "Sandbox command interrupted or timed out; process group terminated",
    "The sandbox check was interrupted or timed out; no terminal assertion.",
  ],
  ["Sandbox output budget exceeded", "Sandbox output limit reached; no complete result."],
  ["Quality checkpoint already frozen", "An immutable quality receipt conflicts with this result."],
  [
    "Coverage-only rework may add only the frozen test",
    "The coverage-only snapshot contains a different change.",
  ],
  ["Missing frozen quality contract or host sandbox", "The host has no matching contract or sandbox."],
]);
export function verificationFinding(error: unknown): string {
  if (
    error instanceof PriorRegressionChange &&
    Number.isSafeInteger(error.priorAttempt) &&
    error.priorAttempt > 0 &&
    error.priorAttempt <= 100
  )
    return `Frozen regression mismatch at attempt ${error.priorAttempt}. No validated reference move. Preserve the original assertions; inspect the host review, not a new approval for the current run.`;
  return (
    (error instanceof Error ? causes.get(error.message) : undefined) ??
    "Unclassified host verification error; no verified outcome."
  );
}

/** Only a sealed host receipt, never model text or a substitute for a live gate. */
export function referenceNote(verification: string | undefined, sha: string) {
  if (!verification?.startsWith("{")) return "";
  let result;
  try {
    result = JSON.parse(verification);
  } catch {
    return "";
  }
  const proof = result?.reference;
  if (!result?.passed || !proof || !/^[a-f0-9]{64}$/.test(proof.review)) return "";
  const h = proof.history;
  const note =
    "\nEarlier reproduction: a reviewed input reference moved, assertions retained and rechecked. Inspect independently.";
  if (
    h?.sha !== sha ||
    !Number.isSafeInteger(h.generation) ||
    h.generation < 1 ||
    ![h.ticket, h.manifest].every((x) => typeof x === "string" && /^[a-f0-9]{64}$/.test(x))
  )
    return note;
  return (
    note +
    " Historical Windows observation for this exact writer SHA, generation " +
    h.generation +
    ", ticket " +
    h.ticket +
    ": guarded Stage C build and stage_c_pixel_layout_contract 1/1 verified. " +
    "Not a current-generation receipt, a QC verdict, the separate C++ test execution or RQ measurements. Do not replay."
  );
}
