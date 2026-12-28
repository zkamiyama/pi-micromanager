import { mayRelayFact } from "../core/clarification.js";
import type { TaskState } from "../core/workflow.js";
import type { AgentBinding } from "../runtime/registry.js";
import { boundedInput, type Question } from "../security/clarification.js";
import { pixelTest } from "../security/stage-c.js";
import type { RunReport } from "./report.js";

// Only a factual tooling question can be resolved in the same turn. Never
// call a build from a question; never turn user/model prose into permission.
export function stageCReply(q: Question, first: boolean, tools: Set<string>, tried: boolean) {
  if (!mayRelayFact(q.technical === true, first, q.category === "missing",
    tools.has("mm_windows_stage_c"), tools.has("mm_windows_stage_c_evidence")) || tried) return;
  const text = q.question + " " + q.impact;
  if (!text.includes(pixelTest) || !/wslpath|Windows/i.test(text) ||
      !/evidence|logs?|receipt|証跡|実測|ログ/i.test(q.question)) return;
  return "Windows tools are outside the sandbox. This writer has mm_windows_stage_c for guarded Stage C and the CPU-only pixel test. Missing wslpath inside the sandbox is expected. Fix all local QC defects and negative tests first, complete the reproduction gate, then commit. The broker binds the final clean HEAD. Verify both exit codes and stored 1/1 evidence with mm_windows_stage_c_evidence. Not a result, approval or retry. Never launch HYB or PT for this check.";
}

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
