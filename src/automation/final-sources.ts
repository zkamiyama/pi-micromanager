import type { TaskState, WorkflowInstance } from "../core/workflow.js";

/** Every final dependency must be satisfied. Only implementations supply Git commits. */
export function finalMergeShas(workflow: WorkflowInstance, final: TaskState): string[] {
  const shas: string[] = [];
  for (const dep of final.spec.dependsOn) {
    const source = workflow.tasks[dep.taskId];
    if (source?.spec.kind === "diagnosis" || source?.spec.kind === "synthesis") {
      if (dep.gate !== "completed" || source.status !== "done")
        throw new Error("Final integration requires completed diagnoses and synthesis");
      continue;
    }
    if (source?.spec.kind !== "implementation" || source.lastQc?.verdict !== "pass" ||
        !["passed", "integrated"].includes(source.status))
      throw new Error("Final integration source no longer has accepted QC evidence");
    shas.push(source.lastQc.headSha);
  }
  if (!shas.length) throw new Error("Final integration requires a QC-approved source");
  return shas;
}
