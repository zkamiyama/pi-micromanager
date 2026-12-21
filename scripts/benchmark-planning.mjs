// Synthetic end-to-end Studio "plan" benchmark. Run with Node >=24 after tsc.
// Usage: node scripts/benchmark-planning.mjs <built checkout> [projects=2] [dagsPerProject=120] [iterations=31] [activitiesPerRun=60] [runsPerDag=2]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { DatabaseSync, StatementSync } from "node:sqlite";
import assert from "node:assert/strict";
const root = resolve(process.argv[2] ?? ".");
const [nProjects = 2, nDags = 120, samples = 31, nActivity = 60, nRuns = 2] =
  process.argv.slice(3).map(Number);
for (const n of [nProjects, nDags, samples, nActivity, nRuns])
  assert(Number.isSafeInteger(n) && n >= 0);
assert(nProjects >= 1 && nProjects <= 32 && samples >= 1 && nRuns <= 40);
const { workspace, definition } = await import(
  pathToFileURL(join(root, "studio/workspace.mjs"))
);
const { projectProfile } = await import(
  pathToFileURL(join(root, "studio/profiles.mjs"))
);
const { WorkflowStore } = await import(
  pathToFileURL(join(root, "dist/core/store.js"))
);
const { AutopilotLedger, automationScope } = await import(
  pathToFileURL(join(root, "dist/automation/ledger.js"))
);
const { PermissionLedger } = await import(
  pathToFileURL(join(root, "dist/automation/permissions.js"))
);
const hash = (x) => createHash("sha256").update(x).digest("hex");
const steps = Array.from({ length: 4 }, (_, i) => ({
  title: "Step " + (i + 1),
  requirements: "Persist the selected summary",
  constraints: "Offline",
  nonGoals: "No external calls",
  criteria: ["Changes are saved", "Existing tests pass"],
  after: i === 3 ? [2, 3] : i ? [1] : [],
}));
assert(nDags <= 1000 && samples <= 500 && nActivity <= 60);
const basedir = mkdtempSync(join(tmpdir(), "pi-plan-bench-"));
const modelAuthFile = join(basedir, "auth.json");
writeFileSync(modelAuthFile, "{}", { mode: 0o600 });
const cfg = {
  modelAuthFile,
  state: join(basedir, "state"),
  projects: {},
  models: [{ provider: "faux", model: "faux-1" }],
};
const expected = [];
function seed(project, path) {
  const where = join(cfg.state, "host-" + project);
  const p = hash(path).slice(0, 16),
    o = "main";
  const workflows = new WorkflowStore(join(where, "workflows.sqlite"));
  const ledger = new AutopilotLedger(join(where, "autopilot.sqlite"));
  const approvals = new PermissionLedger(
    join(where, "workflow-permissions.sqlite"),
    workflows,
    ledger,
  );
  const permissions = new DatabaseSync(
    join(where, "workflow-permissions.sqlite"),
  );
  const db = new DatabaseSync(join(where, "agents.sqlite"));
  const auto = {
    ...projectProfile(cfg, project),
    runtime: "durable",
    managedWorktrees: true,
    convergenceMode: "parallel",
    maxConcurrentRuns: 4,
    maxManagedWorktrees: 32,
    workspaces: { "step-1": "linked" },
  };
  const add = db.prepare(
    "INSERT INTO execution_runs(project_id,orchestra_workspace_id,workspace_id,workflow_id,task_id,run_id,seat,request_id,session_id,phase,created_at,updated_at) VALUES(?,'main','linked',?,'step-1',?,?,?,?, 'sealed',?,?)",
  );
  const record = db.prepare(
    "INSERT INTO execution_activity(project_id,orchestra_workspace_id,session_id,kind,text,at) VALUES(?,'main',?,'assistant',?,?)",
  );
  const extra = permissions.prepare(
    "INSERT INTO workflow_approvals(id,scope,workflow_id,task_id,action,run_id,head_sha,target,fingerprint,state,created_at,updated_at) VALUES(?,?,?,'step-1','git.commit','old','pre-commit','linked',?,?,?,?)",
  );
  const tasks = [];
  try {
    db.exec("BEGIN");
    for (let i = 0; i < nDags; i++) {
      const id = "dag-" + i,
        title = project + " / " + id,
        ts = Date.UTC(2025, 0, 1) + 1000 * Math.floor(i / 3),
        at = new Date(ts).toISOString();
      workflows.create(p, o, definition(title, steps, id), at);
      const configured = i % 7 !== 0 || i === nDags - 1;
      const pending = Number(configured && (i % 3 !== 0 || i === nDags - 1));
      const status = "Paused by operator, " + project + " " + i;
      if (configured) {
        ledger.save(p, o, id, auto);
        ledger.setStatus(p, o, id, false, status);
        if (pending)
          assert.equal(
            approvals.ensureCommit(p, o, id, "step-1", 1, "linked").decision,
            "ask",
          );
        // One stale pending commit per configured workflow. Bury a live request
        // beyond the 100-approval page on the newest workflow.
        const now = "2099-01-01T00:00:00.000Z";
        for (let x = 0; x < (i === nDags - 1 ? 102 : 1); x++)
          extra.run(
            id + "-old-" + x,
            automationScope(p, o),
            id,
            "historical-" + x,
            x ? "rejected" : "pending",
            now,
            now,
          );
      }
      tasks.push({
        id,
        title,
        enabled: configured ? false : undefined,
        status: configured ? status : undefined,
        pending,
      });
      for (let j = 0; j < nRuns; j++) {
        const sid = "session-" + i + "-" + j;
        add.run(
          p,
          id,
          "run-" + j,
          j % 2 ? "qc" : "implementer",
          "req-" + j,
          sid,
          at,
          at,
        );
        for (let k = 0; k < nActivity; k++)
          record.run(
            p,
            sid,
            "fixture " + sid + " activity " + k + " " + "x".repeat(140),
            ts + k,
          );
      }
    }
    db.exec("COMMIT");
  } finally {
    db.close();
    permissions.close();
    approvals.close();
    ledger.close();
    workflows.close();
  }
  expected.push({ project, tasks: tasks.reverse().slice(0, 30) });
}
async function instrument(call) {
  const counts = {
    total: 0,
    activity: 0,
    runs: 0,
    workflows: 0,
    permissions: 0,
    other: 0,
  };
  const restore = [];
  for (const [cls, methods] of [
    [StatementSync, ["get", "all", "iterate", "run"]],
    [DatabaseSync, ["exec"]],
  ]) {
    for (const method of methods) {
      const orig = cls.prototype[method];
      cls.prototype[method] = function (...args) {
        const sql = method === "exec" ? args[0] : this.sourceSQL;
        counts.total++;
        counts[
          /execution_activity/i.test(sql)
            ? "activity"
            : /execution_runs/i.test(sql)
              ? "runs"
              : /workflows/i.test(sql)
                ? "workflows"
                : /workflow_approvals/i.test(sql)
                  ? "permissions"
                  : "other"
        ]++;
        return orig.apply(this, args);
      };
      restore.push(() => {
        cls.prototype[method] = orig;
      });
    }
  }
  try {
    await call();
    return counts;
  } finally {
    for (const f of restore) f();
  }
}
let w;
try {
  // Reverse lexical order and identical workflow IDs across projects.
  for (let i = nProjects; i > 0; i--) {
    const name = "project-" + i;
    const project = (cfg.projects[name] = join(basedir, name));
    execFileSync("git", ["init", "--quiet", "-b", "main", project]);
    execFileSync("git", [
      "-C",
      project,
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "user.name=Fixture",
      "commit",
      "--quiet",
      "--allow-empty",
      "-m",
      "fixture",
    ]);
  }
  let seen,
    count = 0;
  w = await workspace(
    cfg,
    () => {},
    async (_, request) => {
      seen = request;
      count++;
      return { message: "stub", tasks: [] };
    },
  );
  await w.execute("overview", {});
  for (const [name, path] of Object.entries(cfg.projects)) seed(name, path);
  const overview = (await w.execute("overview", {})).projects;
  const summaries = overview.map(({ id: project, tasks }) => ({
    project,
    tasks: tasks
      .slice(0, 30)
      .map((t) => ({
        id: t.workflow.definition.id,
        title: t.workflow.definition.title,
        enabled: t.enabled,
        status: t.status,
        pending: t.approvals.filter((a) => a.state === "pending").length,
      })),
  }));
  assert.deepEqual(summaries, expected);
  const historyRows = overview
    .flatMap((p) => p.tasks)
    .reduce((n, t) => n + t.history.length, 0);
  assert.equal(
    historyRows,
    nProjects *
      Math.min(nDags * nRuns, 200, 100 * nRuns) *
      Math.min(nActivity, 60),
  );
  const inbox = await w.execute("overview", { activity: null });
  const inboxHistory = inbox.projects
    .flatMap((p) => p.tasks)
    .reduce((n, t) => n + t.history.length, 0);
  const focus = {
    project: expected[0].project,
    workflowId: expected[0].tasks[0]?.id,
  };
  const selected = await w.execute("overview", { activity: focus });
  const selectedHistory = selected.projects
    .flatMap((p) => p.tasks)
    .reduce((n, t) => n + t.history.length, 0);
  const input = {
    current: Object.keys(cfg.projects).at(-1),
    text: "What work is pending?",
    context: ["previous turn"],
  };
  async function sample() {
    const before = count;
    const t = performance.now();
    const result = await w.execute("plan", input);
    const elapsed = performance.now() - t;
    assert.equal(count, before + 1);
    assert.equal(seen.current, input.current);
    assert.deepEqual(
      JSON.parse(JSON.stringify(seen.projects)),
      JSON.parse(JSON.stringify(expected)),
    );
    assert.deepEqual(result, { message: "stub", tasks: [] });
    return elapsed;
  }
  for (let j = 0; j < 5; j++) await sample();
  const times = [];
  for (let j = 0; j < samples; j++) times.push(await sample());
  const sqlite = await instrument(sample);
  times.sort((a, b) => a - b);
  const pct = (p) => Number(times[Math.ceil(samples * p) - 1].toFixed(3));
  console.log(
    JSON.stringify({
      root,
      node: process.version,
      nProjects,
      nDags,
      nRuns,
      nActivity,
      historyRows,
      inboxHistory,
      selectedHistory,
      projectsDigest: hash(JSON.stringify(seen.projects)),
      warmups: 5,
      samples,
      medianMs: pct(0.5),
      p95Ms: pct(0.95),
      sqlite,
    }),
  );
} finally {
  try {
    await w?.close();
  } finally {
    rmSync(basedir, { recursive: true, force: true });
  }
}
