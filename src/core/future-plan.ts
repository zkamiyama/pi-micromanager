import type { TaskSpec, TaskState, WorkflowInstance } from "./workflow.js";

export interface FuturePlan {
  reason: string;
  add: {
    id: string;
    title: string;
    requirements: string;
    criteria: string[];
    after: string[];
  }[];
  remove: string[];
  rewire: { id: string; after: string[] }[];
}
export interface RevisionNote {
  revision: number;
  source: "home" | "supervisor";
  reason: string;
  before: TaskSpec[];
  after: TaskSpec[];
}

function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error("Future plan: " + message);
}
function shape(x: unknown, keys: string[]) {
  ensure(
    x &&
      typeof x === "object" &&
      !Array.isArray(x) &&
      Object.keys(x).length === keys.length &&
      keys.every((k) => Object.hasOwn(x, k)),
    "unexpected or missing fields",
  );
}
function ids(xs: string[]) {
  ensure(
    Array.isArray(xs) &&
      xs.length <= 32 &&
      new Set(xs).size === xs.length &&
      xs.every(
        (x) =>
          typeof x === "string" &&
          /^[a-z][a-z0-9-]{0,63}$/.test(x) &&
          !["constructor", "prototype"].includes(x) &&
          !x.startsWith("mm-"),
      ),
    "invalid or repeated task IDs",
  );
}
export function editable(t: TaskState | undefined): boolean {
  return (
    !!t &&
    t.spec.kind === "implementation" &&
    !t.spec.systemPurpose &&
    !t.parentTaskId &&
    ["ready", "blocked"].includes(t.status) &&
    !t.attempts &&
    !t.qcRounds &&
    !t.lastQc &&
    !t.pendingWork
  );
}
export function planBarrier(g: WorkflowInstance): string | undefined {
  if (g.tasks["mm-final-integration"]) return "Final integration has started";
  if (
    g.amendments.some((a) => !["cancelled", "completed"].includes(a.status)) ||
    Object.values(g.tasks).some((t) => t.status === "held")
  )
    return "Resolve the human intervention first";
  return undefined;
}
/** Only the host supplies the source and revision. Dependency gates cannot be
 * weakened by re-listing an existing edge. No agent chooses a role or tool. */
export function reviseFuture(
  g: WorkflowInstance,
  plan: FuturePlan,
  source: RevisionNote["source"],
): string {
  const barrier = planBarrier(g);
  ensure(!barrier, barrier ?? "");
  ensure(source === "home" || source === "supervisor", "invalid source");
  shape(plan, ["reason", "add", "remove", "rewire"]);
  ensure(
    typeof plan.reason === "string" &&
      plan.reason.trim() &&
      plan.reason.length <= 750 &&
      JSON.stringify(plan).length <= 32000,
    "bounded reason and change set required",
  );
  ensure(
    Array.isArray(plan.add) &&
      Array.isArray(plan.rewire) &&
      Array.isArray(plan.remove),
    "arrays required",
  );
  const touched = [
    ...plan.remove,
    ...plan.rewire.map((x) => x.id),
    ...plan.add.map((x) => x.id),
  ];
  ids(touched);
  ensure(touched.length, "empty proposal");
  const retired = new Set(g.retiredTaskIds);
  for (const id of [...plan.remove, ...plan.rewire.map((x) => x.id)])
    ensure(
      editable(g.tasks[id]) && !contestFor(g, id),
      id + " is missing, protected or already started",
    );
  const before = g.definition.tasks.filter((t) => touched.includes(t.id));
  for (const id of plan.remove) {
    delete g.tasks[id];
    retired.add(id);
  }
  g.retiredTaskIds = [...retired];
  ensure(retired.size <= 512, "retired identity budget exhausted");
  g.definition.tasks = g.definition.tasks.filter(
    (t) => !plan.remove.includes(t.id),
  );
  for (const item of plan.add) {
    shape(item, ["id", "title", "requirements", "criteria", "after"]);
    ensure(
      !Object.hasOwn(g.tasks, item.id) && !retired.has(item.id),
      "cannot reuse " + item.id,
    );
    ensure(
      typeof item.requirements === "string" && Array.isArray(item.criteria),
      "criteria and requirements required",
    );
    const spec: TaskSpec = {
      id: item.id,
      title: item.title,
      description: item.requirements,
      acceptanceCriteria: [...item.criteria],
      role: "implementer",
      kind: "implementation",
      dependsOn: [],
    };
    g.tasks[item.id] = { spec, status: "blocked", attempts: 0, qcRounds: 0 };
    g.definition.tasks.push(spec);
  }
  for (const item of plan.rewire) shape(item, ["id", "after"]);
  for (const { id, after } of [...plan.add, ...plan.rewire]) {
    ids(after);
    const prev = g.tasks[id]!.spec;
    const spec: TaskSpec = {
      ...prev,
      dependsOn: after.map((taskId) => {
        ensure(
          g.tasks[taskId]?.spec.kind === "implementation",
          "unknown or protected dependency " + taskId,
        );
        const c = contestFor(g, taskId);
        ensure(
          !c || (c.winner?.id ?? c.target) === taskId,
          "cannot depend on an unselected alternative",
        );
        const old = prev.dependsOn.find((d) => d.taskId === taskId);
        return {
          taskId,
          gate: old?.gate === "integrated" ? "integrated" : "qc_passed",
        };
      }),
    };
    // SQLite round trips break object aliasing between these projections.
    g.tasks[id]!.spec = spec;
    g.definition.tasks[g.definition.tasks.findIndex((t) => t.id === id)] = spec;
  }
  const after = g.definition.tasks.filter((t) => touched.includes(t.id));
  ensure(JSON.stringify(before) !== JSON.stringify(after), "no change");
  ensure(
    g.definition.tasks.some((t) => t.kind === "implementation"),
    "cannot remove every implementation",
  );
  note(g, source, plan.reason, before, after);
  return source + " revised " + touched.join(", ") + ". " + plan.reason;
}

