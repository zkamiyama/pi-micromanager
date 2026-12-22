import type { BindingPhase } from "../runtime/registry.js";
import type { AutopilotRecord } from "./ledger.js";

/** The planner runs outside the DAG. A review stop still owns its existing
 * lease. Cancellation revokes the proposal, never the need for evidence. */
export function plannerTransition(
  control: Pick<AutopilotRecord, "enabled" | "settling">,
  cancelled: boolean,
  phase: BindingPhase | undefined,
) {
  if (!control.enabled && !control.settling) return "ignore";
  if (!phase) return control.enabled && !cancelled ? "launch" : "ignore";
  if (phase === "running") return "wait";
  if (phase === "settled") return cancelled ? "archive" : "apply";
  if (phase === "sealed" && cancelled) return "ignore";
  return "reconcile";
}
