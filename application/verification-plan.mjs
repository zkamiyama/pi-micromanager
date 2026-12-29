// Planner selects a lane, never commands, resource limits, retries or permissions.
// The short selector round-trips through the existing editable constraint field.
import { lanes } from "../dist/core/verification-lane.js";
import { planCheck } from "./plan-rejection.mjs";

export const resourceField = { type: "string", enum: [...lanes, "hyb-series"] };
export const resourceInstructions = [
  "For aspirin3d give every implementation step a resource. Use portable for source, offline tests, independent preparation and analysis; stage-c for the Windows build plus CPU pixel test only. Separate independent preparation from hardware-dependent work. Use only real prerequisite edges, never a dependency just for GPU exclusion. Keep joins behind independent QC.",
  "Only hyb-scg0 denotes the existing pinned SCG-0 comparison. Use it only when SCG-0 is explicitly requested. Requested DirectScene pair/repeat requires hyb-series (currently unavailable); never substitute SCG-0, CPU or test scaffolding for a required measurement. Never omit a requested hardware step. No physical PT. A resource choice grants no permission.",
  "The host mandates authority, waiting on known contention, exclusion and recheck, PID-bound ~100 ms samples, kill and fail on limits or a 500 ms gap, preserved evidence, independent QC, and reconciliation without automatic replay. Do not encode sleep loops, approvals or retries in a task. Leave at least 24 characters free in constraints.",
].join(" ");
const marker = "[mm-lane:";
function laneOf(step, index = 0) {
  const raw = step?.constraints;
  const match = typeof raw === "string" && /^\[mm-lane:([a-z0-9-]+)\] (\S[\s\S]*)$/u.exec(raw);
  planCheck(
    match && !match[2].includes(marker),
    "invalid_lane", "A unique reviewed verification lane is required for each aspirin3d step.", index + 1,
  );
  return match[1];
}
export function admittedLanes(steps, trusted) {
  checkCount(steps);
  return steps.map((step, i) => {
    const lane = laneOf(step, i);
    const check = (ok, code, message) => planCheck(ok, code, message, i + 1);
    check(
      lanes.includes(lane),
      lane === "hyb-series" ? "hyb_series_unavailable" : "invalid_resource",
      "Unsupported verification profile. No other renderer or earlier result may substitute.",
    );
    check(lane === "portable" || trusted === true, "windows_unavailable", "Windows execution is not available for this project.");
    check(Array.isArray(step.criteria) && step.criteria.every(c => typeof c === "string"),
      "invalid_criteria", "Expected acceptance criteria");
    check(
      !Object.hasOwn(step, "resource") &&
        !step.criteria.some((c) => c.trimStart().startsWith("MM verification v1:")),
      "reserved_criteria", "Only the host supplies verification criteria.",
    );
    check(
      lane === "stage-c" || !step.criteria.some((c) => c.includes("stage_c_pixel_layout_contract")),
      "stage_c_separate", "Separate the Stage C CPU contract from other work.",
    );
    return lane;
  });
}
function checkCount(steps) {
  planCheck(Array.isArray(steps) && steps.length > 0 && steps.length <= 8, "invalid_step_count", "Expected 1–8 steps");
}
export function resourceSteps(steps, trusted) {
  checkCount(steps);
  const normalized = steps.map((input, i) => {
    planCheck(input && typeof input === "object", "invalid_step", "Invalid work specification", i + 1);
    const { resource, constraints, ...step } = input;
    planCheck(resourceField.enum.includes(resource), "invalid_resource",
      "Expected one structured verification resource per implementation step.", i + 1);
    planCheck(typeof constraints === "string" && constraints.trim() && !constraints.includes(marker),
      "invalid_constraints", "Expected nonempty constraints without a lane marker.", i + 1);
    return { ...step, constraints: `${marker}${resource}] ${constraints.trim()}` };
  });
  admittedLanes(normalized, trusted);
  return normalized;
}
export function reviewLanes(before, after) {
  const guarded = before.some((step) => laneOf(step) !== "portable");
  planCheck(
    before.length === after.length &&
      before.every(
        (step, i) =>
          laneOf(step) === laneOf(after[i]) &&
          (!guarded || JSON.stringify(step.after) === JSON.stringify(after[i].after)),
      ),
    "invalid_lane", "Verification resources changed; review a new plan before launch.",
  );
}

