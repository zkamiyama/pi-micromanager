import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { WorkflowReports } from "../dist/automation/workflow-reports.js";
import { Supervision } from "../dist/automation/supervision.js";
import { WorkflowStore } from "../dist/core/store.js";
import { createControlPlane } from "../dist/host/control-plane.js";
import { roamDashboard } from "../studio/roam.mjs";

const channel = "c".repeat(64), other = "f".repeat(64), headSha = "a".repeat(40);
const profile = { provider: "faux", model: "test" };
const config = { runtime: "durable", workspaces: { step: "local" }, maxAttempts: 6,
  models: { architect: profile, planner: profile, implementer: profile, qc: profile },
  test: { file: "node", args: ["--test"] } };
const project = "site", workspaceId = "main";
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "archive-"));
  const path = join(dir, "autopilot.sqlite");
  const ledger = new AutopilotLedger(path), store = new WorkflowStore(join(dir, "workflows.sqlite"));
  const snapshots = new Map(), deliveries = new Map();
  const port = { projectId: project, workspaceId,
    origin: w => ({ requestedBy: "home", requestId: w.slice(3, -2), conversationId: "inbox-" + w }),
    deliver: packet => { deliveries.set(packet.workflowId, packet); return true; } };
  const open = () => new WorkflowReports(path, port, async w => snapshots.get(w), () => assert.fail());
  const reports = open();
  t.after(async () => {
    await reports.close(); store.close(); ledger.close(); rmSync(dir, { recursive: true, force: true });
  });
  // Only the result of the independent evidence verifier is synthetic. Use
  // real DAG transitions, scheduling and delivery stores and report projection.
  async function add(disposition = "completed") {
    const workflowId = `wk-b${randomUUID()}-0`, key = [project, workspaceId, workflowId];
    const pass = disposition === "completed";
    let g = store.create(project, workspaceId, { id: workflowId, title: "Local verification", maxQcRounds: 6,
      maxParallelByRole: { implementer: 1, reviewer: 1, architect: 1, planner: 1 },
      tasks: [{ id: "step", title: "Verify input", role: "implementer", kind: "implementation", dependsOn: [] }] });
    const act = action => { g = store.act(...key, g.revision, randomUUID(), { taskId: "step", ...action }); };
    for (let attempt = 1; attempt <= (pass ? 1 : 6); attempt++) {
      act({ type: "start" });
      act({ type: "implementation_finished", testsPassed: true, headSha, criteriaRevision: 0 });
      act({ type: "qc_finalized", runId: `qc-step-${attempt}`, headSha, attempt, criteriaRevision: 0,
        verdict: pass ? "pass" : "inconclusive" });
    }
    const auto = ledger.save(...key, config), review = g.tasks.step.lastQc;
    const snapshot = { workflow: g, auto, approvals: [], canExtend: true,
      ...(pass ? { results: [{ taskId: "step", headSha, runId: review.runId, summary: "Test OK" }] } :
        { exhaustion: { taskId: "step", review } }) };
    snapshots.set(workflowId, snapshot);
    reports.bind(workflowId);
    const packet = await reports.refresh(workflowId);
    const input = { workflowId, disposition, channel, revision: g.revision, generation: auto.generation, id: packet.posts[0].id };
    return { key, input, snapshot, current: () => store.get(...key) };
  }
  return { dir, path, ledger, store, reports, port, open, deliveries, snapshots, add };
}

for (const outcome of ["completed", "retired"]) test(`Archive ${outcome}: owner decision survives restart without changing QC or control generation`, async t => {
  const x = fixture(t), { input, key, current, snapshot } = await x.add(outcome);
  const original = current();
  const save = i => x.reports.archive(i, current);
  for (const mismatch of [{ revision: 0 }, { generation: 7 }, { id: other }, { arbitrary: true },
    { disposition: outcome === "completed" ? "retired" : "completed" }])
    await assert.rejects(async () => save({ ...input, ...mismatch }));
  assert.deepEqual(x.reports.archives(channel, 0).entries, []);
  const [first, duplicate] = await Promise.all([save(input), save(input)]);
  assert.deepEqual(duplicate, first);
  assert.deepEqual(current(), original);
  assert.deepEqual(x.ledger.get(...key), { ...snapshot.auto, archive: outcome });
  assert.deepEqual(x.reports.archives(other, 0).entries, []);
  await assert.rejects(save({ ...input, channel: other }));
  await assert.rejects(x.reports.answer({ ...input, choice: "rethink" }, () => assert.fail()), /read-only/);
  const restarted = x.open(), controls = new AutopilotLedger(x.path);
  try {
    await restarted.restore();
    const { entries } = restarted.archives(channel, 0);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].disposition, outcome);
    assert.equal(entries[0].steps[0].headSha, headSha);
    assert.equal(entries[0].steps[0].verdict, outcome === "completed" ? "pass" : "inconclusive");
    assert.equal(entries[0].steps[0].attempts, outcome === "completed" ? 1 : 6);
    assert.equal(x.deliveries.get(input.workflowId).posts[0].kind, outcome === "completed" ? "complete" : "exhausted");
    assert.deepEqual(await restarted.archive(input, () => assert.fail()), first);
    assert.throws(() => controls.setStatus(...key, true, "Resume"), /read-only/);
    assert.throws(() => controls.setProgress(snapshot.auto, true, "Stale tick"), /read-only/);
    assert.throws(() => controls.save(...key, config), /read-only/);
    assert.throws(() => controls.saveAttempt(...key, "step", 0, { version: 0 }), /read-only/);
    assert.deepEqual(controls.listEnabled(true), []);
    assert.deepEqual(controls.listMaintenanceCandidates(), []);
    assert.equal(controls.save("other", workspaceId, input.workflowId, config).archive, undefined);
  } finally { controls.close(); await restarted.close(); }
});

