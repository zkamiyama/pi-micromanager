/** Pure, deterministic workflow state machine. No model or filesystem I/O. */
import {isVerificationLane,validVerification,type VerificationLane} from "./verification-lane.js";
import {reviseFuture,canPropagate,hasCurrentPass,contestFor,sidelined,canStartRole,changeContest,type Contest,type PlanAction,type RevisionNote} from "./future-plan.js";
import {canCloseFailedDiagnosis, implementationLimit, diagnosisDecisionReady, heldReviewMatches, interventionAllowsStart} from "./diagnosis.js";
export {canCloseFailedAlternative, heldReviewMatches} from "./diagnosis.js";
import {recoveryBudget,retryAllowed,type Cascade} from "./cascade.js";
import {internalRunId,diagnosisTaskId,synthesisTaskId} from "./identifiers.js";
import {validateAutomaticDirective,automaticEpisodeId,diagnosticBudget,type AutomaticDiagnosisDirective,type DiagnosticRunBudget,type DiagnosticModel} from "./automatic-diagnosis.js";
import {validatePermissions,type WorkflowPermissions} from "./permissions.js";
export type Role = "planner" | "implementer" | "reviewer" | "architect";
export type TaskKind = "implementation" | "diagnosis" | "synthesis";
export type Gate = "completed" | "qc_passed" | "integrated" | "qc_finalized";
export type TaskStatus = "blocked" | "ready" | "running" | "awaiting_qc" | "held" | "passed" | "integrated" | "done" | "needs_human";
export type QCResult = "pass" | "fail" | "inconclusive";

export interface Dependency { taskId: string; gate: Gate }
export interface TaskSpec {
  id: string;
  title: string;
  /** Bounded instructions and acceptance criteria shared by implementation and QC. */
  description?: string;
  acceptanceCriteria?: string[];
  verification?: VerificationLane;
  kind: TaskKind;
  role: Role;
  dependsOn: Dependency[];
  /** A provider model ID, not a CLI or API credential. */
  model?: string;
  /** Only the Workflow engine may generate this internal, post-DAG Task. */
  systemPurpose?:"final-integration";
}
export interface WorkflowDefinition {
  id: string;
  title: string;
  maxQcRounds: number;
  maxParallelByRole: Record<Role, number>;
  tasks: TaskSpec[];
  /** Absent policy is YOLO (allow) for Git/PR operations; production deploy remains ask. */
  permissions?:WorkflowPermissions;
}
export interface QCRecord {
  runId: string;
  verdict: QCResult;
  headSha: string;
  criteriaRevision: number;
  attempt: number;
}
export interface TaskState {
  spec: TaskSpec;
  status: TaskStatus;
  attempts: number;
  qcRounds: number;
  /** Explicit audited extension; default remains the original Workflow budget. */
  qcBudget?:number;
  cascade?: Cascade;
  lastQc?: QCRecord;
  qcFailureStreak?: number;
  pendingWork?: { headSha: string; criteriaRevision: number; attempt: number };
  parentTaskId?: string;
  /** Counts only eligible explicit model QC failures for one fixed policy. */
  automaticFailures?:{fingerprint:string;count:number};
  /** Sticky for the entire Task; neither restart nor reconfigure resets it. */
  automaticDiagnosisId?:string;
}
export interface DiagnosticAgent {
  id: string;
  title: string;
  role: "architect" | "reviewer";
  model: string;
}
export interface Amendment {
  id: string;
  targetTaskId: string;
  afterQcRunId: string;
  status: "planning" | "armed" | "activated" | "completed" | "cancelled";
  instruction?: string;
  planRationale?: string;
  resolution?: "rework" | "accept_pass" | "close_failed";
  agents: DiagnosticAgent[];
  synthesisTaskId?: string;
  automatic?:{directive:AutomaticDiagnosisDirective;deadline:number};
}
export interface WorkflowEvent {
  revision: number;
  type: string;
  message: string;
  at: string;
}
export interface RebuildPlan {
  direction:string;
  model:DiagnosticModel;
  agents:DiagnosticAgent[];
}
export interface WorkflowInstance {
  rebuild?:{taskId:string;runId:string;phase:"planning"|"pending"|"applied"|"declined";plan?:RebuildPlan};
  definition: WorkflowDefinition;
  revision: number;
  tasks: Record<string, TaskState>;
  amendments: Amendment[];
  contests?:Contest[];
  changes?:RevisionNote[];
  retiredTaskIds?:string[];
  events: WorkflowEvent[];
  createdAt: string;
  updatedAt: string;
}
export type WorkflowAction =
  | {type:"claim_rebuild";taskId:string}
  | {type:"stage_rebuild";taskId:string;plan:RebuildPlan}
  | {type:"decide_rebuild";taskId:string;approve:boolean}
  | PlanAction
  | { type: "start"; taskId: string; cascade?:Cascade }
  | {type:"resolve_cascade"; taskId:string; decision:"continue"|"reset-qc"|"reset-all"|"rethink"}
  | { type: "implementation_finished"; taskId: string; headSha: string; criteriaRevision: number; testsPassed: boolean }
  | { type: "qc_finalized"; taskId: string; runId: string; headSha: string; criteriaRevision: number; attempt: number; verdict: QCResult; automaticDiagnosis?:AutomaticDiagnosisDirective }
  | { type: "arm_diagnosis"; amendmentId: string; targetTaskId: string; afterQcRunId: string; agents: DiagnosticAgent[] }
  | { type: "request_intervention"; interventionId: string; targetTaskId: string; afterQcRunId: string; instruction: string }
  | { type: "plan_intervention"; interventionId: string; agents: DiagnosticAgent[]; rationale: string }
  | { type: "cancel_amendment"; amendmentId: string }
  | { type: "complete"; taskId: string }
  | { type: "resume_after_diagnosis"; amendmentId: string; decision: "rework" | "accept_pass" | "close_failed" }
  | { type: "extend_qc_budget";taskId:string;maxRounds:number;reason:string }
  | { type: "integrate"; taskId: string }
  | { type: "prepare_final_integration" }
  | { type: "final_merge_confirmed"; taskId:string; headSha:string; prUrl:string };

