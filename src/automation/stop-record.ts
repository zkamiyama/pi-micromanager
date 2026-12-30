// The durable ledger predates structured stop reasons. Share the record
// format with the writers, including legacy prefixes. A status can also
// contain supervisor advice, an operator note or sibling settlement details.
// Never look for authorization or veto words in those free-form fields.
export const cascadeStop = (id: string) => "Cascade exhausted for "+id+". Owner review required.";
export const missingLane = (lane: string) =>
  "Missing or changed "+lane+" evidence. Investigate the original job; do not replay.";

const denied = "Implementation permission denied for ";
const integration = "Automatic dependent Git integration denied by ";
const exhausted = "Paused safely: Error: Task ";
const reconcile = "; manual reconciliation required";
const review = { for: "Paused for supervisor review of ", after: "Paused after supervisor review of " };

export const implementationDenied = (task: string) => denied + task;
export const integrationDenied = (by: "owner" | "Workflow policy") => integration + by + reconcile;
export const attemptLimit = (task: string, attempts: number) =>
  exhausted + task + " exceeded " + attempts + " implementation attempts; human review required";
export const supervisorStop = (when: keyof typeof review, task: string, advice: string) =>
  review[when] + task + ". " + advice;

type Stop = { reviewed?: string; reason?: "reconcile" | "permission" | "limit" };
export function stopRecord(status: string): Stop {
  for (const prefix of Object.values(review)) {
    if (!status.startsWith(prefix)) continue;
    const [task] = status.slice(prefix.length).split(".", 1);
    return task && /^[a-z][a-z0-9-]*$/.test(task) ? { reviewed: task } : {};
  }
  if (status.startsWith("Operator requested zero-input Run recovery: ")) return {};
  if (status.startsWith(denied)) return { reason: "permission" };
  if (status.startsWith(integration)) return { reason: "reconcile" };
  if (status.startsWith(exhausted)) {
    // Drain may append another run's missing-completion details.
    const [task, , count] = status.slice(exhausted.length).split(" ", 3);
    if (task && Number.isSafeInteger(Number(count)) && status.startsWith(attemptLimit(task, Number(count))))
      return { reason: "limit" };
  }
  const envelope = ["Paused on restart: ", "Paused safely: ", "Recovery paused safely: "]
    .find(prefix => status.startsWith(prefix));
  const fault = envelope ? status.slice(envelope.length) : status;
  const record = fault.startsWith("Error: ") ? fault.slice(7) : fault;
  // Fixed terminal signal from convergence, publication, retention, inputs
  // and checkpoints. Restart records also carry a run ID and optional phase.
  if (record === "Manual reconciliation required" || record === "Durable Run needs manual reconciliation" ||
      record.endsWith(reconcile)) return { reason: "reconcile" };
  if (record.startsWith("Run ")) {
    const [, id, ...detail] = record.split(" ");
    const reason = detail.join(" ");
    if (id && (reason === "requires manual reconciliation" ||
        (reason.startsWith("requires manual reconciliation (") && reason.endsWith(")"))))
      return { reason: "reconcile" };
  }
  return {};
}
