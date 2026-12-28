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
    limited.bash = "Sandbox only, no network or Git metadata";
  if (tools.has("mm_windows_stage_c")) {
    limited.mm_windows_stage_c = "Host runs the guarded CPU contract outside the sandbox. Missing wslpath here is expected. Fix prior QC defects first, pass the reproduction gate and commit, then use this tool on the final clean HEAD. Simultaneous local builds wait in a single queue. The guarded entry scripts, tests/stage_c_pixel_layout_contract.cpp, lifecycle adapter and fake backend are pinned. Do not edit them. Add separate regression tests. Do not ask the owner to supply locally obtainable logs.";
    if (state.writeTestOnly) {
      deny("mm_windows_stage_c", "Requires the witnessed failing assertion first");
      if (tools.has("mm_red")) limited.mm_red = "Test the implementation or a separate regression. Do not name pinned Stage C test sources in the reproduction. Its bytes, including paths, freeze on RED.";
    }
  }
  if (tools.has("mm_windows_stage_c_evidence"))
    limited.mm_windows_stage_c_evidence = "Read the stored build and 1/1 CPU contract for this SHA. Missing or failed evidence cannot pass QC. QC does not execute Windows or request evidence from the owner on the writer's behalf.";
  if (tools.has("mm_windows_build"))
    limited.mm_windows_build = "For requested Windows HYB evidence, use this broker after the reproduction gate and a clean local commit. The sandbox itself has no Windows. Respect the tool's review mode. Never change the pinned driver, sampler or guarded entry scripts; never invoke PT. Inspect failed evidence before making a fix. Do not retry an uncertain operation.";
  if (tools.has("mm_windows_evidence"))
    limited.mm_windows_evidence = "Read the current committed SHA's result, not historical offline trials. A build, missed target or incomplete run is not a QC verdict.";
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