export class WorkflowError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "WorkflowError"; }
}
const identifier = /^[a-z][a-z0-9-]{0,63}$/;
const roles: Role[] = ["planner", "implementer", "reviewer", "architect"];
const gates: Gate[] = ["completed", "qc_passed", "integrated", "qc_finalized"];
function invariant(condition: unknown, code: string, message: string): asserts condition {
  if (!condition) throw new WorkflowError(code, message);
}
function validId(value: unknown): value is string { return typeof value === "string" && identifier.test(value); }

/** Reject cycles and impossible references before any work can start. */
export function validateDefinition(def: WorkflowDefinition): void {
  try{validatePermissions(def.permissions);}
  catch(error){throw new WorkflowError("invalid_permissions",String(error));}
  invariant(validId(def.id), "invalid_id", "Workflow ID must be lowercase kebab-case");
  invariant(typeof def.title === "string" && !!def.title.trim(), "invalid_title", "Workflow title is required");
  invariant(Number.isSafeInteger(def.maxQcRounds) && def.maxQcRounds >= 1 && def.maxQcRounds <= 100, "invalid_budget", "maxQcRounds must be 1..100");
  invariant(def.maxParallelByRole !== null && typeof def.maxParallelByRole === "object", "invalid_parallelism", "Parallelism configuration is required");
  for (const role of roles) {
    const limit = def.maxParallelByRole[role];
    invariant(Number.isSafeInteger(limit) && limit >= 1 && limit <= 128, "invalid_parallelism", `Invalid parallelism for ${role}`);
  }
  invariant(Array.isArray(def.tasks) && def.tasks.length > 0 && def.tasks.length <= 512, "invalid_tasks", "Workflow must have 1..512 tasks");
  const tasks = new Map<string, TaskSpec>();
  const guarded = def.tasks.some(t => t?.verification !== undefined);
  for (const task of def.tasks) {
    invariant(task !== null && validId(task.id) && !tasks.has(task.id), "duplicate_task", "Task IDs must be unique lowercase kebab-case");
    invariant(task.systemPurpose===undefined ? !task.id.startsWith("mm-") :
      task.id==="mm-final-integration"&&task.systemPurpose==="final-integration"&&task.kind==="implementation",
      "reserved_id", "mm-* Task identities are reserved for internal Tasks");
    invariant(typeof task.title === "string" && !!task.title.trim() && task.title.length <= 200,
      "invalid_task", `Title must be 1..200 characters for ${task.id}`);
    if(task.description!==undefined)
      invariant(typeof task.description==="string"&&!!task.description.trim()&&
        task.description.length<=4000,"invalid_description",
        `Description must be 1..4000 characters for ${task.id}`);
    if(task.acceptanceCriteria!==undefined)
      invariant(Array.isArray(task.acceptanceCriteria)&&task.acceptanceCriteria.length>=1&&
        task.acceptanceCriteria.length<=20&&task.acceptanceCriteria.every(x=>
          typeof x==="string"&&!!x.trim()&&x.length<=500),
        "invalid_acceptance","Acceptance criteria must be 1..20 nonempty lines <=500 characters");
    invariant(validVerification(task,guarded),"invalid_verification",`Invalid verification contract for ${task.id}`);
    invariant(roles.includes(task.role) && ["implementation", "diagnosis", "synthesis"].includes(task.kind), "invalid_task", `Invalid kind or role for ${task.id}`);
    // The host's session identity and modifying Worktree admission depend on
    // exact kind/role pairs; malformed imported DAGs must not switch seats.
    invariant(task.kind==="implementation"?task.role==="implementer":
      task.kind==="diagnosis"?task.role==="reviewer"||task.role==="architect":
      task.role==="planner","invalid_role",
      `Unsupported Task kind/role combination for ${task.id}`);
    invariant(Array.isArray(task.dependsOn), "invalid_dependencies", `dependsOn required for ${task.id}`);
    if (task.model !== undefined) invariant(typeof task.model === "string" && task.model.length <= 160, "invalid_model", "Invalid model ID");
    tasks.set(task.id, task);
  }
  for (const task of def.tasks) for (const dep of task.dependsOn) {
    invariant(dep !== null && validId(dep.taskId) && tasks.has(dep.taskId), "unknown_dependency", `${task.id} depends on missing task ${dep?.taskId}`);
    invariant(gates.includes(dep.gate), "invalid_gate", `${task.id}: invalid dependency gate`);
    invariant(dep.taskId !== task.id, "cycle", `${task.id} depends on itself`);
    const upstream=tasks.get(dep.taskId)!;
    invariant(!upstream.verification||task.kind!=="implementation"||dep.gate==="qc_passed"||dep.gate==="integrated",
      "invalid_verification","An implementation may consume a guarded task only after QC PASS");
    invariant(upstream.kind==="implementation"||dep.gate==="completed",
      "unreachable_gate", `${task.id}: ${dep.gate} cannot be satisfied by ${upstream.kind} Task ${dep.taskId}`);
  }
  const visited = new Set<string>();
  const visiting = new Set<string>();
  function visit(id: string): void {
    invariant(!visiting.has(id), "cycle", `DAG contains a cycle through ${id}`);
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dep of tasks.get(id)!.dependsOn) visit(dep.taskId);
    visiting.delete(id);
    visited.add(id);
  }
  for (const task of def.tasks) visit(task.id);
}

/** Stored graphs have two independently deserialized copies of each spec.
 * Never repair a missing field from its peer, infer a lane from prose, or
 * authorize a transition on a stale version of the verification contract. */