export type PlanSource = RevisionNote["source"];
export interface Contest {
  target: string;
  candidates: { id: string; approach: string }[];
  created: number;
  attemptLimit: number;
  winner?: {
    id: string;
    runId: string;
    headSha: string;
    reason: string;
    source: PlanSource;
    revision: number;
  };
}
export type PlanAction =
  | { type: "revise_future"; source: PlanSource; plan: FuturePlan }
  | {
      type: "compare_future";
      source: PlanSource;
      target: string;
      attemptLimit: number;
      approaches: string[];
      reason: string;
    }
  | {
      type: "adopt_future";
      source: PlanSource;
      target: string;
      winner: string;
      runId: string;
      headSha: string;
      reason: string;
    };

export function contestFor(g: WorkflowInstance, id: string) {
  return g.contests?.find((c) => c.candidates.some((x) => x.id === id));
}
/** The original ID is a closed gate until the owner chooses a sealed result.
 * Retain every attempt, including losing ones, for the journal. */
export function canPropagate(g: WorkflowInstance, id: string) {
  const contest = contestFor(g, id);
  if (!contest) return true;
  const selected = contest.winner,
    task = g.tasks[id],
    qc = task?.lastQc;
  return (
    selected?.id === id &&
    qc?.verdict === "pass" &&
    qc.attempt === task?.attempts &&
    qc.runId === selected.runId &&
    qc.headSha === selected.headSha
  );
}
export function sidelined(g: WorkflowInstance, id: string) {
  const winner = contestFor(g, id)?.winner;
  return !!winner && winner.id !== id;
}
export function settledComparison(g: WorkflowInstance, c: Contest) {
  return c.candidates.every((x) => {
    const t = g.tasks[x.id]!;
    return (
      ["passed", "needs_human"].includes(t.status) ||
      (t.status === "ready" && t.attempts >= c.attemptLimit)
    );
  });
}
export function canStartRole(g: WorkflowInstance, t: TaskState): boolean {
  const running = Object.values(g.tasks).filter(
    (x) => x.status === "running" && x.spec.role === t.spec.role,
  );
  if (running.length < g.definition.maxParallelByRole[t.spec.role]) return true;
  // Owner-reviewed alternatives can share the two Studio Run slots. Do not
  // raise the limit for unrelated work, diagnostics or subsequent steps.
  const contest = contestFor(g, t.spec.id);
  return (
    !!contest &&
    !contest.winner &&
    running.length === 1 &&
    contestFor(g, running[0]!.spec.id) === contest
  );
}
function note(
  g: WorkflowInstance,
  source: PlanSource,
  reason: string,
  before: TaskSpec[],
  after: TaskSpec[],
) {
  ensure(source === "home" || source === "supervisor", "invalid source");
  ensure(
    typeof reason === "string" &&
      reason.trim() &&
      reason.length <= 750 &&
      !reason.includes("\0"),
    "bounded reason required",
  );
  g.changes = [
    ...(g.changes ?? []).slice(-19),
    { revision: g.revision + 1, source, reason, before, after },
  ];
}
export function changeContest(
  g: WorkflowInstance,
  a: Exclude<PlanAction, { type: "revise_future" }>,
) {
  const barrier = planBarrier(g);
  ensure(!barrier, barrier ?? "");
  ids([a.target]);
  if (a.type === "compare_future") {
    shape(a, [
      "type",
      "source",
      "target",
      "approaches",
      "reason",
      "attemptLimit",
    ]);
    ensure(
      Number.isSafeInteger(a.attemptLimit) &&
        a.attemptLimit >= 1 &&
        a.attemptLimit <= 10,
      "invalid attempt limit",
    );
    const original = g.tasks[a.target];
    ensure(
      original && editable(original) && !contestFor(g, a.target),
      "expected an unstarted independent task",
    );
    ensure(
      Array.isArray(a.approaches) &&
        a.approaches.length >= 2 &&
        a.approaches.length <= 3 &&
        a.approaches.every(
          (x) =>
            typeof x === "string" &&
            x.trim() &&
            x.length <= 500 &&
            !x.includes("\0"),
        ) &&
        new Set(a.approaches.map((x) => x.trim())).size === a.approaches.length,
      "provide two or three distinct approaches",
    );
    const candidates = a.approaches.map((approach, i) => ({
      id: i ? a.target + "-alt-" + (i + 1) : a.target,
      approach,
    }));
    ids(candidates.map((x) => x.id));
    const after = [original.spec];
    for (const { id } of candidates.slice(1)) {
      ensure(
        !Object.hasOwn(g.tasks, id) && !g.retiredTaskIds?.includes(id),
        "cannot reuse " + id,
      );
      const spec = { ...structuredClone(original.spec), id };
      g.definition.tasks.push(spec);
      g.tasks[id] = { spec, status: "blocked", attempts: 0, qcRounds: 0 };
      after.push(spec);
    }
    (g.contests ??= []).push({
      target: a.target,
      candidates,
      created: g.revision + 1,
      attemptLimit: a.attemptLimit,
    });
    note(g, a.source, a.reason, [original.spec], after);
    return a.source + " opened alternatives for " + a.target + ". " + a.reason;
  }
  shape(a, [
    "type",
    "source",
    "target",
    "winner",
    "runId",
    "headSha",
    "reason",
  ]);
  const c = g.contests?.find((x) => x.target === a.target);
  ensure(
    c && !c.winner && c.candidates.some((x) => x.id === a.winner),
    "unknown or decided comparison",
  );
  ensure(settledComparison(g, c), "wait for all candidate reviews");
  const t = g.tasks[a.winner]!,
    qc = t.lastQc;
  ensure(
    t.status === "passed" &&
      qc?.verdict === "pass" &&
      qc.attempt === t.attempts &&
      qc.runId === a.runId &&
      qc.headSha === a.headSha,
    "winner must match the current QC PASS",
  );
  const before: TaskSpec[] = [],
    after: TaskSpec[] = [];
  for (const child of Object.values(g.tasks)) {
    if (!child.spec.dependsOn.some((d) => d.taskId === a.target)) continue;
    ensure(editable(child), "dependent work already started");
    before.push(child.spec);
    child.spec = {
      ...child.spec,
      dependsOn: child.spec.dependsOn.map((d) =>
        d.taskId === a.target ? { ...d, taskId: a.winner } : d,
      ),
    };
    g.definition.tasks[
      g.definition.tasks.findIndex((x) => x.id === child.spec.id)
    ] = child.spec;
    after.push(child.spec);
  }
  c.winner = {
    id: a.winner,
    runId: a.runId,
    headSha: a.headSha,
    reason: a.reason,
    source: a.source,
    revision: g.revision + 1,
  };
  note(g, a.source, a.reason, before, after);
  return (
    a.source + " selected " + a.winner + " at " + a.headSha + ". " + a.reason
  );
}
