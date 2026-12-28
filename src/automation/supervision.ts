import { mayComplete } from "../core/report-routing.js";
/** Host admission for Studio's reviewed changes. Never accept workspace IDs,
 * proof flags, model choices or a replacement Workflow from a planner. */
import { randomUUID } from "node:crypto";
import { internalRunId } from "../core/identifiers.js";
import { applyAction, type WorkflowInstance } from "../core/workflow.js";
import {
  editable,
  canCancelComparison,
  contestFor,
  planBarrier,
  settledComparison,
  sidelined,
  type PlanAction,
} from "../core/future-plan.js";
import type { WorkflowStore } from "../core/store.js";
import type { AgentRegistry } from "../runtime/registry.js";
import type { DurableRunHost } from "../runtime/durable-runner.js";
import { requestRecoveryAdvice } from "../runtime/recovery-model.js";
import {
  assertProductionConfig,
  productionPolicy,
} from "../security/policy.js";
import { validateExecutionPlan } from "./admission.js";
import { gitValue, requireCleanGit, type GitHost } from "./git.js";
import { sealedExhaustion } from "./exhaustion.js";
import { verifiedPasses } from "./recovery-outcomes.js";
import type { AutopilotLedger, AutopilotRecord } from "./ledger.js";
import type { ManagedWorktreeProvisioner } from "./worktree-provisioner.js";
import type { AutomaticIntegrator } from "./convergence.js";
import type { PermissionLedger } from "./permissions.js";
import { currentInputRun, type AutopilotEngine } from "./engine.js";
import type { RecoverySupervisor } from "./recovery-supervisor.js";
import { makeContract } from "./quality.js";

interface Dependencies {
  host: GitHost & { dataDirectory: string };
  store: WorkflowStore;
  agents: AgentRegistry;
  ledger: AutopilotLedger;
  provisioner: ManagedWorktreeProvisioner;
  convergence: AutomaticIntegrator;
  permissions: PermissionLedger;
  durable: DurableRunHost;
  supervisor: RecoverySupervisor;
  engine: AutopilotEngine;
  changing: (key: string) => boolean;
  start: (
    p: string,
    o: string,
    w: string,
    root: string,
  ) => Promise<AutopilotRecord>;
}
const scope = (r: AutopilotRecord) =>
  [r.projectId, r.orchestraWorkspaceId, r.workflowId] as const;
