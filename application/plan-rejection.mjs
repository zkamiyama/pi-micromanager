// Only errors created by a host check can carry a public rejection. Do not
// interpret provider text, error.message, stacks or arbitrary error properties.
const facts = new WeakMap();
const planWide = [
  "invalid_goal", "invalid_scope", "multiple_graphs", "invalid_step_count",
  "ambiguous_profile", "profile_conflict", "physical_missing", "verification_unavailable",
];
const stages = {
  provider: ["provider_failed"],
  model_limit: ["model_limit"],
  model_error: ["model_error", "model_timeout", "model_cancelled", "model_provider_error"],
  context: ["document_timeout", "document_failed"],
  decode: ["invalid_response"],
  validation: ["invalid_tasks", "invalid_message"],
  destination: ["wrong_destination", "unknown_project"],
  steps: [
    ...planWide, "invalid_step", "invalid_title", "invalid_requirements", "invalid_constraints",
    "invalid_non_goals", "invalid_criteria", "invalid_criterion", "invalid_dependencies",
    "invalid_resource", "invalid_lane", "profile_unavailable", "windows_unavailable",
    "reserved_criteria", "profile_separate", "physical_excluded", "windows_excluded", "profile_not_requested",
  ],
};

export function planCheck(ok, code, message, step) {
  if (ok) return;
  const error = new Error(message);
  facts.set(error, { code, ...(step !== undefined && { step }) });
  throw error;
}

// Ordinals refer to the rejected proposal, not to an admitted workflow.
export function planTask(number, validate) {
  try {
    return validate();
  } catch (error) {
    const reason = facts.get(error);
    if (reason) reason.task = number;
    throw error;
  }
}

const index = (n, max) => Number.isSafeInteger(n) && n > 0 && n <= max;
export function checkedReason(stage, code, task, step) {
  if (!Object.hasOwn(stages, stage) || !stages[stage].includes(code)) return;
  if (["steps", "destination"].includes(stage) ? !index(task, 6) : task != null) return;
  // A profile can be unavailable for the whole request or a particular step.
  if (stage !== "steps" || planWide.includes(code)) {
    if (step != null) return;
  } else if ((code !== "profile_unavailable" || step != null) && !index(step, 8)) return;
  return { code, ...(task != null && { task }), ...(step != null && { step }) };
}

export function planReason(error, stage) {
  const reason = facts.get(error);
  if (!reason) return;
  const checkpoint = stage ?? Object.keys(stages).find(k => stages[k].includes(reason.code));
  return checkedReason(checkpoint, reason.code, reason.task, reason.step);
}
