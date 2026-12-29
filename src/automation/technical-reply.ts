import type { TaskState } from "../core/workflow.js";
import type { AgentBinding } from "../runtime/registry.js";
import { boundedInput, type Question } from "../security/clarification.js";
import type { RunReport } from "./report.js";

type Basis = Partial<Record<"criterion" | "qc", string>>;
// Return whole facts only, never an arbitrary substring picked by the model.
export function technicalBasis(task: TaskState, binding: AgentBinding, q: Question,
  previous: () => RunReport | undefined): Basis {
  const result: Basis = {};
  if (q.technical !== true || q.category !== "missing" || binding.seat !== "implementer" ||
      binding.taskId !== task.spec.id || task.spec.kind !== "implementation" || task.spec.systemPurpose ||
      task.status !== "running") return result;
  function offer(field: keyof Basis, text: unknown) {
    if (typeof text !== "string" || text.includes("[withheld]")) return;
    try { result[field] = boundedInput(text, 500); } catch { /* Never quote withheld or truncated evidence. */ }
  }
  offer("criterion", task.spec.acceptanceCriteria?.[q.criterion - 1]);
  const last = task.lastQc;
  if (last?.verdict !== "fail" || last.attempt !== task.attempts - 1) return result;
  const report = previous();
  if (report?.kind === "qc" && report.runId === last.runId && report.verdict === "fail") {
    const item = report.checks?.find(c => c.id === q.criterion && c.verdict === "fail");
    if (item) offer("qc", item.evidence);
  }
  return result;
}

export function selectTechnicalFact(raw: string, basis: Basis) {
  if (raw.length > 8192) throw Error("Oversize clarification review");
  const result = JSON.parse(raw);
  if (result?.action !== "cite") return;
  const key = result.source;
  if (Object.keys(result).length !== 2 || (key !== "criterion" && key !== "qc"))
    throw Error("Invalid technical source");
  const fact = basis[key as keyof Basis];
  if (!fact) throw Error("Unverified technical source");
  return { action: "cite" as const, advice: boundedInput(fact, 500),
    source: key === "qc" ? "Technical proxy: previous failed QC check" : "Technical proxy: current acceptance criterion" };
}