const check = (ok: unknown, message: string) => {
  if (!ok) throw Error(message);
};
export class Supervision {
  private readonly consultations = new Set<string>();
  constructor(private d: Dependencies) {}
  private current(r: AutopilotRecord, g: WorkflowInstance) {
    const { ledger, store, host, changing, supervisor } = this.d;
    host.lifetimeSignal.throwIfAborted();
    ledger.assertCurrent(r, false);
    check(
      store.get(...scope(r)).revision === g.revision,
      "DAG changed. Refresh the comparison or plan.",
    );
    check(
      !changing(JSON.stringify(scope(r))) && !supervisor.busy(r),
      "Workflow admission or recovery is in progress",
    );
  }
  private async lockReason(
    r: AutopilotRecord,
    g: WorkflowInstance,
    id: string,
    adopting = false,
  ) {
    const { agents, convergence, permissions, provisioner } = this.d;
    if (!editable(g.tasks[id])) return "Started, reviewed or host-owned";
    if (!adopting && contestFor(g, id)) return "Protected comparison candidate";
    const key = scope(r);
    if (convergence.hasTarget(...key, id))
      return "Git integration already reserved or completed";
    if (permissions.hasPendingTarget(...key, id))
      return "Git integration pending owner approval";
    const ws = r.config.workspaces[id];
    const plan = provisioner.find(...key, id);
    if (!ws && !plan) return;
    if (!ws || !plan || plan.stage !== "created")
      return "Unresolved worktree reservation";
    if (agents.hasUnsealedWorkspace(r.projectId, ws))
      return "Workspace already in use";
    try {
      await provisioner.inspect(r.projectId, r.orchestraWorkspaceId, plan.id);
    } catch {
      return "Worktree is dirty, moved or no longer at its reserved baseline";
    }
    return;
  }
  private async comparisons(r: AutopilotRecord, g: WorkflowInstance) {
    if (!g.contests?.length) return [];
    const { agents, ledger, store, durable, host, provisioner } = this.d;
    const keys = scope(r);
    const barrier = planBarrier(g);
    const ids = new Set(
      g.contests.flatMap((c) => c.candidates.map((x) => x.id)),
    );
    const known = agents.listWorkflow(...keys, "all");
    const runs = new Map<string, typeof known>();
    for (const binding of known) {
      if (!ids.has(binding.taskId)) continue;
      const group = runs.get(binding.taskId);
      if (group) group.push(binding);
      else runs.set(binding.taskId, [binding]);
    }
    const passes = verifiedPasses(r, g, known, ledger, store, ids, durable);
    const comparisons = [];
    for (const c of g.contests) {
      const settled =
        settledComparison(g, c) &&
        !c.candidates.some((x) =>
          runs.get(x.id)?.some((b) => b.phase !== "sealed"),
        );
      const candidates = [];
      for (const x of c.candidates) {
        const t = g.tasks[x.id]!,
          pass = passes.get(x.id);
        const history = runs.get(x.id) ?? [];
        const run = history.find(
          (b) => b.runId === t.lastQc?.runId && b.phase === "sealed",
        );
        const evidence = run && ledger.evidence(run);
        const report =
          run &&
          evidence &&
          evidence.ref === run.evidenceRef &&
          evidence.sessionId === run.sessionId &&
          ledger.preparedTransition(run)?.details === evidence.text &&
          ledger.report(run);
        const usage = durable.usage(
          history.filter((b) => b.seat === "implementer" || b.seat === "qc"),
        );
        let blocked =
          barrier ??
          (c.winner
            ? "Already decided"
            : !settled
              ? "Wait for all reviews to settle"
              : !pass
                ? "A sealed writer, passing tests and independent QC PASS are required"
                : undefined);
        if (!blocked && pass && run) {
          const plan = provisioner.find(...keys, x.id);
          try {
            if (
              !plan ||
              plan.stage !== "created" ||
              run.workspaceId !== r.config.workspaces[x.id] ||
              ledger.findLaunch(run)?.contract?.version !==
                r.config.quality?.version ||
              (await requireCleanGit(host, plan.path)) !== pass.headSha ||
              (await gitValue(host, plan.path, [
                "symbolic-ref",
                "--quiet",
                "--short",
                "HEAD",
              ])) !== plan.branch
            )
              throw Error();
          } catch {
            blocked =
              "The candidate checkout no longer matches the reviewed commit";
          }
        }
        candidates.push({
          ...x,
          status:
            t.status === "ready" && t.attempts >= c.attemptLimit
              ? "attempts exhausted"
              : t.status,
          attempts: t.attempts,
          qc: t.lastQc,
          blocked,
          usage,
          verified: !!pass,
          ...(report && report.kind === "qc"
            ? {
                summary: report.summary,
                checks: report.checks,
                counterexample: report.counterexample,
              }
            : {}),
        });
      }
      const cancellable = !r.enabled && canCancelComparison(g, c) &&
        c.candidates.every(({id}) => !runs.has(id));
      comparisons.push({ target: c.target, winner: c.winner, candidates, cancellable });
    }
    return comparisons;
  }
  private async inspect(r: AutopilotRecord, g: WorkflowInstance) {
    const barrier = planBarrier(g);
    const tasks = [];
    for (const t of Object.values(g.tasks)) {
      const id = t.spec.id;
      tasks.push({
        id,
        title: t.spec.title,
        after: t.spec.dependsOn.map((d) => d.taskId),
        status: t.status,
        blocked: barrier ?? (await this.lockReason(r, g, id)),
        criteria: t.spec.acceptanceCriteria,
        requirements: t.spec.description,
      });
    }
    const comparisons = await this.comparisons(r, g);
    this.current(r, g);
    return {
      revision: g.revision,
      generation: r.generation,
      enabled: r.enabled,
      title: g.definition.title,
      tasks,
      comparisons,
      changes: g.changes ?? [],
      homeDecisions: this.d.supervisor.feedback(r),
      barrier,
      retired: g.retiredTaskIds ?? [],
      planner: r.config.models.planner,
      supervisor: r.config.recovery?.supervisor,
      remaining:
        (r.config.maxManagedWorktrees ?? 32) -
        new Set([
          ...Object.keys(r.config.workspaces),
          ...g.definition.tasks
            .filter((t) => t.kind === "implementation")
            .map((t) => t.id),
        ]).size,
    };
  }
  private async suggest(
    r: AutopilotRecord,
    g: WorkflowInstance,
    prompt: string,
  ) {
    const key = JSON.stringify(scope(r));
    const model = r.config.recovery?.supervisor;
    if (!model) throw Error("Supervisor is disabled for this workflow");
    const assertAdmitted = () => {
      this.current(r, g);
      check(!planBarrier(g), "Resolve the intervention first");
      const active = this.d.agents
        .listWorkflow(...scope(r), "all")
        .filter((b) => !["sealed", "failed", "settled"].includes(b.phase));
      check(
        active.length < (r.config.maxConcurrentRuns ?? 1),
        "Supervisor requires a free Run slot",
      );
    };
    assertAdmitted();
    check(
      !this.consultations.has(key),
      "A Supervisor consultation is already running",
    );
    this.consultations.add(key);
    try {
      const text = await requestRecoveryAdvice({
        scope: r,
        role: "supervisor",
        conversation:{purpose:"dag",permissions:g.definition.permissions},
        model,
        prompt,
        agents: this.d.agents,
        incidentId: "plan-" + randomUUID(),
        dataDirectory: this.d.host.dataDirectory,
        signal: this.d.host.lifetimeSignal,
        assertAdmitted,
      });
      assertAdmitted();
      return JSON.parse(text) as unknown;
    } finally {
      this.consultations.delete(key);
    }
  }
  consulting(r: AutopilotRecord) {
    return this.consultations.has(JSON.stringify(scope(r)));
  }
  /** Report from the same ledgers that admit work. A quiet or paused
   * scheduler is never by itself proof of a completed assignment. */
  async reportSnapshot(p: string, o: string, w: string) {
    const { store, ledger, permissions, agents, durable, supervisor } = this.d;
    const workflow = store.get(p, o, w),
      record = ledger.get(p, o, w);
    const approvals = permissions.list(p, o, w, true, agents);
    if (!record) return { workflow, approvals };
    const auto = supervisor.status(record, workflow);
    const diagnoses = [];
    for (const amendment of workflow.amendments) {
      const id = amendment.synthesisTaskId;
      if (amendment.status !== "activated" || !id) continue;
      const task = workflow.tasks[id];
      if (
        task?.status !== "done" ||
        task.parentTaskId !== amendment.targetTaskId
      )
        continue;
      const runId = internalRunId("task", id, task.attempts);
      const binding = agents.getRun(p, o, w, runId);
      if (
        binding?.taskId !== id ||
        binding.phase !== "sealed" ||
        !binding.requestId.startsWith("auto:") ||
        binding.seat !== "planner"
      )
        continue;
      const evidence = ledger.evidence(binding),
        report = ledger.report(binding);
      if (
        evidence?.kind === "synthesis" &&
        evidence.ref === binding.evidenceRef &&
        evidence.sessionId === binding.sessionId &&
        report?.kind === "task" &&
        ledger.preparedTransition(binding)?.details === evidence.text &&
        store.wasApplied(p, o, w, "auto:complete:" + runId)
      )
        diagnoses.push({
          amendment: amendment.id,
          runId,
          summary: report.summary,
        });
    }
    // An answered question keeps its lease until the scheduler consumes the
    // answer. Project only the identity needed to review a paused schedule.
    const queuedInputs: { taskId: string; runId: string; inputId: string }[] = [];
    const inputs = agents.listWorkflow(p, o, w, "active").flatMap(b => {
      const q = durable.waiting?.(b);
      if (!q || !currentInputRun(workflow, b)) return [];
      const { taskId, runId } = b;
      // Reporting can run between parking and the scheduler's first tick or
      // during the asynchronous consultation. Neither is an owner request.
      if (durable.reviewingInput?.(b)) return [];
      if (!durable.queued(b)) return [{ ...q, runId, taskId }];
      queuedInputs.push({ taskId, runId, inputId: q.id });
      return [];
    });
    const state = {
      workflow,
      approvals,
      auto,
      diagnoses,
      inputs,
      queuedInputs,
      canExtend: !auto.enabled && !agents.hasUnsealedAutomatedRun(p, o, w),
    };
    if (record.enabled || approvals.some((a) => a.state === "pending"))
      return state;
    if (workflow.rebuild?.phase === "applied" && state.canExtend && !record.settling &&
        !inputs.length && !queuedInputs.length && !agents.hasUnsealedWorkflow(p, o, w)) {
      const exhaustion = sealedExhaustion(workflow, record, agents.listWorkflow(p, o, w, "all"), ledger, store, durable);
      if (exhaustion) return { ...state, exhaustion };
    }
    const pending = workflow.contests?.some(
      (c) => !c.winner && settledComparison(workflow, c),
    );
    if (pending && !planBarrier(workflow)) {
      const comparisons = await this.comparisons(record, workflow);
      if (
        ledger.get(p, o, w)?.generation !== record.generation ||
        store.get(p, o, w).revision !== workflow.revision
      )
        return state;
      return {
        ...state,
        comparisons: comparisons.filter(
          (c) =>
            !c.winner &&
            c.candidates.every(
              (x) =>
                x.status === "passed" ||
                x.status === "needs_human" ||
                x.status === "attempts exhausted",
            ),
        ),
      };
    }
    const active = Object.values(workflow.tasks).filter(
      (t) => !sidelined(workflow, t.spec.id),
    );
    if (
      planBarrier(workflow) ||
      workflow.contests?.some((c) => !c.winner) ||
      !active.every((t) =>
        t.spec.kind === "implementation"
          ? ["integrated", "passed"].includes(t.status)
          : t.status === "done",
      )
    )
      return state;
    const known = agents.listWorkflow(p, o, w, "all");
    const ids = new Set(
      active
        .filter((t) => t.spec.kind === "implementation")
        .map((t) => t.spec.id),
    );
    const passes = verifiedPasses(
      record,
      workflow,
      known,
      ledger,
      store,
      ids,
      durable,
    );
    if (
      !mayComplete(
        ids.size,
        [...ids].filter((id) => passes.has(id)).length,
        !record.enabled,
        known.some((b) => b.phase !== "sealed"),
      )
    )
      return { ...state, unverified: true };
    const results = [...passes].map(([taskId, qc]) => {
      const binding = known.find((b) => b.runId === qc.runId)!;
      return {
        taskId,
        runId: qc.runId,
        headSha: qc.headSha,
        summary: ledger.report(binding)?.summary,
      };
    });
    return { ...state, results };
  }
  async execute(
    op: string,
    p: string,
    o: string,
    w: string,
    root: string,
    input: Record<string, unknown>,
  ) {
    const { store, ledger, host, engine } = this.d;
    const r = ledger.get(p, o, w),
      g = store.get(p, o, w);
    const policy = productionPolicy(host.dataDirectory);
    if (
      policy?.mode !== "local-owner" ||
      !r?.config.managedWorktrees ||
      !r.config.quality ||
      r.config.publication ||
      r.config.finalization
    )
      throw Error("Select a managed local Studio workflow");
    assertProductionConfig(policy, r.config, g.definition);
    if (op === "auto.plan.info") return this.inspect(r, g);
    check(
      r.generation === input.generation && g.revision === input.revision,
      "Plan or scheduling changed. Review again.",
    );
    this.current(r, g);
    if (op === "auto.plan.suggest" && typeof input.prompt === "string")
      return this.suggest(r, g, input.prompt);
    const a = input.action as PlanAction;
    check(
      a && ["revise_future", "compare_future", "adopt_future", "cancel_comparison"].includes(a.type),
      "Unsupported change",
    );
    const admitted =
      a.type === "compare_future"
        ? { ...a, attemptLimit: r.config.maxAttempts }
        : a;
    const next = applyAction(g, admitted, g.updatedAt);
    validateExecutionPlan(next, r.config);
    const change = next.changes!.at(-1)!;
    for (const t of change.after)
      makeContract(r.config.quality, w, t, 1, "implementation");
    const verify = async () => {
      this.current(r, g);
      for (const spec of change.before) {
        const reason = await this.lockReason(
          r,
          g,
          spec.id,
          a.type === "adopt_future" || a.type === "cancel_comparison",
        );
        if (reason) throw Error(spec.id + ": " + reason);
      }
      if (a.type === "compare_future") {
        // Every existing consumer must still be safe to redirect on selection.
        for (const t of Object.values(g.tasks)) {
          if (!t.spec.dependsOn.some((d) => d.taskId === a.target)) continue;
          const reason = await this.lockReason(r, g, t.spec.id, true);
          if (reason) throw Error(t.spec.id + ": " + reason);
        }
        const original = this.d.provisioner.find(p, o, w, a.target);
        if (original)
          check(
            original.baseSha === (await requireCleanGit(host, root)),
            "Alternatives require the same starting commit",
          );
      }
      if (a.type === "cancel_comparison") {
        const group = (await this.comparisons(r, g)).find(c => c.target === a.target);
        check(group?.cancellable, "Pause scheduling and check that no alternative has started.");
      }
      if (a.type === "adopt_future") {
        const c = (await this.comparisons(r, g)).find(
          (c) => c.target === a.target,
        );
        const chosen = c?.candidates.find((x) => x.id === a.winner);
        check(
          chosen && !chosen.blocked,
          chosen?.blocked ?? "Candidate unavailable",
        );
      }
      this.current(r, g);
    };
    if (op === "auto.plan.preview") {
      await verify();
      return {
        change,
        contest: next.contests?.find(
          (c) =>
            c.created === next.revision || c.winner?.revision === next.revision,
        ),
      };
    }
    if (
      op !== "auto.plan.apply" ||
      typeof input.commandId !== "string" ||
      !/^plan-[a-f0-9-]{36}$/.test(input.commandId)
    )
      throw Error("A reviewed change is required");
    const command = input.commandId;
    const saved = await engine.withAdmissionLock(r, async () => {
      await verify();
      // Stop new admissions before the durable graph write. A crash between
      // these stores can only leave a paused workflow, never a partial launch.
      ledger.setStatus(
        p,
        o,
        w,
        false,
        "Plan updated. Resume after checking the DAG.",
      );
      return store.act(p, o, w, g.revision, command, admitted);
    });
    if (r.enabled && ledger.get(p, o, w)?.generation === r.generation + 1) {
      try {
        await this.d.start(p, o, w, root);
      } catch {
        return {
          revision: saved.revision,
          enabled: false,
          warning: "Saved. Review provisioning and resume from the DAG.",
        };
      }
    }
    return { revision: saved.revision, enabled: ledger.get(p, o, w)?.enabled };
  }
}