export function assertVerificationPlan(instance: WorkflowInstance): void {
  const declared = instance.definition.tasks;
  const stored = Object.values(instance.tasks);
  const guarded = declared.some(t => t.verification !== undefined) ||
    stored.some(t => t.spec.verification !== undefined);
  if (!guarded) {
    invariant(declared.every(t => validVerification(t, false)) &&
      stored.every(t => validVerification(t.spec, false)),
      "verification_changed", "Unexpected verification criterion on an untagged task");
    return;
  }
  invariant(stored.length === declared.length && declared.every(t =>
    JSON.stringify(instance.tasks[t.id]?.spec) === JSON.stringify(t)),
    "verification_changed", "Persisted verification plan differs from its task records");
  validateDefinition(instance.definition);
}

function satisfies(task: TaskState, gate: Gate): boolean {
  if (gate === "qc_finalized") return task.lastQc?.attempt === task.attempts;
  if (gate === "integrated") return task.status === "integrated";
  if (gate === "qc_passed") return task.status === "passed" || task.status === "integrated";
  return ["done", "passed", "integrated"].includes(task.status);
}
/** A human hold blocks downstream work; only its own diagnostic nodes may read the finalized QC. */
function dependencySatisfied(instance: WorkflowInstance, downstream: TaskState, dep: Dependency): boolean {
  const upstream = instance.tasks[dep.taskId];
  if (!upstream) return false;
  if (upstream.status !== "held") return canPropagate(instance, dep.taskId) && satisfies(upstream, dep.gate);
  return downstream.spec.kind === "diagnosis" && downstream.parentTaskId === dep.taskId &&
    dep.gate === "qc_finalized" && satisfies(upstream, dep.gate);
}
function mayClaim(instance: WorkflowInstance, task: TaskState): boolean {
  return interventionAllowsStart(instance, task) &&
    task.spec.dependsOn.every(dep => dependencySatisfied(instance, task, dep));
}
function releaseReady(instance: WorkflowInstance): void {
  // Evaluate each waiting task once, including previously ready consumers.
  // No gate distinguishes a blocked parent from a ready one.
  for (const t of Object.values(instance.tasks)) {
    if (t.status !== "ready" && t.status !== "blocked") continue;
    if (t.spec.kind === "implementation" && t.qcRounds >= (t.qcBudget ?? instance.definition.maxQcRounds)) {
      t.status = "needs_human";
      continue;
    }
    t.status = mayClaim(instance, t) ? "ready" : "blocked";
  }
}
export function newWorkflow(input: WorkflowDefinition, at: string): WorkflowInstance {
  validateDefinition(input);
  const definition = structuredClone(input);
  const tasks: Record<string, TaskState> = Object.create(null) as Record<string, TaskState>;
  for (const spec of definition.tasks) tasks[spec.id] = { spec, status: "blocked", attempts: 0, qcRounds: 0 };
  const instance: WorkflowInstance = { definition, revision: 0, tasks, amendments: [], events: [], createdAt: at, updatedAt: at };
  releaseReady(instance);
  return instance;
}
function taskById(instance: WorkflowInstance, id: string): TaskState {
  const task = Object.hasOwn(instance.tasks, id) ? instance.tasks[id] : undefined;
  invariant(task, "not_found", `No task ${id}`);
  return task;
}
function checkComparisonBudget(instance: WorkflowInstance, task: TaskState): void {
  const contest = contestFor(instance, task.spec.id);
  invariant(!contest || task.attempts < contest.attemptLimit, "budget_exhausted",
    "This alternative has no implementation attempts left");
}
function checkAttemptBudget(instance: WorkflowInstance, t: TaskState, maxAttempts?: number): void {
  checkComparisonBudget(instance, t);
  invariant(t.attempts < implementationLimit(t, maxAttempts),
    "budget_exhausted", "No implementation attempts left");
}
function interventionTarget(instance: WorkflowInstance, id: string, maxAttempts?: number): TaskState {
  const task = taskById(instance, id);
  invariant(!sidelined(instance, id), "sidelined", "An unselected alternative is read-only");
  if (task.status === "ready") checkAttemptBudget(instance, task, maxAttempts);
  return task;
}
function installDiagnosis(instance: WorkflowInstance, amendment: Amendment): void {
  const target = taskById(instance, amendment.targetTaskId);
  for (const agent of amendment.agents) {
    const id = diagnosisTaskId(amendment.id,agent.id);
    const spec: TaskSpec = {
      id, title: agent.title, kind: "diagnosis", role: agent.role, model: agent.model,
      dependsOn: [{ taskId: target.spec.id, gate: "qc_finalized" }],
    };
    instance.definition.tasks.push(spec);
    instance.tasks[id] = { spec, status: "blocked", attempts: 0, qcRounds: 0, parentTaskId: target.spec.id };
  }
  const id = synthesisTaskId(amendment.id);
  amendment.synthesisTaskId = id;
  const spec: TaskSpec = { id, title: "Synthesize independent diagnoses", kind: "synthesis", role: "planner",
    dependsOn: amendment.agents.map(a => ({ taskId: diagnosisTaskId(amendment.id,a.id), gate: "completed" })) };
  instance.definition.tasks.push(spec);
  instance.tasks[id] = { spec, status: "blocked", attempts: 0, qcRounds: 0, parentTaskId: target.spec.id };
  validateDefinition(instance.definition);
}


/** Validate proposed independent investigators before touching the graph. */
function checkInvestigators(instance: WorkflowInstance, amendmentId: string, agents: DiagnosticAgent[]): void {
  invariant(Array.isArray(agents) && agents.length >= 1 && agents.length <= 4,
    "invalid_agents", "1..4 diagnosis agents required");
  const seen = new Set<string>();
  for (const agent of agents) {
    invariant(agent !== null && validId(agent.id) && !seen.has(agent.id) &&
      (agent.role === "architect" || agent.role === "reviewer") &&
      typeof agent.title === "string" && agent.title.trim().length > 0 && agent.title.length <= 200 &&
      typeof agent.model === "string" && agent.model.trim().length > 0 && agent.model.length <= 160,
      "invalid_agents", "Each investigator requires a unique id, allowed role, model and title");
    seen.add(agent.id);
  }
  checkDiagnosisReservation(instance, amendmentId, agents);
}