test("Archive rechecks delivery, exact outcome and pending questions; a plain pause is never enough", async t => {
  const x = fixture(t), { input, snapshot, current, key } = await x.add();
  const save = () => x.reports.archive(input, current);
  const original = snapshot.results;
  delete snapshot.results;
  await assert.rejects(save());
  snapshot.results = original;
  snapshot.approvals.push({ action: "git.commit", state: "pending", taskId: "step", target: "local", id: "a" });
  await assert.rejects(save());
  snapshot.approvals.length = 0;
  x.port.deliver = () => false;
  await assert.rejects(save());
  await assert.rejects(save(), /reconciling/);
  x.port.deliver = () => true;
  await x.reports.refresh(input.workflowId);
  await assert.rejects(x.reports.archive(input, () => {
    x.ledger.setStatus(...key, false, "Controls changed");
    return current();
  }));
  assert.equal(x.ledger.get(...key).archive, undefined);
  assert.deepEqual(x.reports.archives(channel, 0).entries, []);
});

test("Archive pages remain stable beyond 100 recent graphs, with a concurrent insertion", async t => {
  const x = fixture(t), ids = [];
  const append = async () => {
    const { input, current } = await x.add();
    await x.reports.archive(input, current);
    return input.workflowId;
  };
  for (let n = 0; n < 103; n++) ids.unshift(await append());
  let page = x.reports.archives(channel, 0);
  assert.equal(page.entries.length, 8);
  await append();
  const seen = [];
  for (;;) {
    seen.push(...page.entries.map(e => e.workflowId));
    if (!page.next) break;
    page = x.reports.archives(channel, page.next);
  }
  assert.deepEqual(seen, ids);
  assert.equal(x.store.recentIds(project, workspaceId).length, 100);
  assert.throws(() => x.reports.archives(channel, -1));
});

test("Owner socket and host bind retirement to the original launch and block direct and indirect restarts", async t => {
  const x = fixture(t), { input, snapshot, current } = await x.add("retired");
  const { workflowId, revision, generation } = input;
  const lifetime = new AbortController();
  const host = { dataDirectory: x.dir, packageRoot: process.cwd(), settings: {}, lifetimeSignal: lifetime.signal,
    logger: { warn() {}, error() {} }, execFile: () => assert.fail("No external work") };
  t.mock.method(Supervision.prototype, "reportSnapshot", async () => snapshot);
  const plane = createControlPlane(host, { reporting: x.port, studioPlans: true, workspaces: { resolve: () => assert.fail() } });
  t.after(() => plane.dispose());
  const request = (operation, payload) => plane.request({ signal: lifetime.signal, operation, input: payload,
    project: { id: project, path: x.dir }, workspace: { id: workspaceId, projectId: project, isMain: true, path: x.dir } });
  let destination = "different";
  const engine = {
    async execute(op, payload) {
      if (op === "plan.receipt") return { replayed: true, requestId: payload.requestId, batch: "b" + payload.requestId,
        launch: { results: [{ project: destination, workflowId, started: true }] } };
      assert.equal(op, "overview");
      const auto = await request("auto.status", { workflowId });
      return { projects: [{ id: project, tasks: [{ ...auto, workflow: current(), approvals: [], runs: [],
        home: { posts: x.deliveries.get(workflowId).posts } }] }] };
    },
    diagnosticProjects: () => [project], activityHost: () => ({ request }),
    archive: ({ project: p, ...i }) => { assert.equal(p, project); return request("auto.report.archive", i); },
  };
  const dashboard = roamDashboard(engine, "workspace", () => {});
  const { instance } = await dashboard.snapshot();
  const call = (op, i, target = instance) => dashboard.owner.request({ instance: target, op, payload: JSON.stringify(i) });
  const save = { project, ...input };
  assert.equal((await call("archive.save", save)).ok, false);
  destination = project;
  assert.equal((await call("archive.save", save, "old")).ok, false);
  assert.equal((await call("archive.save", { ...save, generation: 3 })).ok, false);
  assert.equal((await call("archive.save", save)).ok, true);
  const page = await call("archive.page", { channel, cursor: null });
  assert.equal(JSON.parse(page.value).entries[0].disposition, "retired");
  const flow = (await dashboard.snapshot()).flows[0];
  assert.equal(flow.archive, "retired");
  assert.equal(flow.complete, undefined);
  assert.equal(flow.canResume, false);
  assert.equal(await dashboard.command({ project, instance, workflowId, revision, generation, action: "resume" }), "denied");
  for (const operation of ["auto.start", "auto.configure", "auto.pause", "auto.plan.apply", "act", "auto.report.answer"])
    await assert.rejects(request(operation, { workflowId, expectedGeneration: generation, expectedRevision: revision,
      config, id: input.id, conversationId: "inbox-" + workflowId, choice: "resume" }), /read-only/);
  assert.equal((await request("auto.status", { workflowId })).enabled, false);
  assert.deepEqual(current(), snapshot.workflow);
});
