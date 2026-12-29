import { verificationCriteria, fullScope } from "../dist/core/verification-lane.js";
import { newWorkflow, parseDefinition } from "../dist/core/workflow.js";
import { validateExecutionPlan } from "../dist/automation/admission.js";
import { localPermissions } from "../dist/core/permissions.js";
import { DEFAULT_LIMITS } from "../dist/security/run-safety.js";

export function runtimeProfile({ localYolo, ...profile }) {
  return profile;
}

export function executionConfig(profile, maxConcurrentRuns) {
  return { ...workspaceSettings, ...runtimeProfile(profile), maxConcurrentRuns };
}

const check = (v, message) => {
  if (!v) throw Error(message);
};
const clean = (s, n) => {
  check(
    typeof s === "string" && s.trim() && s.length <= n,
    "Invalid text length",
  );
  return s.trim();
};
export function definition(goal, steps, id, profile, lanes) {
  check(
    Array.isArray(steps) && steps.length > 0 && steps.length <= 8,
    "Expected 1–8 steps",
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
      const title = clean(step.title, 150),
        deps = step.after ?? [];
      check(
        Array.isArray(deps) &&
          deps.every((n) => Number.isInteger(n) && n >= 1 && n <= i) &&
          new Set(deps).size === deps.length,
        "Invalid dependency",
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
  preflight(def, profile);
  return steps.map(normalizeStep);
}
export function normalizeStep(step) {
  const text = (s, max = 350) => {
    if (
      typeof s !== "string" ||
      !s.trim() ||
      s.length > max ||
      s.includes("\0")
    )
      throw Error("Invalid work specification");
    return s.trim();
  };
  const title = text(step.title, 150);
  const criteria = step.criteria?.map((x) => text(x));
  if (
    !Array.isArray(criteria) ||
    criteria.length < 2 ||
    criteria.length > 6 ||
    new Set(criteria.map((s) => s.toLowerCase())).size !== criteria.length
  )
    throw Error("Provide 2–6 distinct acceptance criteria");
  return {
    title,
    requirements: text(step.requirements, 750),
    constraints: text(step.constraints),
    nonGoals: text(step.nonGoals),
    criteria,
    after: step.after ?? [],
  };
}
