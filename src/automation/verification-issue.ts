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
    return `Frozen regression mismatch at attempt ${error.priorAttempt}. Restore the exact frozen test, including input references. Neither advice nor a new approval can replace this proof.`;
  return (
    (error instanceof Error ? causes.get(error.message) : undefined) ??
    "Unclassified host verification error; no verified outcome."
  );
}