function diagnosisIds(amendmentId: string, agents: DiagnosticAgent[]): string[] {
  return [...agents.map(a => diagnosisTaskId(amendmentId, a.id)), synthesisTaskId(amendmentId)];
}

/** Pending amendments own graph slots before QC installs their nodes. */
function checkDiagnosisReservation(instance: WorkflowInstance, amendmentId: string, agents?: DiagnosticAgent[]): void {
  const runIds = new Set(Object.values(instance.tasks).filter(t => t.spec.kind !== "implementation")
    .map(t => internalRunId("task", t.spec.id, 1)));
  let slots = instance.definition.tasks.length;
  for (const a of instance.amendments) {
    // A plan replaces its own reservation. Activated nodes are already in the graph.
    if (a.id === amendmentId || (a.status !== "planning" && a.status !== "armed")) continue;
    slots += a.status === "planning" ? 5 : a.agents.length + 1;
    for (const id of diagnosisIds(a.id, a.agents)) runIds.add(internalRunId("task", id, 1));
  }
  invariant(slots + (agents?.length ?? 4) + 1 <= 512, "diagnosis_capacity",
    "Reserve enough Task slots for all diagnosis and synthesis nodes");
  for (const id of diagnosisIds(amendmentId, agents ?? [])) {
    const runId=internalRunId("task",id,1);
    invariant(!runIds.has(runId),"invalid_id","Dynamic Run identity collision: "+runId);
    runIds.add(runId);
    invariant(validId(id) && !Object.hasOwn(instance.tasks, id) && !instance.retiredTaskIds?.includes(id), "invalid_id",
      "Dynamic task id collision: " + id);
  }
}
function noOtherPendingIntervention(instance: WorkflowInstance, taskId: string): void {
  invariant(!instance.amendments.some(a => a.targetTaskId === taskId &&
    ["planning", "armed", "activated"].includes(a.status)),
    "barrier_exists", "Task already has an active or pending intervention");
}
function normalPostQcStatus(instance: WorkflowInstance, task: TaskState, amendment: Amendment, maxAttempts?: number): TaskStatus {
  invariant(task.lastQc, "invalid_transition", "No finalized QC to release");
  // Older stores could hold the previous attempt after a failed host check.
  if (!heldReviewMatches(instance, task, amendment)) return "needs_human";
  if (task.lastQc.verdict === "pass") return "passed";
  // Cancelling a question does not grant a new implementation attempt.
  if (task.attempts >= implementationLimit(task, maxAttempts)) return "needs_human";
  return task.qcRounds >= (task.qcBudget??instance.definition.maxQcRounds) ? "needs_human" : "ready";
}

/** The host supplies its current attempt cap separately from the owner's command.
 * Simulations without a host know only the pinned cascade and comparison limits. */
