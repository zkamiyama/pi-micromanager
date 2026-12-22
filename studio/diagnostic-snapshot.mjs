import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { lstatSync, readdirSync, readFileSync, statfsSync } from "node:fs";
import { availableParallelism, freemem, totalmem, loadavg } from "node:os";
import {
  id,
  number,
  date,
  choice,
  history,
  privateState,
} from "./diagnostics.mjs";

const sha = (x) =>
  typeof x === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(x)
    ? x
    : undefined;
const role = (x) => choice(x, "home planner implementer qc reviewer architect host");
const actions =
  "start implementation_finished qc_finalized arm_diagnosis request_intervention plan_intervention cancel_amendment complete resume_after_diagnosis extend_qc_budget resolve_cascade integrate prepare_final_integration final_merge_confirmed revise_future compare_future adopt_future cancel_comparison";
const time = (a, b) => (a.at ?? "").localeCompare(b.at ?? "");
function testEvidence(details) {
  const host = details?.split(" privateDiagnostic=", 1)[0] ?? "";
  const info = { exit: number(Number(/ exit=(\d+) /.exec(host)?.[1])) };
  const part = host.split(" redactedFailure=")[1];
  if (part)
    try {
      const result = JSON.parse(part);
      info.compilerCodes = result.compilerCodes
        .filter((x) => typeof x === "string" && /^TS[0-9]{4,5}$/.test(x))
        .slice(0, 12);
      info.failedTests = result.failedTests
        .slice(0, 12)
        .map((x) => number(x.number));
      info.truncated = result.outputTruncated === true;
    } catch {
      info.incomplete = true;
    }
  return info;
}
function build() {
  try {
    const git = new URL("../.git/", import.meta.url);
    let ref = readFileSync(new URL("HEAD", git), "utf8").trim();
    if (/^ref: refs\/heads\/[\w/-]+$/.test(ref))
      ref = readFileSync(new URL(ref.slice(5), git), "utf8").trim();
    return sha(ref);
  } catch {
    try {
      return sha(
        readFileSync(
          new URL("../BUILD_COMMIT", import.meta.url),
          "utf8",
        ).trim(),
      );
    } catch {
      return undefined;
    }
  }
}
export function collect(state, projects, dropped = 0) {
  privateState(state);
  const gaps = new Set(),
    timeline = history(state, gaps),
    workflow = [],
    agents = [],
    git = [],
    orchestrator = [],
    findings = [],
    usage = [],
    approvals = [],
    routes = [],
    inbox = new Map();
  const environment = {
    at: new Date().toISOString(),
    version: JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url)),
    ).version,
    commit: build(),
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    sqlite: process.versions.sqlite,
    cpus: availableParallelism(),
    load: loadavg(),
    freeMemory: freemem(),
    totalMemory: totalmem(),
  };
  try {
    const fs = statfsSync(state);
    environment.freeDisk = fs.bavail * fs.bsize;
  } catch {
    gaps.add("disk");
  }
  let budget = 4200000;
  function read(dir, file, queries) {
    const path = join(dir, file);
    let db;
    try {
      const st = lstatSync(path, { throwIfNoEntry: false });
      if (!st) {
        if (
          ["workflows.sqlite", "agents.sqlite", "autopilot.sqlite"].includes(
            file,
          )
        )
          gaps.add(file);
        return;
      }
      for (const suffix of ["", "-wal", "-shm", "-journal"]) {
        const s = lstatSync(path + suffix, { throwIfNoEntry: false });
        if (s && (!s.isFile() || s.nlink !== 1 || s.uid !== process.getuid()))
          throw Error();
      }
      db = new DatabaseSync(path, { readOnly: true, allowExtension: false });
      db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN");
      for (const [sql, fn, limit = 150] of queries) {
        try {
          let count = 0;
          const query =
            file === "git-convergence.sqlite" &&
            db
              .prepare("PRAGMA table_info(auto_git_convergence)")
              .all()
              .some((c) => c.name === "result_sha")
              ? sql.replace(
                  "baseline_sha,state",
                  "baseline_sha,result_sha,state",
                )
              : sql;
          for (const row of db
            .prepare(query + " LIMIT " + (limit + 1))
            .iterate()) {
            if (++count > limit || budget <= 0) {
              gaps.add(file + " truncated");
              break;
            }
            budget -= JSON.stringify(row).length;
            try {
              fn(row);
            } catch {
              gaps.add(file);
            }
          }
        } catch {
          gaps.add(file);
        }
      }
    } catch {
      gaps.add(file);
    } finally {
      try {
        db?.close();
      } catch {
        gaps.add(file);
      }
    }
  }
  const use = (dir, file, project) =>
    read(dir, file, [
      [
        "SELECT workflow,seat,provider,model,count(*) calls,count(input) measured,sum(input) tokensIn,sum(output) tokensOut,sum(cache_read) cacheRead,sum(cache_write) cacheWrite FROM model_usage GROUP BY workflow,seat,provider,model",
        (r) =>
          usage.push({
            project,
            workflow: id(r.workflow),
            seat: role(r.seat),
            provider: id(r.provider),
            model: id(r.model),
            calls: number(r.calls),
            measured: number(r.measured),
            tokensIn: number(r.tokensIn),
            tokensOut: number(r.tokensOut),
            cacheRead: r.cacheRead === null ? null : number(r.cacheRead),
            cacheWrite: r.cacheWrite === null ? null : number(r.cacheWrite),
          }),
      ],
    ]);
  use(state, "planner-usage.sqlite");
  read(state, "home.sqlite", [
    [
      "SELECT project,workflow,sequence FROM routes LEFT JOIN report_inbox USING(scope) ORDER BY routes.rowid DESC",
      (r) =>
        inbox.set(id(r.project) + ":" + id(r.workflow), number(r.sequence)),
      2000,
    ],
  ]);
  const dirs =
    projects ??
    readdirSync(state)
      .filter((x) => /^host-[a-z0-9-]+$/.test(x))
      .map((x) => x.slice(5));
  if (
    !projects &&
    lstatSync(join(state, "workflows.sqlite"), { throwIfNoEntry: false })
  )
    dirs.unshift("");
  if (dirs.length > 32) gaps.add("project limit");
  for (const name of dirs.slice(0, 32)) {
    if (name && !/^[a-z0-9-]+$/.test(name)) continue;
    const dir = name ? join(state, "host-" + name) : state,
      project = id(name);
    try {
      privateState(dir);
    } catch {
      gaps.add("project directory");
      continue;
    }
    const scope = (r) => ({
      project,
      workflow: id(r.workflow_id),
      task: id(r.task_id),
      run: id(r.run_id),
    });
    read(dir, "workflows.sqlite", [
      [
        "SELECT id,revision,updated_at,substr(state_json,1,2000000) body FROM workflows ORDER BY updated_at DESC",
        (r) => {
          const w = JSON.parse(r.body),
            key = { project, workflow: id(r.id) },
            tasks = Object.entries(w.tasks).map(([k, t]) => ({
              task: id(k),
              status: choice(
                t.status,
                "blocked ready running awaiting_qc held passed integrated done needs_human",
              ),
              attempts: number(t.attempts),
              qcRounds: number(t.qcRounds),
              verdict: choice(t.lastQc?.verdict, "pass fail inconclusive"),
              head: sha(t.pendingWork?.headSha ?? t.lastQc?.headSha),
              dependencies: t.spec.dependsOn?.map((d) => ({
                task: id(d.taskId),
                gate: choice(
                  d.gate,
                  "completed qc_passed integrated qc_finalized",
                ),
              })),
            }));
          workflow.push({
            ...key,
            revision: number(r.revision),
            at: date(r.updated_at),
            tasks,
          });
          for (const e of w.events.slice(-200))
            orchestrator.push({
              ...key,
              at: date(e.at),
              revision: number(e.revision),
              kind: choice(e.type, actions),
            });
        },
      ],
    ]);
    read(dir, "agents.sqlite", [
      [
        "SELECT workflow_id,task_id,run_id,seat,phase,model,provider,abort_requested,created_at,updated_at FROM execution_runs ORDER BY updated_at DESC",
        (r) =>
          agents.push({
            ...scope(r),
            seat: role(r.seat),
            phase: choice(
              r.phase,
              "reserved created connected configured running settled sealed failed blocked uncertain",
            ),
            abort: r.abort_requested === 1,
            model: id(r.model),
            provider: id(r.provider),
            created: date(r.created_at),
            at: date(r.updated_at),
          }),
      ],
      [
        "SELECT workflow_id,task_id,run_id,kind,at FROM execution_activity JOIN execution_runs USING(session_id) WHERE kind!='message_delta' ORDER BY id DESC",
        (r) =>
          timeline.push({
            ...scope(r),
            kind: choice(
              r.kind,
              "agent_started agent_settled message_completed tool_started tool_finished model_changed error",
            ),
            at: date(r.at),
          }),
        300,
      ],
    ]);
    const auto = new Map();
    read(dir, "autopilot.sqlite", [
      [
        "SELECT workflow_id,enabled,generation,substr(status,1,1000) status,updated_at FROM autopilots ORDER BY updated_at DESC",
        (r) =>
          auto.set(id(r.workflow_id), {
            enabled: r.enabled === 1,
            hints: [
              "paused",
              "permission",
              "approval",
              "denied",
              "waiting",
              "failed",
              "error",
              "attempt",
              "budget",
              "dirty",
              "git",
              "model",
              "test",
              "qc",
              "worktree",
              "timeout",
              "complete",
            ].filter((x) => r.status.toLowerCase().includes(x)),
            generation: number(r.generation),
            at: date(r.updated_at),
          }),
      ],
      [
        "SELECT workflow_id,sequence,pending,dirty,revision FROM report_routes ORDER BY rowid DESC",
        (r) =>
          routes.push({
            ...scope(r),
            sequence: number(r.sequence),
            received: inbox.get(project + ":" + id(r.workflow_id)),
            pending: r.pending === 1,
            dirty: r.dirty === 1,
            revision: number(r.revision),
          }),
      ],
      [
        "SELECT workflow_id,run_id,kind,created_at,action_json->>'$.taskId' task_id,action_json->>'$.headSha' head,action_json->>'$.testsPassed' passed,action_json->>'$.verdict' verdict,case when kind='implementation' then substr(details,1,8192) end details FROM autopilot_prepared ORDER BY created_at DESC",
        (r) =>
          git.push({
            ...scope(r),
            kind: choice(r.kind, "implementation qc diagnosis synthesis"),
            at: date(r.created_at),
            head: sha(r.head),
            ...testEvidence(r.details),
            testsPassed: r.passed == null ? undefined : r.passed === 1,
            verdict: choice(r.verdict, "pass fail inconclusive"),
          }),
      ],
      [
        "SELECT scope->>2 workflow_id,entry->>'$.at' at,entry->>'$.event' event,entry->>'$.taskId' task_id,entry->>'$.runId' run_id FROM recovery_events ORDER BY rowid DESC",
        (r) =>
          orchestrator.push({
            ...scope(r),
            kind: "recovery",
            action: choice(
              r.event,
              "nudge review failed stale progress retry pause escalate",
            ),
            at: date(r.at),
          }),
      ],
    ]);
    read(dir, "workflow-permissions.sqlite", [
      [
        "SELECT workflow_id,task_id,run_id,action,state,head_sha,updated_at FROM workflow_approvals ORDER BY updated_at DESC",
        (r) =>
          approvals.push({
            ...scope(r),
            at: date(r.updated_at),
            action: choice(
              r.action,
              "git.integrate git.commit git.push github.pr.create github.pr.merge deploy.production",
            ),
            state: choice(r.state, "pending approved rejected stale"),
            head: sha(r.head_sha),
          }),
      ],
    ]);
    read(dir, "integration.sqlite", [
      [
        "SELECT workflow_id,task_id,source_sha,target_head,state,revision FROM integration_previews ORDER BY rowid DESC",
        (r) =>
          git.push({
            ...scope(r),
            kind: "integration",
            source: sha(r.source_sha),
            target: sha(r.target_head),
            revision: number(r.revision),
            state: choice(r.state, "prepared confirmed"),
          }),
      ],
    ]);
    read(dir, "git-convergence.sqlite", [
      [
        "SELECT workflow_id,source_task_id,target_task_id task_id,qc_run_id run_id,source_sha,baseline_sha,state,updated_at FROM auto_git_convergence ORDER BY updated_at DESC",
        (r) =>
          git.push({
            ...scope(r),
            kind: "convergence",
            at: date(r.updated_at),
            from: id(r.source_task_id),
            source: sha(r.source_sha),
            baseline: sha(r.baseline_sha),
            result: sha(r.result_sha),
            state: choice(r.state, "reserved completed"),
          }),
      ],
    ]);
    read(dir, "publication.sqlite", [
      [
        "SELECT workflow_id,task_id,qc_run_id run_id,sha,state,action,updated_at FROM publication_operations ORDER BY updated_at DESC",
        (r) =>
          git.push({
            ...scope(r),
            kind: "publication",
            at: date(r.updated_at),
            head: sha(r.sha),
            state: choice(r.state, "reserved scheduled waiting completed"),
            action: choice(
              r.action,
              "git.push github.pr.create github.pr.ready github.pr.merge",
            ),
          }),
      ],
    ]);
    read(dir, "worktree-provisions.sqlite", [
      [
        "SELECT workflow_id,task_id,revision,stage,base_sha FROM worktree_plans ORDER BY rowid DESC",
        (r) =>
          git.push({
            ...scope(r),
            kind: "worktree",
            revision: number(r.revision),
            state: choice(r.stage, "prepared reserved created"),
            baseline: sha(r.base_sha),
          }),
      ],
    ]);
    read(dir, "quick-launch.sqlite", [
      [
        "SELECT workflow_id,run_id,phase,updated_at FROM quick_goals ORDER BY updated_at DESC",
        (r) =>
          orchestrator.push({
            ...scope(r),
            kind: "quick",
            phase: choice(
              r.phase,
              "reserved planning starting running paused finished needs_attention cancelled",
            ),
            at: date(r.updated_at),
          }),
      ],
    ]);
    use(dir, "run-safety.sqlite", project);
    for (const w of workflow.filter((w) => w.project === project)) {
      w.automation = auto.get(w.workflow);
      const same = (x) => x.project === project && x.workflow === w.workflow;
      const finding = (kind) =>
        findings.push({
          kind,
          project,
          workflow: w.workflow,
          revision: w.revision,
        });
      if (w.tasks.some((t) => ["held", "needs_human"].includes(t.status)))
        finding("human_gate");
      if (
        w.automation?.enabled === false &&
        w.tasks.some((t) =>
          ["ready", "running", "awaiting_qc"].includes(t.status),
        ) &&
        approvals.some((a) => same(a) && a.state === "approved")
      )
        finding("approved_while_disabled");
      if (
        w.automation?.enabled &&
        w.tasks.some((t) => t.status === "ready") &&
        !w.tasks.some((t) => t.status === "running") &&
        Date.now() - Date.parse(w.at) > 600000
      )
        finding("ready_without_running_10m_since_revision");
    }
  }
  for (const a of agents)
    if (["failed", "uncertain", "blocked"].includes(a.phase))
      findings.push({
        kind: "check_run",
        project: a.project,
        workflow: a.workflow,
        run: a.run,
        phase: a.phase,
      });
  for (const r of routes)
    if (
      r.pending ||
      r.dirty ||
      (r.sequence > 0 && r.sequence !== (r.received ?? 0))
    )
      findings.push({
        kind: "check_home_delivery",
        project: r.project,
        workflow: r.workflow,
      });
  timeline.push(
    ...orchestrator,
    ...git.filter((x) => x.at),
    ...agents.map((a) => ({ ...a, kind: "run_snapshot" })),
    ...approvals.map((a) => ({ ...a, kind: "approval_snapshot" })),
  );
  timeline.sort(time);
  const diagnostics = {
    schema: 1,
    dropped,
    gaps: [...gaps],
    findings,
    routes,
    approvals,
    usage,
  };
  return {
    environment,
    diagnostics,
    workflow,
    agents,
    git,
    orchestrator: orchestrator.sort(time),
    timeline,
  };
}
