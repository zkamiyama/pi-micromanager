import { managedYolo, retryChoice } from "./local-yolo.js";
import type { WorkflowInstance } from "../core/workflow.js";
import type { AutopilotRecord } from "./ledger.js";
import type { Incident, RecoveryPlan } from "./recovery-plan.js";

export interface ArchitectReview {
  stage: "return" | "blind" | "decision";
  attemptsUsed: number;
  automaticLimit: number;
  contingency?: true;
}

// This is a narrower reply protocol, not a new authority or model call.
// In particular, missing permissions can default to allow outside Studio.
export function architectReview(r: AutopilotRecord, g: WorkflowInstance, i: Incident): ArchitectReview | undefined {
  const c = r.config, task = g.tasks[i.taskId];
  if (i.reason !== "rework" || i.role !== "architect" || i.gap || !i.failures.length ||
      !managedYolo(r,g) ||
      task?.spec.kind !== "implementation" || task.spec.systemPurpose) return;
  return { stage: i.phase ?? "decision", attemptsUsed: task.attempts,
    ...(!i.phase && c.convergenceMode==="parallel" && c.recovery?.cascade &&
      i.level===c.recovery.cascade.length && task.cascade?.limit===task.attempts+1 &&
      task.cascade.limit<c.maxAttempts && {contingency:true}),
    automaticLimit: Math.min(c.maxAttempts, task.cascade?.limit ?? c.maxAttempts) };
}

export function architectInstructions(review: ArchitectReview) {
  return [
    "Read-only Architect. Find a safe, concrete next step for a fresh writer under the unchanged contract. Return exactly one JSON object:",
    '{"action":"repair","change":"specific fix or investigation","check":"observation that can falsify it"} whenever a safe path remains.',
    ...(review.contingency ? ['Only for a safe technical repair, optionally add "ifHostFails":"continue" (reuse), "reset-qc" (fresh QC) or "reset-all" (fresh pair) if the next definite host test failure warrants one further attempt within the existing budget. Omit for uncertainty, changed requirements, safety or owner decisions. This cannot waive QC.'] : []),
    "A technical disagreement, repeated failure, incomplete test or missing evidence is work for the writer. Identify how to inspect or reproduce it. A proved unissued check is not a failed execution.",
    '{"action":"impasse","obstacle":"why no safe technical path remains","need":"smallest missing fact or decision"} only after ruling out available alternatives.',
    review.stage === "decision"
      ? "Compare the proposals if provided. Resolve objections with a repair and check if possible. Only declare impasse if none is viable; explain why. This stops for a human."
      : "You are a participant, not the final decision. An impasse is a technical objection for comparison. A concrete alternative is a repair.",
    '{"action":"block","reason":"owner","obstacle":"specific barrier","need":"minimal intervention"} for a necessary owner choice. Use reason "authority" for new access, "uncertain" for unresolved execution, or "safety" for unsafe actions. Any block always stops.',
    "Never replay an uncertain operation, weaken tests, waive independent QC or infer new authority. Output public facts only, no commands, credentials or private reasoning. Max 350 characters per text field.",
  ].join("\n");
}

export function parseArchitectReview(text: string, review: ArchitectReview): RecoveryPlan {
  const invalid = () => Error("Invalid Architect review");
  if (typeof text !== "string" || text.length > 8192) throw invalid();
  let plan: Record<string, unknown>;
  try { plan = JSON.parse(text); } catch { throw invalid(); }
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) throw invalid();
  const size = Object.keys(plan).length;
  const field = (key: string) => {
    const value = plan[key];
    if (typeof value !== "string" || !value.trim() || value.length > 350 ||
        /[\u0000-\u0008\u000b-\u001f\u007f]/u.test(value)) throw invalid();
    return value.trim();
  };
  if (plan.action === "repair" && (size === 3 || (size===4 && review.contingency && retryChoice(plan.ifHostFails))))
    return { action: "advise", ...(size===4 && retryChoice(plan.ifHostFails) && {ifHostFails:plan.ifHostFails}), advice: "Repair: " + field("change") + " Check: " + field("check") };
  if (plan.action === "block" && size === 4 &&
      typeof plan.reason === "string" && ["owner", "authority", "uncertain", "safety"].includes(plan.reason))
    return { action: "pause", advice: "Blocked (" + plan.reason + "): " + field("need") + " Cause: " + field("obstacle") };
  if (plan.action !== "impasse" || size !== 3) throw invalid();
  const issue = field("need") + " Cause: " + field("obstacle");
  // Participant receipts are scoped by phase. This advice goes only to the
  // comparison, never to a writer. Only the final technical decision can stop.
  return review.stage === "decision"
    ? { action: "pause", advice: "No repair found. Need: " + issue }
    : { action: "advise", advice: "Technical objection for comparison: " + issue };
}