export function applyAction(current: WorkflowInstance, action: WorkflowAction, at: string, maxAttempts?: number): WorkflowInstance {
  assertVerificationPlan(current);
  const instance = structuredClone(current);
  let message = "";
  if(instance.rebuild?.phase==="pending"&&action.type!=="decide_rebuild")
    throw new WorkflowError("pending_rebuild","Approve or decline the Supervisor proposal first");
  switch (action.type) {
    case "cancel_comparison":
    case "adopt_future":
    case "compare_future": {
      message=changeContest(instance,action);
      validateDefinition(instance.definition);
      break;
    }
    case "revise_future": {
      message=reviseFuture(instance,action.plan,action.source);
      validateDefinition(instance.definition);
      break;
    }
    case "start": {
      const t = taskById(instance, action.taskId);
      invariant(!sidelined(instance,t.spec.id)&&t.status === "ready", "not_ready", `${t.spec.id} is not ready`);
      checkComparisonBudget(instance, t);
      invariant(t.spec.kind !== "implementation" || maxAttempts === undefined || t.attempts < maxAttempts,
        "budget_exhausted", "No implementation attempts left");
      invariant(t.spec.kind !== "implementation" || t.qcRounds < (t.qcBudget ?? instance.definition.maxQcRounds),
        "budget_exhausted", "No QC round available for this attempt");
      invariant(mayClaim(instance, t), "blocked", "Dependencies or intervention no longer satisfied");
      invariant(canStartRole(instance,t), "capacity", "Role capacity exhausted");
      if(action.cascade&&!t.cascade){
        const {limit,ceiling,fingerprint}=action.cascade;
        invariant(t.attempts===0&&t.spec.kind==="implementation"&&Number.isInteger(limit)&&limit>=3&&
          Number.isInteger(ceiling)&&limit<=ceiling&&ceiling<=10&&/^[a-f0-9]{64}$/.test(fingerprint),
          "invalid_cascade","Cascade must be pinned before the first attempt");
        t.cascade={limit,ceiling,fingerprint};
      }
      if(t.cascade)invariant(action.cascade?.fingerprint===t.cascade.fingerprint&&retryAllowed(t.attempts,t.cascade),
        "cascade_exhausted","Cascade requires the original policy and an unspent attempt");
      t.status = "running"; t.attempts += 1;
      message = `Started ${t.spec.id} attempt ${t.attempts}`;
      break;
    }
    case "implementation_finished": {
      const t = taskById(instance, action.taskId);
      invariant(t.spec.kind === "implementation" && t.status === "running", "invalid_transition", "Not a running implementation");
      invariant(typeof action.testsPassed === "boolean" && typeof action.headSha === "string" && !!action.headSha.trim() && Number.isSafeInteger(action.criteriaRevision) && action.criteriaRevision >= 0, "invalid_evidence", "Commit SHA, criteria revision and boolean test outcome are required");
      if (action.testsPassed) {
        t.status = "awaiting_qc";
        t.pendingWork = { headSha: action.headSha, criteriaRevision: action.criteriaRevision, attempt: t.attempts };
      } else {
        t.status = "ready";
      }
      message = `${t.spec.id} tests ${action.testsPassed ? "passed; QC required" : "failed; rework required"}`;
      break;
    }

    case "arm_diagnosis": {
      const t = interventionTarget(instance, action.targetTaskId, maxAttempts);
      invariant(t.spec.kind === "implementation" && ["ready", "running", "awaiting_qc"].includes(t.status),
        "invalid_transition", "Can only arm before QC finalization");
      invariant(validId(action.amendmentId) && validId(action.afterQcRunId), "invalid_id", "Invalid amendment or QC ID");
      invariant(instance.amendments.every(a => a.id !== action.amendmentId&&
        internalRunId("plan",a.id)!==internalRunId("plan",action.amendmentId)), "duplicate_amendment", "Amendment already exists");
      noOtherPendingIntervention(instance, t.spec.id);
      checkInvestigators(instance, action.amendmentId, action.agents);
      instance.amendments.push({
        id: action.amendmentId, targetTaskId: action.targetTaskId, afterQcRunId: action.afterQcRunId,
        status: "armed", agents: structuredClone(action.agents),
      });
      message = "Armed " + action.amendmentId + "; suspend normal path after QC " + action.afterQcRunId;
      break;
    }
    case "request_intervention": {
      const t = interventionTarget(instance, action.targetTaskId, maxAttempts);
      invariant(t.spec.kind === "implementation" && ["ready", "running", "awaiting_qc", "needs_human"].includes(t.status),
        "invalid_transition", "A task-scoped QC barrier needs an active or upcoming implementation");
      invariant(validId(action.interventionId) && validId(action.afterQcRunId),
        "invalid_id", "Invalid intervention/QC run ID");
      invariant(typeof action.instruction === "string" && action.instruction.trim().length > 0 &&
        action.instruction.length <= 4000, "invalid_instruction", "Instruction must be 1..4000 characters");
      invariant(instance.amendments.every(a => a.id !== action.interventionId&&
        internalRunId("plan",a.id)!==internalRunId("plan",action.interventionId)),
        "duplicate_amendment", "Intervention ID already exists");
      noOtherPendingIntervention(instance, t.spec.id);
      checkDiagnosisReservation(instance, action.interventionId);
      const exhausted=t.status==="needs_human";
      if(exhausted){
        invariant(t.lastQc?.attempt===t.attempts && t.lastQc.verdict!=="pass" &&
          (action.afterQcRunId==="next"||action.afterQcRunId===t.lastQc.runId),
          "qc_mismatch","An exhausted Task intervention requires a current failed or inconclusive QC");
        t.status="held";
      }
      instance.amendments.push({
        id: action.interventionId, targetTaskId: t.spec.id, afterQcRunId: exhausted?t.lastQc!.runId:action.afterQcRunId,
        status: "planning", instruction: action.instruction.trim(), agents: [],
      });
      message = "Intervention " + action.interventionId + " requested on " + t.spec.id + "; QC transition reserved pending Sol plan";
      break;
    }
    case "plan_intervention": {
      const a = instance.amendments.find(a => a.id === action.interventionId);
      invariant(a && a.status === "planning", "invalid_transition", "Intervention is not waiting for a plan");
      const t = taskById(instance, a.targetTaskId);
      invariant(typeof action.rationale === "string" && action.rationale.trim().length > 0 &&
        action.rationale.length <= 4000, "invalid_plan", "Planner rationale is required");
      checkInvestigators(instance, a.id, action.agents);
      a.agents = structuredClone(action.agents);
      a.planRationale = action.rationale.trim();
      if (t.status === "held") {
        invariant(heldReviewMatches(instance, t, a),
          "qc_mismatch", "Held QC run differs from intervention");
        a.status = "activated";
        installDiagnosis(instance, a);
        message = "Sol plan registered for " + a.id + "; diagnosis ready after QC barrier";
      } else {
        // A host check can stop a cascade before QC while this planner is
        // running. Keep the request armed for the next actual review. Only
        // the owner can grant a retry, even if the planner finishes first.
        const stoppedBeforeQc = t.status === "needs_human" && t.cascade &&
          t.attempts >= t.cascade.limit && !t.pendingWork && t.lastQc?.attempt !== t.attempts;
        invariant(stoppedBeforeQc || ["ready", "running", "awaiting_qc"].includes(t.status),
          "invalid_transition", "Intervention target is no longer active");
        a.status = "armed";
        message = "Sol plan registered for " + a.id + "; awaiting QC " + a.afterQcRunId;
      }
      break;
    }
    case "cancel_amendment": {
      const a = instance.amendments.find(a => a.id === action.amendmentId);
      invariant(a && (a.status === "planning" || a.status === "armed"),
        "invalid_transition", "Only an unactivated intervention can be cancelled");
      const t = taskById(instance, a.targetTaskId);
      if (t.status === "held") t.status = normalPostQcStatus(instance, t, a, maxAttempts);
      a.status = "cancelled";
      message = "Cancelled amendment " + a.id + "; restored " + t.spec.id + " -> " + t.status;
      break;
    }
    case "qc_finalized": {
      const t = taskById(instance, action.taskId);
      invariant(t.status === "awaiting_qc" && t.pendingWork, "invalid_transition", "Task is not awaiting QC");
      const evidence = t.pendingWork;
      invariant(t.attempts === evidence.attempt && evidence.headSha === action.headSha && evidence.criteriaRevision === action.criteriaRevision && evidence.attempt === action.attempt, "stale_qc", "QC result does not match current implementation evidence");
      invariant(validId(action.runId) && ["pass", "fail", "inconclusive"].includes(action.verdict), "invalid_qc", "Invalid QC result");
      const barrier = instance.amendments.find(a => a.targetTaskId === t.spec.id && (a.status === "planning" || a.status === "armed"));
      if (barrier) invariant(barrier.afterQcRunId === "next" || barrier.afterQcRunId === action.runId, "qc_mismatch", "Barrier targets a different QC run; no auto-transition permitted");
      t.qcRounds += 1;
      if(action.verdict==="fail") t.qcFailureStreak=(t.qcFailureStreak??(t.lastQc?.verdict==="fail"?1:0))+1;
      else delete t.qcFailureStreak;
      t.lastQc = { runId: action.runId, verdict: action.verdict, headSha: action.headSha, criteriaRevision: action.criteriaRevision, attempt: action.attempt };
      delete t.pendingWork;
      if (barrier) {
        // Bind a one-shot "next" request to the exact review it observed.
        barrier.afterQcRunId = action.runId;
        t.status = "held";
        if (barrier.status === "armed") {
          barrier.status = "activated";
          installDiagnosis(instance, barrier);
        }
        message = `QC ${action.runId} finalized (${action.verdict}); barrier ${barrier.id} ${barrier.status === "planning" ? "waiting for Sol plan" : "activated"}`;
      } else {
        t.status = action.verdict === "pass" ? "passed" : t.qcRounds >= (t.qcBudget??instance.definition.maxQcRounds) ? "needs_human" : "ready";
        message = `QC ${action.runId} finalized (${action.verdict}); status=${t.status}`;
      }
      if(action.automaticDiagnosis){
        invariant(action.verdict==="fail","invalid_automatic_diagnosis","Only a proved explicit failing QC can trigger diagnosis");
        const directive=validateAutomaticDirective(action.automaticDiagnosis);
        const count=(t.automaticFailures?.fingerprint===directive.fingerprint?t.automaticFailures.count:0)+1;
        t.automaticFailures={fingerprint:directive.fingerprint,count};
        if(!barrier&&!t.automaticDiagnosisId&&count>=directive.policy.afterFailures){
          const epoch=Date.parse(at);
          invariant(Number.isSafeInteger(epoch)&&epoch>=0,"invalid_time","Automatic diagnosis requires exact QC commit time");
          const id=automaticEpisodeId(t.spec.id),profiles=directive.profiles;
          const agents:DiagnosticAgent[]=[
            {id:"safety",title:"Independent safety diagnosis",role:"architect",model:profiles.architect.provider+"/"+profiles.architect.model},
            {id:"compatibility",title:"Independent compatibility diagnosis",role:"reviewer",model:profiles.reviewer.provider+"/"+profiles.reviewer.model},
          ];
          invariant(!instance.amendments.some(a=>a.id===id),"duplicate_amendment","Automatic episode identity already exists");
          checkInvestigators(instance,id,agents);
          const amendment:Amendment={id,targetTaskId:t.spec.id,afterQcRunId:action.runId,status:"activated",agents,
            instruction:"Read the frozen failing QC independently. Propose corrections only; human resume is required.",
            planRationale:"Explicit operator opt-in threshold reached; one finite episode for this Task.",
            automatic:{directive,deadline:epoch+directive.policy.maxDurationMs}};
          t.status="held";t.automaticDiagnosisId=id;instance.amendments.push(amendment);
          installDiagnosis(instance,amendment);
          message+=`; automatic diagnosis ${id} held before any rework`;
        }
      }else delete t.automaticFailures;
      break;
    }
    case "complete": {
      const t = taskById(instance, action.taskId);
      invariant(t.status === "running" && t.spec.kind !== "implementation", "invalid_transition", "Only a running diagnosis/synthesis may complete");
      t.status = "done";
      message = `Completed ${t.spec.id}`;
      break;
    }
    case "resume_after_diagnosis": {
      const a = instance.amendments.find(a => a.id === action.amendmentId);
      invariant(a && a.status === "activated" && a.synthesisTaskId, "invalid_transition", "Diagnosis has not activated");
      const synth = taskById(instance, a.synthesisTaskId);
      invariant(synth.status === "done", "blocked", "Synthesis must complete before resuming work");
      const t = taskById(instance, a.targetTaskId);
      invariant(diagnosisDecisionReady(instance, t, a), "invalid_transition",
        "The diagnosis must match the current held review and all assigned investigators");
      if (action.decision === "close_failed") {
        invariant(canCloseFailedDiagnosis(instance, t, a, maxAttempts), "invalid_transition",
          "Closing requires the final failed or inconclusive review of this step");
        t.status = "needs_human";
      } else if (action.decision === "accept_pass") {
        invariant(t.lastQc?.verdict === "pass",
          "invalid_transition", "Cannot accept a failing QC or a superseded review");
        t.status = "passed";
      } else {
        invariant(action.decision === "rework", "invalid_decision", "Resume decision must be rework, accept_pass or close_failed");
        checkAttemptBudget(instance, t, maxAttempts);
        invariant(t.qcRounds < (t.qcBudget??instance.definition.maxQcRounds), "budget_exhausted", "QC budget exhausted; explicit budget amendment required");
        t.status = "ready";
      }
      // Bind legacy "next" holds to the inspected review before closing.
      a.afterQcRunId = t.lastQc!.runId;
      a.resolution = action.decision;
      a.status = "completed";
      message = `Resolved ${a.id}; ${t.spec.id} -> ${t.status}`;
      break;
    }
    case "prepare_final_integration": {
      invariant(!instance.contests?.length,"local_only","Parallel comparisons cannot publish all branches");
      const id="mm-final-integration";
      invariant(!Object.hasOwn(instance.tasks,id),"finalization_exists",
        "Final integration Task already exists");
      invariant(instance.definition.tasks.length<512,"finalization_capacity",
        "Final integration needs a free Workflow Task slot");
      invariant(!instance.amendments.some(a=>
        a.status!=="cancelled"&&a.status!=="completed"),"finalization_held",
        "Resolve all human interventions before final integration");
      const original=Object.values(instance.tasks);
      invariant(original.every(t=>t.spec.kind==="implementation"?
        (["passed","integrated"].includes(t.status)&&
          hasCurrentPass(instance,t)):
        t.status==="done"),"finalization_blocked",
        "All original implementation Tasks need QC PASS, and other Tasks must finish");
      const sources=original.filter(t=>t.spec.kind==="implementation");
      invariant(sources.length>0,"finalization_blocked",
        "Final integration needs QC-passed source commits");
      const spec:TaskSpec={
        id,title:"Integrate all approved code and run final QC",
        kind:"implementation",role:"implementer",
        systemPurpose:"final-integration",
        description:"Combine every original Task's QC-approved Git commit in "+
          "a separate final integration Worktree. Resolve any Git merge conflicts, "+
          "commit the full integration result, and preserve all source commits.",
        acceptanceCriteria:[
          "Final Git HEAD contains every original Task's sealed QC-approved commit as an ancestor",
          "Final Git Worktree is clean and configured integration tests pass",
          "Independent final QC confirms the complete combined implementation",
        ],
        dependsOn:original.map(t=>({taskId:t.spec.id,
          gate:t.spec.kind==="implementation"?"qc_passed":"completed"})),
      };
      instance.definition.tasks.push(spec);
      instance.tasks[id]={spec,status:"blocked",attempts:0,qcRounds:0};
      validateDefinition(instance.definition);
      message="Prepared final-integration Task for "+sources.length+
        " QC-approved source commit(s)";
      break;
    }
    case "final_merge_confirmed": {
      const final=taskById(instance,action.taskId);
      invariant(final.spec.systemPurpose==="final-integration"&&
        ["passed","integrated"].includes(final.status)&&hasCurrentPass(instance,final)&&
        final.lastQc.headSha===action.headSha,"final_not_approved",
        "Only exact QC-passed final integration result may complete the Workflow");
      invariant(/^https:\/\/github\.com\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+\/pull\/[1-9][0-9]{0,8}$/.test(action.prUrl),
        "final_merge_proof","Final GitHub Pull Request URL required");
      invariant(instance.amendments.every(a=>
        a.status==="cancelled"||a.status==="completed"),
        "finalization_held","Pending human intervention prevents finalization");
      const sources=Object.values(instance.tasks).filter(t=>
        t.spec.systemPurpose!=="final-integration");
      invariant(sources.every(t=>t.spec.kind==="implementation"?
        (["passed","integrated"].includes(t.status)&&hasCurrentPass(instance,t)):
        t.status==="done"),"final_source_changed",
        "Final merge cannot overwrite unfinished or unverified original Tasks");
      for(const task of sources){
        if(task.spec.kind==="implementation")task.status="integrated";
      }
      final.status="integrated";
      message="GitHub confirmed merged "+action.prUrl+" at final QC Git SHA "+
        action.headSha.slice(0,12)+"; all Task integration gates completed";
      break;
    }
    case "claim_rebuild":
    case "stage_rebuild":
    case "decide_rebuild": {
      const t=interventionTarget(instance,action.taskId), c=t.cascade, b=instance.rebuild;
      invariant(!t.spec.systemPurpose&&!contestFor(instance,t.spec.id)&&c&&t.status==="needs_human"&&
        t.attempts===c.limit&&t.attempts<c.ceiling&&t.lastQc?.attempt===t.attempts&&t.lastQc.verdict==="fail"&&
        t.qcRounds<(t.qcBudget??instance.definition.maxQcRounds),"invalid_cascade","No reserved rework round");
      checkAttemptBudget(instance,t,maxAttempts);
      const id="supervisor-rebuild";
      noOtherPendingIntervention(instance,t.spec.id);
      checkDiagnosisReservation(instance,id);
      invariant(instance.amendments.every(a=>a.id!==id),"duplicate_amendment","Rebuild already used");
      if(action.type==="claim_rebuild"){
        invariant(!b,"invalid_transition","Rebuild already claimed");
        instance.rebuild={taskId:t.spec.id,runId:t.lastQc.runId,phase:"planning"};
        message="Supervisor reviewing exhausted QC for "+t.spec.id;
        break;
      }
      invariant(b&&b.taskId===t.spec.id&&b.runId===t.lastQc.runId,"qc_mismatch","Rebuild target changed");
      if(action.type==="stage_rebuild"){
        invariant(b.phase==="planning"&&action.plan.agents.length<=2&&action.plan.direction.trim().length>0&&action.plan.direction.length<=1200,
          "invalid_plan","Expected a bounded Supervisor proposal");
        checkInvestigators(instance,id,action.plan.agents);
        b.plan=structuredClone(action.plan);
        b.phase="pending";
        message="Supervisor proposed a new approach for "+t.spec.id;
        break;
      }
      invariant(b.phase==="pending"&&b.plan&&typeof action.approve==="boolean","invalid_transition","No pending proposal");
      b.phase=action.approve?"applied":"declined";
      if(action.approve){
        const a:Amendment={id,targetTaskId:t.spec.id,afterQcRunId:b.runId,status:"activated",
          agents:b.plan.agents,instruction:b.plan.direction,planRationale:b.plan.direction};
        instance.amendments.push(a);
        t.status="held";
        c.permit=t.attempts+1;
        installDiagnosis(instance,a);
      }
      message="Supervisor rebuild "+b.phase+" for "+t.spec.id;
      break;
    }
    case "resolve_cascade": {
      const t=interventionTarget(instance,action.taskId), c=t.cascade;
      invariant(c&&t.status==="needs_human"&&t.attempts>=c.limit&&
        ["continue","reset-qc","reset-all","rethink"].includes(action.decision),
        "invalid_cascade","Expected a stopped cascade and an explicit owner choice");
      if(action.decision==="rethink"){
        c.rethink=true;
      }else{
        const comparisonLimit=contestFor(instance,t.spec.id)?.attemptLimit??c.ceiling;
        invariant(recoveryBudget(t.attempts,c.ceiling,comparisonLimit,t.qcRounds,
          t.qcBudget??instance.definition.maxQcRounds).canRetry,
          "budget_exhausted","No remaining attempts or QC rounds");
        delete c.rethink;
        delete c.reset;
        if(action.decision!=="continue")c.reset=action.decision;
        c.permit=t.attempts+1;
        t.status="ready";
      }
      message="Owner cascade decision "+action.decision+" for "+t.spec.id+" after attempt "+t.attempts;
      break;
    }
    case "extend_qc_budget": {
      const t=interventionTarget(instance,action.taskId);
      invariant(t.spec.kind==="implementation"&&["needs_human","held"].includes(t.status),
        "invalid_transition","Extend QC budget only for a held or exhausted implementation");
      checkAttemptBudget(instance, t, maxAttempts);
      invariant(Number.isSafeInteger(action.maxRounds)&&action.maxRounds<=100&&
        action.maxRounds>(t.qcBudget??instance.definition.maxQcRounds),
        "invalid_budget","New QC budget must increase the current limit, up to 100");
      invariant(typeof action.reason==="string"&&!!action.reason.trim()&&action.reason.length<=1000,
        "invalid_reason","An explicit bounded human reason is required");
      t.qcBudget=action.maxRounds;
      if(t.status==="needs_human"&&(!t.cascade||t.attempts<t.cascade.limit))t.status="ready";
      message="Human extended "+t.spec.id+" QC budget to "+action.maxRounds+": "+action.reason.trim();
      break;
    }
    case "integrate": {
      const t = taskById(instance, action.taskId);
      invariant(t.status !== "passed" || hasCurrentPass(instance,t), "stale_qc", "QC PASS belongs to a different attempt");
      invariant(canPropagate(instance,t.spec.id),"comparison_pending","Only the selected candidate can integrate");
      invariant(t.spec.systemPurpose!=="final-integration", "final_merge_required",
        "Final integration requires exact GitHub MERGED proof, not local integration");
      invariant(t.status === "passed" && t.lastQc?.verdict === "pass", "invalid_transition", "Only QC-passed tasks can integrate");
      t.status = "integrated";
      message = `Integrated ${t.spec.id}`;
      break;
    }
    default: {
      const never: never = action;
      throw new WorkflowError("unknown_action", `Unsupported action: ${String(never)}`);
    }
  }
  for(const t of Object.values(instance.tasks)){
    if(t.cascade && t.status==="ready" && !retryAllowed(t.attempts,t.cascade))
      t.status="needs_human";
  }
  instance.revision += 1;
  instance.updatedAt = at;
  instance.events.push({ revision: instance.revision, type: action.type, message, at });
  if (instance.events.length > 200) instance.events.splice(0, instance.events.length - 200);
  releaseReady(instance);
  return instance;
}

