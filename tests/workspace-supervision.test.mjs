import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { workspace } from "../studio/workspace.mjs";
import { planControls } from "../studio/supervision.mjs";
import { searchWorkspace } from "../studio/evidence.mjs";
import { WorkflowStore } from "../dist/core/store.js";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { digest, makeContract } from "../dist/automation/quality.js";
import {
  DEFAULT_LIMITS,
  RunSafetyLedger,
} from "../dist/security/run-safety.js";

const step = {
  title: "Round trip",
  requirements: "Serialize",
  constraints: "Offline",
  nonGoals: "No release",
  criteria: ["Preserve values", "Reject corrupt input"],
  after: [],
};
const split = {
  kind: "revise",
  reason: "Split the last step",
  remove: ["step-2"],
  rewire: [],
  add: [
    { ...step, id: "reader", after: ["step-1"] },
    { ...step, id: "writer", after: ["reader"] },
  ],
};
const scope = { project: "alpha", workflowId: "wk-review-0" };
const fork = {
  kind: "compare",
  target: "step-1",
  approaches: ["Use a map", "Scan a list"],
  reason: "Measure tradeoffs",
};
const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
async function fixture(t, planner, goal = "Support local files") {
  const dir = mkdtempSync(join(tmpdir(), "workspace-supervision-"));
  const modelAuthFile = join(dir, "auth.json");
  writeFileSync(modelAuthFile, "{}", { mode: 0o600 });
  const config = {
    projects: {},
    modelAuthFile,
    newProjectRoot: join(dir, "projects"),
    state: join(dir, "state"),
    models: [{ provider: "faux", model: "faux-1" }],
  };
  const data = join(config.state, "host-alpha");
  const open = () => workspace(config, () => {}, planner);
  let w = await open();
  t.after(async () => {
    await w?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const call = (op, i = {}) => w.execute(op, { ...scope, ...i });
  const info = () => call("dag.info");
  const preview = async (change) =>
    call("dag.preview", { ...(await info()), change });
  const apply = ({ ticket }) => call("dag.apply", { ticket });
  const { results } = await call("launch", {
    batch: "review",
    tasks: ["alpha", "beta"].map((project) => ({
      project,
      create: true,
      goal,
      steps: [step, { ...step, after: [1] }],
    })),
  });
  for (const r of results) assert.equal(r.started, true, r.error);
  await call("auto.pause");
  const root = join(data, "managed-worktrees");
  const path = (id) => join(root, readdirSync(root)[0], scope.workflowId, id);
  return {
    call,
    info,
    preview,
    apply,
    path,
    data,
    config,
    async offline(fn) {
      await w.close();
      w = undefined;
      await fn();
      w = await open();
    },
  };
}
test("Home edits are bound to a reviewed generation, target and scope across retries and restart", async (t) => {
  let sent;
  const x = await fixture(t, async (_config, input, tool) => {
    sent = { input, tool };
    return { change: split };
  });
  const state = await x.info();
  await assert.rejects(
    x.call("dag.supervisor", { ...state, text: "Split" }),
    /disabled/,
  );
  const first = await x.call("dag.home", { ...state, text: "Split" });
  assert.equal(sent.tool.name, "propose_dag_change");
  assert.ok(sent.input.capabilities.allowed.includes("revise"));
  assert.ok(sent.input.capabilities.unavailable.apply);
  assert.equal(first.change.after[0].acceptanceCriteria.length, 3);
  assert.equal((await x.info()).tasks.length, 2);
  await assert.rejects(
    x.call("dag.apply", { ticket: first.ticket, project: "beta" }),
    /another/,
  );
  await x.call("auto.pause");
  await assert.rejects(x.apply(first), /changed/);
  const valid = await x.preview(split);
  const [a, b] = await Promise.all([x.apply(valid), x.apply(valid)]);
  assert.deepEqual(a, b);
  assert.equal(a.enabled, false);
  await x.offline(() => {});
  const updated = await x.info();
  assert.deepEqual(
    updated.tasks.map((x) => x.id),
    ["step-1", "reader", "writer"],
  );
  assert.deepEqual(updated.retired, ["step-2"]);
  assert.equal(updated.changes.length, 1);
  assert.equal(updated.enabled, false);
  await assert.rejects(x.apply(valid), /expired/);
  await x.call("auto.start");
  assert.equal(git(x.path("writer"), "status", "--porcelain"), "");
});
test("Replacements preserve the approved goal across restart and ignore edited browser fields", async (t) => {
  const goal = "Keep existing totals. ".repeat(58) + "Round each amount down.";
  let sent;
  const x = await fixture(t, async (_config, input) => {
    sent = input;
    return { change: { ...split, remove: ["step-1", "step-2"], add: [{ ...step, id: "replacement" }] } };
  }, goal);
  await x.offline(() => {});
  const proposal = await x.call("dag.home", {
    ...(await x.info()),
    text: "Rebuild the steps.",
    approvedGoal: "Replace the entire agreement.",
  });
  assert.equal(sent.approvedGoal, goal);
  assert.ok(sent.tasks.every((s) => s.requirements.includes("No release")));
  await x.apply(proposal);
  await x.offline(() => {});
  const next = await x.preview({ ...split, remove: ["replacement"], add: [{ ...step, id: "again" }] });
  await x.apply(next);
  const info = await x.info();
  assert.equal(info.approvedGoal, goal);
  assert.equal(info.tasks.length, 1);
  assert.ok(info.tasks[0].requirements.startsWith(goal + "\n"));
  assert.doesNotMatch(info.tasks[0].requirements, /Replace the entire/);
});

test("A withheld goal cannot silently turn into the requirements of a new step", async (t) => {
  const x = await fixture(t, undefined, "secret NEVER_FORWARD");
  await assert.rejects(x.preview(split), /approved goal was withheld/);
  assert.equal((await x.info()).revision, 0);
});

test("Review permits parallel joins but rejects changed Git baselines and new fields", async (t) => {
  const x = await fixture(t);
  await assert.rejects(x.preview({ ...split, source: "supervisor" }), /fields/);
  assert.ok(
    (
      await x.preview({
        ...split,
        add: [
          { ...step, id: "a" },
          { ...step, id: "b", after: ["step-1", "a"] },
        ],
      })
    ).ticket,
  );
  const preview = await x.preview(split);
  writeFileSync(join(x.path("step-2"), "local"), "uncommitted");
  await assert.rejects(x.apply(preview), /dirty/);
  assert.match((await x.info()).tasks[1].blocked, /dirty/);
  assert.equal((await x.info()).revision, 0);
});
test("An enabled workflow provisions each added task once and makes old commit requests stale", async (t) => {
  const x = await fixture(t);
  await x.call("auto.start");
  const list = async () =>
    (await x.call("overview")).projects.find((p) => p.id === "alpha").tasks[0];
  for (let i = 0; i < 40 && !(await list()).approvals.length; i++)
    await new Promise((r) => setTimeout(r, 80));
  const [old] = (await list()).approvals;
  const ticket = await x.preview(fork);
  assert.equal((await x.apply(ticket)).enabled, true);
  assert.ok(
    (await list()).approvals.find(
      (a) => a.id === old.id && a.state === "stale",
    ),
  );
  const paths = [x.path("step-1"), x.path("step-1-alt-2")];
  assert.notEqual(...paths.map((p) => git(p, "branch", "--show-current")));
  assert.equal(...paths.map((p) => git(p, "rev-parse", "HEAD")));
  assert.equal((await x.info()).comparisons.length, 1);
  assert.equal((await x.apply(ticket)).revision, 1);
});
test("The model cannot grant itself edits or redirect a reviewed Supervisor response", async () => {
  const requests = [];
  const info = {
    revision: 2,
    generation: 8,
    tasks: [],
    remaining: 3,
    comparisons: [],
    supervisor: { model: "known" },
  };
  let response = { change: split };
  const host = {
    async request(op, i) {
      requests.push([op, i]);
      if (op === "auto.plan.info") return info;
      if (op === "auto.plan.suggest") return response;
      return { change: i.action };
    },
  };
  const call = planControls(
    new Map([["alpha", host]]),
    () => {},
    () => {},
  );
  const input = { ...scope, ...info, text: "Split" };
  const preview = await call("dag.supervisor", input);
  assert.equal(preview.change.source, "supervisor");
  assert.match(requests[1][1].prompt, /Owner confirmation/);
  await call("dag.apply", {
    ...input,
    ticket: preview.ticket,
    action: { type: "start" },
  });
  assert.equal(requests.at(-1)[1].action.type, "revise_future");
  response = { change: { ...split, provider: "evil" } };
  await assert.rejects(call("dag.supervisor", input), /fields/);
});

// Only fixture ledgers are populated while Studio is stopped. Use actual Git
// commits and SQLite joins with simulated model, test and Durable outcomes.
function finishCandidates(x) {
  const db = (file) => join(x.data, file + ".sqlite");
  const store = new WorkflowStore(db("workflows")),
    agents = new AgentRegistry(db("agents")),
    ledger = new AutopilotLedger(db("autopilot")),
    safety = new RunSafetyLedger(db("run-safety"));
  try {
    const [r] = ledger.list(),
      { projectId: p, orchestraWorkspaceId: o, workflowId: w, config } = r;
    const keys = [p, o, w],
      graph = () => store.get(...keys);
    const act = (command, a) =>
      store.act(...keys, graph().revision, command, a);
    for (const taskId of ["step-1", "step-1-alt-2"]) {
      const path = x.path(taskId);
      writeFileSync(join(path, "result.txt"), taskId);
      git(path, "add", "result.txt");
      git(
        path,
        "-c",
        "user.name=fixture",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "-qm",
        "candidate",
      );
      const headSha = git(path, "rev-parse", "HEAD");
      act("start-" + taskId, { type: "start", taskId });
      for (const kind of ["implementation", "qc"]) {
        const qc = kind === "qc",
          runId = (qc ? "qc-" : "impl-") + taskId + "-1",
          seat = qc ? "qc" : "implementer";
        const job = {
          projectId: p,
          orchestraWorkspaceId: o,
          workflowId: w,
          taskId,
          runId,
          seat,
          kind,
          workspaceId: config.workspaces[taskId],
          ...(qc ? { headSha } : {}),
          model: config.models[seat],
          prompt: "NEVER_INCLUDE_PROMPT",
          contract: makeContract(
            config.quality,
            w,
            graph().tasks[taskId].spec,
            1,
            kind,
          ),
        };
        ledger.recordLaunch(job);
        const res = { ...job, requestId: "auto:" + runId },
          key = digest(JSON.stringify([...keys, runId]));
        agents.reserve(res);
        const b = agents.assign(res, "durable:" + key);
        agents.update(b, "running", job.model);
        safety.reserve(key, "fixture", DEFAULT_LIMITS, Date.now());
        safety.finish(key, "completed");
        if (qc)
          ledger.recordReport(b, {
            kind,
            runId,
            at: Date.now(),
            verdict: "pass",
            summary: "Parser boundary",
            counterexample: taskId === "step-1" ? "Check ShiftJIS boundary" : "Bearer never-return-this",
            checks: [1, 2, 3].map((id) => ({
              verdict: "pass",
              id,
              file: "result.txt",
              line: 1,
              evidence: id === 3 ? "Handles CRLF" : "Handles Unicode",
            })),
          });
        agents.record(b, {
          kind: "agent_settled",
          text: "NEVER_INCLUDE_TRANSCRIPT",
          sequence: 1,
          at: Date.now(),
        });
        const proof = { taskId, headSha, criteriaRevision: 0 };
        const action = qc
          ? {
              type: "qc_finalized",
              ...proof,
              attempt: 1,
              runId,
              verdict: "pass",
            }
          : { type: "implementation_finished", ...proof, testsPassed: true };
        ledger.recordQuality(
          b,
          "verification",
          JSON.stringify({ passed: true }),
        );
        const details = "privateDiagnostic=NEVER_INCLUDE_RAW";
        ledger.prepareTransition(b, kind, action, details);
        const receipt = ledger.sealEvidence(b, kind, details);
        act("auto:complete:" + runId, action);
        agents.seal(p, o, b.sessionId, receipt.ref);
      }
    }
  } finally {
    store.close();
    agents.close();
    ledger.close();
    safety.close();
  }
}
async function settled(t, planner) {
  const x = await fixture(t, planner);
  await x.apply(await x.preview(fork));
  await x.call("auto.start");
  await x.call("auto.pause");
  await x.offline(() => finishCandidates(x));
  return x;
}
const pick = {
  kind: "adopt",
  target: "step-1",
  winner: "step-1-alt-2",
  reason: "Bounded memory",
};
test("The preview and sent citations preserve the matching check or counterexample", async (t) => {
  const seen = [];
  const x = await settled(t, async (_, payload) => {
    seen.push(payload.evidence);
    return { message: "answer", tasks: [] };
  });
  for (const query of ["CRLF", "ShiftJIS", "Unicode"]) {
    const { excerpt, rows, evidenceDigest } = await x.call("evidence.search", { query });
    assert.ok(rows.length);
    assert.ok(excerpt.every(row => JSON.stringify(row).includes(query)));
    assert.equal(excerpt[0].runId, rows[0].runId);
    if (query === "CRLF") assert.equal(excerpt[0].checks[0].id, 3);
    assert.doesNotMatch(JSON.stringify(excerpt), /NEVER_INCLUDE|never-return-this/);
    const request = { query, current: "alpha", text: "Explain these results", evidenceDigest };
    await x.call("plan", request);
    assert.deepEqual(seen.at(-1), excerpt);
    await assert.rejects(x.call("plan", { ...request, evidenceDigest: undefined }), /Review the evidence/);
    await assert.rejects(x.call("plan", { ...request, evidenceDigest: "stale" }), /Evidence changed/);
  }
  assert.equal(seen.length, 3);
});
test("Sealed citations can be searched across mounted projects and only the reviewed winner reaches Git", async (t) => {
  const x = await settled(t);
  const search = (query) => x.call("evidence.search", { query, project: "" });
  const hits = await search("Unicode");
  assert.equal(hits.rows.length, 2);
  assert.equal((await search("alpha")).rows.length, 2);
  const ref = hits.rows[0];
  const inspector = await x.call("inspect", {
    workflowId: ref.workflowId,
    taskId: ref.taskId,
  });
  assert.ok(
    inspector.runs.some((b) => b.id === ref.runId && b.phase === "sealed"),
  );
  assert.deepEqual(
    hits.rows.map((x) => x.project),
    ["alpha", "alpha"],
  );
  assert.doesNotMatch(JSON.stringify(hits), /NEVER_INCLUDE|never-return-this/);
  assert.equal((await search("NEVER_INCLUDE")).rows.length, 0);
  assert.equal(
    (await x.call("evidence.search", { project: "beta", query: "Unicode" }))
      .rows.length,
    0,
  );
  await assert.rejects(
    x.call("evidence.search", { project: "../alpha", query: "Unicode" }),
    /unavailable/,
  );
  const info = await x.info();
  assert.equal(info.tasks.find((x) => x.id === "step-2").status, "blocked");
  assert.ok(
    info.comparisons[0].candidates.every(
      (c) => !c.blocked && c.verified && c.usage.estimatedUsd === null,
    ),
    JSON.stringify(info.comparisons),
  );
  const receipt = await x.apply(await x.preview(pick));
  assert.equal(receipt.enabled, false);
  await x.offline(() => {});
  const won = await x.info();
  const winner = won.comparisons[0].winner;
  assert.equal(winner.id, pick.winner);
  assert.deepEqual(won.tasks.find((x) => x.id === "step-2").after, [
    pick.winner,
  ]);
  const approvals = async () =>
    (await x.call("overview")).projects
      .find((p) => p.id === "alpha")
      .tasks[0].approvals.filter((a) => a.state === "pending");
  await x.call("auto.start");
  for (let i = 0; i < 40 && !(await approvals()).length; i++)
    await new Promise((r) => setTimeout(r, 100));
  const [a] = await approvals();
  assert.equal(a.action, "git.integrate");
  assert.equal(a.taskId, pick.winner);
  const destination = async () =>
    (await x.info()).tasks.find((t) => t.id === "step-2");
  assert.match((await destination()).blocked, /pending owner approval/);
  await x.call("auto.permission.decide", {
    approvalId: a.id,
    decision: "approved",
  });
  const head = () => git(x.path("step-2"), "rev-parse", "HEAD");
  for (let i = 0; i < 50 && head() !== winner.headSha; i++)
    await new Promise((r) => setTimeout(r, 100));
  assert.equal(head(), winner.headSha);
  await x.call("auto.pause");
  const target = await destination();
  assert.equal(target.status, "ready");
  assert.match(target.blocked, /Git integration already/);
  await assert.rejects(
    x.preview({ ...split, add: [] }),
    /Git integration already/,
  );
});
test("Lost proof and worktree drift prevent adoption even with a PASS in the graph", async (t) => {
  const x = await settled(t);
  const candidate = await x.preview(pick);
  writeFileSync(join(x.path(pick.winner), "drift"), "dirty");
  await assert.rejects(x.apply(candidate), /checkout/);
  await x.offline(() => {
    const db = new DatabaseSync(join(x.data, "autopilot.sqlite"));
    db.exec("DELETE FROM autopilot_evidence WHERE run_id='qc-step-1-1'");
    db.close();
  });
  const info = await x.info();
  assert.match(info.comparisons[0].candidates[0].blocked, /sealed/);
  assert.equal(
    (await x.call("evidence.search", { query: "Unicode" })).rows.length,
    1,
  );
});

test("A paused comparison cannot resume onto a different project baseline", async (t) => {
  const x = await fixture(t);
  await x.apply(await x.preview(fork));
  const root = join(x.config.newProjectRoot, "alpha");
  git(
    root,
    "-c",
    "user.name=fixture",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "--allow-empty",
    "-qm",
    "project advanced",
  );
  await assert.rejects(x.call("auto.start"), /same starting commit/);
  assert.equal((await x.info()).enabled, false);
});

test("Evidence reaches a planner only on request and stays limited to the public projection", async () => {
  const seen = [];
  const runs = Array.from({ length: 9 }, (_, i) => ({
    workflowId: "old",
    taskId: "a",
    runId: "qc-" + i,
    attempt: i + 1,
    outcome: "fail",
    summary: "Missing output",
    at: new Date(i * 1000).toISOString(),
    privateDiagnostic: "NEVER_INCLUDE",
    prompt: "SECRET",
    checks: [],
  }));
  const info = {
    revision: 1,
    generation: 1,
    title: "Project",
    tasks: [],
    remaining: 4,
    comparisons: [],
  };
  const hosts = new Map([
    [
      "alpha",
      {
        request: async (op) => (op === "auto.plan.info" ? info : {}),
        search: () => [],
      },
    ],
    ["beta", { search: () => runs }],
  ]);
  const call = planControls(
    hosts,
    async (data) => {
      seen.push(data);
      return { change: split };
    },
    () => {},
  );
  const input = { ...scope, ...info, text: "Split" };
  await call("dag.home", input);
  const query = "output";
  const { evidenceDigest } = searchWorkspace(hosts, { query });
  await call("dag.home", { ...input, query, evidenceDigest });
  assert.deepEqual(seen[0].evidence, []);
  assert.equal(seen[1].evidence.length, 6);
  assert.equal(seen[1].evidence[0].project, "beta");
  assert.equal(seen[1].evidence[0].runId, "qc-8");
  assert.doesNotMatch(JSON.stringify(seen), /SECRET|NEVER_INCLUDE/);
});

test("A DAG request only sends the reviewed cross-project excerpts, including empty previews", async () => {
  const info = {
    title: "DAG", tasks: [], comparisons: [], remaining: 3,
    revision: 2, generation: 8, supervisor: { model: "reviewer" },
  };
  const sent = [];
  const record = data => {
    sent.push(data.evidence);
    return { change: split };
  };
  let rows = [];
  const hosts = new Map([
    ["alpha", {
      search: () => [],
      async request(op, payload) {
        if (op === "auto.plan.info") return info;
        if (op === "auto.plan.suggest") return record(JSON.parse(payload.prompt.split("\n").at(-1)));
        assert.equal(op, "auto.plan.preview");
        return {};
      },
    }],
    ["beta", { search: () => rows }],
  ]);
  const controls = planControls(hosts, record, () => {});
  const input = { ...scope, ...info, text: "Split", query: "output" };
  const preview = () => searchWorkspace(hosts, { query: input.query });
  for (const op of ["dag.home", "dag.supervisor"]) {
    rows = [];
    sent.length = 0;
    const empty = preview().evidenceDigest;
    const ask = evidenceDigest => controls(op, { ...input, evidenceDigest });
    await assert.rejects(ask(), /Review the evidence/);
    await ask(empty);
    rows = [{ runId: "qc-1", summary: "Missing output" }];
    await assert.rejects(ask(empty), /Evidence changed/);
    const { excerpt, evidenceDigest } = preview();
    await ask(evidenceDigest);
    rows[0].summary = "Updated output";
    await assert.rejects(ask(evidenceDigest), /Evidence changed/);
    assert.equal(JSON.stringify(sent), JSON.stringify([[], excerpt]));
  }
});

test("Home returns a winner for review and reports only sealed selected results", async (t) => {
  const x = await settled(t);
  const home = async () =>
    (await x.call("overview")).projects.find((p) => p.id === "alpha").tasks[0]
      .home;
  await x.apply(await x.preview({ ...split, add: [] }));
  const [post] = (await home()).posts;
  assert.equal(post.kind, "compare");
  assert.doesNotMatch(JSON.stringify(post), /NEVER_INCLUDE|never-return-this/);
  const selection = {
    id: post.id,
    choice: "select/" + pick.winner,
    reason: pick.reason,
  };
  await assert.rejects(x.call("home.decide", selection), /Review/);
  const review = await x.call("home.preview", selection);
  assert.equal((await home()).posts[0].id, post.id);
  await x.apply(review);
  await x.offline(() => {});
  const [report] = (await home()).posts;
  assert.equal(report.kind, "complete");
  assert.deepEqual(
    report.results.map((x) => x.taskId),
    [pick.winner],
  );
  assert.doesNotMatch(
    JSON.stringify(report),
    /NEVER_INCLUDE|never-return-this/,
  );
  await x.offline(() => {
    const db = new DatabaseSync(join(x.data, "autopilot.sqlite"));
    db.exec("DELETE FROM autopilot_evidence WHERE run_id='qc-step-1-alt-2-1'");
    db.close();
  });
  assert.equal((await home()).posts[0].kind, "review");
});
