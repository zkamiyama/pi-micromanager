import { verificationCriteria, fullScope } from "../dist/core/verification-lane.js";
import { newWorkflow, parseDefinition, WorkflowError } from "../dist/core/workflow.js";
import { planCheck } from "./plan-rejection.mjs";
import { validateExecutionPlan } from "../dist/automation/admission.js";
import { localPermissions } from "../dist/core/permissions.js";
import { DEFAULT_LIMITS } from "../dist/security/run-safety.js";

export function runtimeProfile({ localYolo, ...profile }) {
  return profile;
}

export function executionConfig(profile, maxConcurrentRuns) {
  return { ...workspaceSettings, ...runtimeProfile(profile), maxConcurrentRuns };
}

export function definition(goal, steps, id, profile, lanes) {
  planCheck(
    Array.isArray(steps) && steps.length > 0 && steps.length <= 8,
    "invalid_step_count", "Expected 1–8 steps",
  );
  return parseDefinition({
    id,
    title: goal.slice(0, 100),
    maxQcRounds: profile?.recovery ? profile.maxAttempts : 3,
    maxParallelByRole: {
      planner: 1,
      architect: 1,
      implementer: 32,
      reviewer: 32,
    },
    permissions: localPermissions(profile?.localYolo),
    tasks: steps.map(normalizeStep).map((step, i) => {
      const { title, after: deps } = step;
      planCheck(
        Array.isArray(deps) &&
          deps.every((n) => Number.isInteger(n) && n >= 1 && n <= i) &&
          new Set(deps).size === deps.length,
        "invalid_dependencies", "Invalid dependency", i + 1,
      );
      return {
        id: "step-" + (i + 1),
        title,
        role: "implementer",
        kind: "implementation",
        ...(lanes ? {verification: lanes[i]} : {}),
        description: [
          goal,
          title,
          step.requirements,
          "Constraints: " + step.constraints,
          "Out of scope: " + step.nonGoals,
        ].join("\n"),
        acceptanceCriteria: [
          ...step.criteria,
          ...(lanes ? verificationCriteria(lanes[i]) : [fullScope]),
        ],
        dependsOn: deps.map((n) => ({
          taskId: "step-" + n,
          gate: "qc_passed",
        })),
      };
    }),
  });
}
const workspaceSettings = {
  runtime: "durable",
  workspaces: {},
  managedWorktrees: true,
  convergenceMode: "parallel",
  maxConcurrentRuns: DEFAULT_LIMITS.maxConcurrentRuns,
  maxManagedWorktrees: 32,
};
export function preflight(def, profile) {
  validateExecutionPlan(newWorkflow(def, new Date().toISOString()), {
    ...workspaceSettings,
    ...runtimeProfile(profile),
  });
}
export function previewSteps(goal, steps, profile, lanes) {
  const def = definition(goal, steps, "validate", profile, lanes);
  try {
    preflight(def, profile);
  } catch (error) {
    if (error instanceof WorkflowError && error.code === "verification_unavailable")
      planCheck(false, "verification_unavailable", error.message);
    throw error;
  }
  return steps.map(normalizeStep);
}
export function normalizeStep(step, index = 0) {
  const validate = (ok, code, message) => planCheck(ok, code, message, index + 1);
  validate(step && typeof step === "object", "invalid_step", "Invalid work specification");
  const text = (s, code, max = 350) => {
    validate(typeof s === "string" && s.trim() && s.length <= max && !s.includes("\0"),
      code, "Invalid work specification");
    return s.trim();
  };
  const title = text(step.title, "invalid_title", 150);
  const criteria = Array.isArray(step.criteria) && step.criteria.map((x) => text(x, "invalid_criterion"));
  validate(
    criteria && criteria.length >= 2 && criteria.length <= 6 &&
      new Set(criteria.map((s) => s.toLowerCase())).size === criteria.length,
    "invalid_criteria", "Provide 2–6 distinct acceptance criteria",
  );
  return {
    title,
    requirements: text(step.requirements, "invalid_requirements", 750),
    constraints: text(step.constraints, "invalid_constraints"),
    nonGoals: text(step.nonGoals, "invalid_non_goals"),
    criteria,
    after: step.after ?? [],
  };
}