/** Find the immutable automatic episode contract; manual diagnoses have none. */
export function automaticTaskContract(workflow:WorkflowInstance,task:TaskState):
  {budget:DiagnosticRunBudget;model:DiagnosticModel}|undefined{
  const a=workflow.amendments.find(a=>a.automatic&&
    (a.synthesisTaskId===task.spec.id||a.agents.some(g=>diagnosisTaskId(a.id,g.id)===task.spec.id)));
  if(!a)return;
  if(a.status!=="activated"||!a.automatic||workflow.tasks[a.targetTaskId]?.status!=="held"||
    workflow.tasks[a.targetTaskId]?.automaticDiagnosisId!==a.id||
    workflow.tasks[a.targetTaskId]?.lastQc?.runId!==a.afterQcRunId||
    workflow.tasks[a.targetTaskId]?.lastQc?.verdict!=="fail"||task.parentTaskId!==a.targetTaskId||
    task.attempts>1||!['diagnosis','synthesis'].includes(task.spec.kind))
    throw new Error("Automatic diagnosis is no longer authorized by its held Task");
  const directive=validateAutomaticDirective(a.automatic.directive);
  const profile=task.spec.kind==='synthesis'?directive.profiles.synthesis:
    task.spec.role==='architect'?directive.profiles.architect:directive.profiles.reviewer;
  return {budget:diagnosticBudget(a.id,directive.policy,a.automatic.deadline),model:profile};
}

