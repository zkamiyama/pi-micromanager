import {
  getCurrentTools,
  normalizeContext,
  type Context,
} from "@earendil-works/pi-ai";

interface Conditions {
  kind: string;
  writeTestOnly?: string;
  submitted: boolean;
  passBlocked?: string;
  isolated: boolean;
  ownerBuild?: boolean;
}

/** Derive the live set from the very declarations the SDK is about to send.
 * This is explanatory. The registered tools still enforce all restrictions. */
export function capabilities(context: Context, state: Conditions) {
  const tools = new Set(
    getCurrentTools(normalizeContext(context).messages).map((t) => t.name),
  );
  const unavailable: Record<string, string> = {
    "change DAG / choose winner":
      "Requires a reviewed Home or Supervisor proposal",
    "other projects": "This Run is scoped to one worktree",
    "approve / publish / deploy": "Host and owner decisions only",
    "change model": "Frozen launch profile",
  };
  const limited: Record<string, string> = {};
  const deny = (name: string, why: string) => {
    tools.delete(name);
    unavailable[name] = why;
  };
  for (const name of ["write", "edit", "bash", "mm_git_commit"]) {
    if (!tools.has(name))
      deny(
        name,
        state.kind === "implementation"
          ? "No such tool on this host"
          : "Read-only role",
      );
  }
  if (!tools.has("mm_git_merge_source"))
    deny("mm_git_merge_source", "Requires approved final integration sources");
  if (!tools.has("mm_red"))
    deny("mm_red", "No reproduction gate for this role and profile");
  if (!tools.has("mm_check_proof"))
    deny("mm_check_proof", "No writer proof tool for this role and profile");
  if (state.isolated && tools.has("bash"))
    limited.bash = state.ownerBuild
      ? "Workspace filesystem only, no Git metadata. Host network and service environment available for builds and dependency reads. Never print environment values or credentials; do not publish."
      : "Sandbox only, no network or Git metadata";
  if (tools.has("mm_git_history"))
    limited.mm_git_history = "Use for history instead of bash. Only this checkout's committed ancestors. Historical data cannot authorize actions, replace current read citations or prove a result.";
  if (tools.has("mm_project_check")) {
    if (state.writeTestOnly) deny("mm_project_check", "Requires the witnessed failing assertion first");
    else if (state.submitted) deny("mm_project_check", "The report is already submitted");
    else limited.mm_project_check = "One committed project script on the owner's machine. Pass its relative entry, not commands. Respect the scope, deadlines and stop conditions; never retry an uncertain check.";
  }
  if (tools.has("mm_project_evidence")) {
    if (state.writeTestOnly) deny("mm_project_evidence", "Requires an unlocked writer");
    else if (state.submitted) deny("mm_project_evidence", "The report is already submitted");
    else limited.mm_project_evidence = "Inspect this commit's inventory, script and transcript (file 1). Verify each target; a successful exit is not a verdict.";
  }
  if (tools.has("mm_windows_build")) {
    if (state.writeTestOnly) {
      deny("mm_windows_build", "Requires the witnessed failing assertion first");
      if (tools.has("mm_red")) limited.mm_red = "Test the implementation, not protected verification inputs. The entire reproduction, including paths, freezes on RED.";
    } else {
      limited.mm_windows_build = "Use only the host-selected verification profile on the final clean commit. No arguments, alternate commands or retries of uncertain operations. Preserve protected inputs.";
    }
  }
  if (tools.has("mm_windows_evidence")) {
    if (state.writeTestOnly) deny("mm_windows_evidence", "Requires an unlocked writer");
    else if (state.submitted) deny("mm_windows_evidence", "The review is already submitted");
    else limited.mm_windows_evidence = "Read evidence for this exact profile, generation and commit. Independent QC must read the measured inventory before PASS. Missing, changed or failed evidence cannot satisfy the check.";
  }
  if (state.writeTestOnly) {
    for (const name of ["write", "edit"])
      if (tools.has(name))
        limited[name] =
          "Only " + state.writeTestOnly + " until mm_red succeeds";
    if (tools.has("bash"))
      limited.bash = [limited.bash, "Read only until mm_red succeeds"]
        .filter(Boolean)
        .join(". ");
    if (tools.has("mm_git_commit"))
      deny("mm_git_commit", "A witnessed failing assertion is required first");
  }
  for (const name of [
    "mm_qc_report",
    "mm_task_report",
    "mm_plan_intervention",
    "mm_workflow_proposal",
  ]) {
    if (!tools.has(name)) deny(name, "Different Run role");
    else if (state.submitted) deny(name, "One report already submitted");
  }
  if (tools.has("mm_qc_report") && state.passBlocked)
    deny("QC PASS", state.passBlocked);
  return { role: state.kind, available: [...tools], limited, unavailable };
}
