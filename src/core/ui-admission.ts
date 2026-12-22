import {
  PERMISSION_ACTIONS,
  permissionDecision,
  type WorkflowPermissions,
} from "./permissions.js";

// A sparse policy may omit any action or even its default. Show exactly the
// effective decisions, including the independent production deployment gate.
export function permissionSummary(
  policy: WorkflowPermissions | undefined,
): string {
  return PERMISSION_ACTIONS.map(
    (k) => k + "　" + permissionDecision(policy, k),
  ).join("　/　");
}

/** UI admission predicates. Server-side checks still validate authority and current state. */
export function available(phase: string): boolean {
  return ["finished", "cancelled", "needs_attention"].includes(phase);
}
export function canDecide(
  selected: string,
  r: { workflowId: string; state: string },
): boolean {
  // The UI uses an empty string while no workflow is selected.
  return typeof selected === "string" && selected.trim().length > 0 &&
    selected === r.workflowId && r.state === "pending";
}
export function editTest<T extends Record<string, unknown>>(
  config: T,
  file: string,
  args: string[],
) {
  return { ...config, test: { ...(config.test as object), file, args: [...args] } };
}