/** Parse untrusted JSON at the workflow admission boundary. */
export function parseDefinition(input: unknown): WorkflowDefinition {
  invariant(input !== null && typeof input === "object" && !Array.isArray(input), "invalid_definition", "Definition must be an object");
  const raw = input as Record<string, unknown>;
  invariant(Array.isArray(raw.tasks), "invalid_tasks", "Definition tasks must be an array");
  invariant(raw.maxParallelByRole !== null && typeof raw.maxParallelByRole === "object", "invalid_parallelism", "Parallelism limits required");
  const tasks: TaskSpec[] = raw.tasks.map((item: unknown) => {
    invariant(item !== null && typeof item === "object" && !Array.isArray(item), "invalid_task", "Every task must be an object");
    const t = item as Record<string, unknown>;
    invariant(Array.isArray(t.dependsOn), "invalid_dependencies", "Task dependsOn must be an array");
    invariant(t.verification===undefined||isVerificationLane(t.verification),
      "invalid_verification", "Invalid verification lane");
    const deps: Dependency[] = t.dependsOn.map((d: unknown) => {
      invariant(d !== null && typeof d === "object" && !Array.isArray(d), "invalid_dependency", "Dependency must be an object");
      const dep = d as Record<string, unknown>;
      return { taskId: dep.taskId as string, gate: dep.gate as Gate };
    });
    return { id: t.id as string, title: t.title as string, kind: t.kind as TaskKind, role: t.role as Role, dependsOn: deps,
      ...(t.model === undefined ? {} : { model: t.model as string }),
      ...(t.verification===undefined?{}:{verification:t.verification}),
      ...(t.description===undefined?{}:{description:t.description as string}),
      ...(t.acceptanceCriteria===undefined?{}:{acceptanceCriteria:t.acceptanceCriteria as string[]}) };
  });
  const def = { id: raw.id as string, title: raw.title as string, maxQcRounds: raw.maxQcRounds as number,
    maxParallelByRole: raw.maxParallelByRole as Record<Role, number>, tasks,
    ...(raw.permissions===undefined?{}:{permissions:raw.permissions as WorkflowPermissions}) };
  validateDefinition(def);
  return def;
}
