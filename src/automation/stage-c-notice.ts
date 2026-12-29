import { boundedInput, type Question } from "../security/clarification.js";
import { digest, stageCProfile, ticketFor, type BuildKey } from "../security/windows-broker.js";
import { selectedLane } from "../core/verification-lane.js";
import { pixelTest } from "../security/stage-c.js";
import type { TaskState, WorkflowInstance } from "../core/workflow.js";
import type { AgentBinding } from "../runtime/registry.js";

// A shared preamble is not a requirement to re-run the gate on every child.
export function cpuContract(spec?: TaskState["spec"]) {
  if (!spec || spec.kind !== "implementation" || spec.systemPurpose) return;
  const lane = selectedLane(spec);
  if (lane) return lane === "stage-c" ? "required" : undefined;
  if (spec.acceptanceCriteria?.some(c => c.includes(pixelTest))) return "required";
  if (spec.title.includes(pixelTest) || spec.description?.includes(pixelTest)) return "available";
  return;
}

// A local operator can review this single capability announcement, not submit
// arbitrary text. The hash is a targeting check, not an execution credential.
const text = "Host update: Windows is intentionally outside the sandbox. The trusted CPU-only mm_windows_stage_c tool is now available here. It runs guarded Stage C and only stage_c_pixel_layout_contract. No evidence or approval is supplied by this notice. Verify the QC fixes, tests and notes before measuring the final clean commit. A later commit needs its own result. For that commit mm_windows_stage_c_evidence reads the stored receipt, exit codes and 1/1 check for independent QC. Never substitute another SHA, retry an uncertain job, or launch HYB or PT for this check.";
export function noticeDigest(key: BuildKey, revision: number, b: AgentBinding, q: Question) {
  return digest(JSON.stringify(["stage-c-availability-v1", ticketFor(key), revision,
    b.runId, b.requestId, b.workspaceId, b.sessionId, q, text]));
}

export function reviewedNotice(pin: string, key: BuildKey, g: WorkflowInstance, b: AgentBinding, q: Question) {
  const task = g.tasks[b.taskId];
  if (!task || task.status !== "running" || cpuContract(task.spec) !== "required" ||
      !task.spec.acceptanceCriteria?.[q.criterion - 1]?.includes(pixelTest) ||
      g.definition.id !== key.workflowId || b.workflowId !== key.workflowId || b.taskId !== key.taskId ||
      b.projectId !== key.projectId || b.orchestraWorkspaceId !== key.orchestraWorkspaceId ||
      key.profile !== stageCProfile || key.orchestraWorkspaceId !== "main" ||
      b.seat !== "implementer" || b.phase !== "running" || b.abortRequested || !b.sessionId ||
      !b.requestId.startsWith("auto:") || !q.id || q.category !== "access" || q.technical || q.review ||
      !q.question.includes(pixelTest) || !q.impact.includes("wslpath") ||
      q.evidence !== "read scripts/wsl_build.sh" || !/logs?|evidence|証跡/i.test(q.question) ||
      noticeDigest(key, g.revision, b, q) !== pin) return;
  return { answer: boundedInput(text), source: "Technical proxy: reviewed Stage C availability " + pin.slice(0, 16) };
}