// A conservative veto, not an authority parser. Check the request independently
// of the planner's rewritten goal. Never authorize an executable from text.
export function requireMeasurement(request, steps) {
  const named =
    /hyb[-_]series(?:\.py)?|DirectScene.{0,48}(?:pair|repeat|反復)|(?:pair\s*[/+]\s*repeat|同一\s*PID.{0,12}反復)/isu;
  const physical =
    /実機(?:での|で|を用いた)?(?:検証|実行|計測|測定|実測)|実機.{0,12}HYB|HYB.{0,12}(?:実測|実行|測定)|SCG[- ]?0.{0,12}(?:実測|実行|測定|比較)|(?:measure|run|benchmark|execute)\s+(?:the\s+)?(?:physical\s+)?(?:HYB|SCG[- ]?0)\b/iu;
  const cpu = /stage_c_pixel_layout_contract/i;
  const gpu = /SCG[- ]?0|HYB|GPU|実機/iu;
  const negated =
    /\b(?:do not|don['’]t|no|not|without|never|avoid|skip|forbid(?:den)?|disable[ds]?)\b|禁止|不要|なし|無効|避け|しない|せず|実行不可|やめ/iu;
  const lanes = steps.map(laneOf);
  const work = steps.map((step) => [step.title, step.requirements, ...step.criteria].join("\n"));
  const series = work.findIndex(s => named.test(s));
  planCheck(
    series === -1 && !named.test(request), "hyb_series_unavailable",
    "DirectScene HYB series is not available. Do not substitute another profile.",
    series < 0 ? undefined : series + 1,
  );
  // A negative clause may veto a lane but cannot cause a different one to
  // be admitted. Conflicting clauses therefore reject rather than downgrade.
  // Contrast starts a new directive. Keep a bare coordinated resource list
  // together: "do not run CPU and GPU" must not become a positive GPU order.
  const boundary =
    /[.。,、;；!?！？\n]|\b(?:but|however|yet)\b|ただし|一方で|\band\s+(?=(?:do not|don['’]t|never|skip|avoid|no)\b)|(?=\bwithout\b)/iu;
  for (const clause of request.split(boundary)) {
    const deny = negated.test(clause);
    if (deny && cpu.test(clause)) {
      // Only an unambiguous denial of this check can remove it. An unrelated
      // restriction or a mixed clause must not turn a named test into prose.
      planCheck(
        !gpu.test(clause) &&
          /(?:\b(?:do not|don['’]t|never|avoid|skip|no|without)\s+(?:(?:run|execute|the|test)\s+)*[`"']?stage_c_pixel_layout_contract\b|stage_c_pixel_layout_contract[`"']?\s*(?:は|を)?\s*(?:実行|検証)?(?:禁止|不要|しない|せず|なし))/iu.test(
            clause,
          ),
        "ambiguous_stage_c", "Ambiguous Stage C exclusion; keep the original measurement explicit.",
      );
    }
    if (cpu.test(clause))
      planCheck(
        lanes.includes("stage-c") === !deny,
        "stage_c_conflict", "Named Stage C obligation or restriction conflicts with the plan.",
      );
    if (deny && gpu.test(clause) && !(/\bPT\b/i.test(clause) && !/SCG[- ]?0|HYB/i.test(clause)))
      planCheck(!lanes.includes("hyb-scg0"), "physical_excluded", "Physical execution is excluded.",
        lanes.indexOf("hyb-scg0") + 1);
    if (!deny && physical.test(clause))
      planCheck(lanes.includes("hyb-scg0"), "physical_missing", "A requested measurement is absent from the plan.");
    if (deny && /windows/i.test(clause))
      planCheck(
        lanes.every((lane) => lane === "portable"),
        "windows_excluded", "Windows execution is excluded.", lanes.findIndex(lane => lane !== "portable") + 1,
      );
  }
  planCheck(
    !lanes.includes("hyb-scg0") || /\bSCG[- ]?0\b/i.test(request),
    "scg0_not_requested", "SCG-0 cannot stand in for an unspecified physical measurement.", lanes.indexOf("hyb-scg0") + 1,
  );
}
