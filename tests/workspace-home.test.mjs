import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { workspace } from "../studio/workspace.mjs";
import { questions } from "../dist/automation/report-projection.js";

async function setup(t, follow = true) {
  const dir = mkdtempSync(join(tmpdir(), "home-route-"));
  const config = {
    projects: {},
    modelAuthFile: join(dir, "auth.json"),
    newProjectRoot: join(dir, "projects"),
    state: join(dir, "state"),
    models: [
      { provider: "faux", model: "faux-1" },
      { provider: "faux", model: "faux-2" },
    ],
    profiles: { beta: { roles: { planner: { model: 1 } } } },
  };
  writeFileSync(config.modelAuthFile, "{}", { mode: 0o600 });
  const calls = [];
  let reply = () => ({
    message: "Check the tests first.",
    recommend: "rejected",
  });
  const open = () =>
    workspace(
      config,
      () => {},
      async (_cfg, input, tool, system, model) => {
        if (!tool)
          return {
            message: "Two tasks",
            tasks: ["alpha", "beta"].map((project) => ({
              project,
              goal: "Verify " + project,
              steps: [
                {
                  title: "Scope",
                  requirements: "Read local files",
                  constraints: "Offline",
                  nonGoals: "No releases",
                  criteria: ["Reads files", "Preserves bytes"],
                  after: [],
                },
              ],
            })),
          };
        calls.push({ input, tool, model, system });
        return reply();
      },
    );
  let w = await open();
  t.after(async () => {
    await w?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const call = (op, input) => w.execute(op, input);
  const planned = await call("plan", { text: "Check both readers" });
  const input = {
    batch: "home",
    tasks: planned.tasks,
    origin: planned.origin,
    follow,
  };
  await assert.rejects(
    call("launch", { ...input, origin: "expired" }),
    /expired/,
  );
  assert.equal((await call("overview")).projects.length, 0);
  const { results } = await call("launch", input);
  for (const r of results) assert.equal(r.started, true, r.error);
  const scope = (project) => ({
    project,
    workflowId: results.find((r) => r.project === project).workflowId,
  });
  const home = async (project = "alpha") =>
    (await call("overview")).projects.find((p) => p.id === project).tasks[0]
      .home;
  for (let i = 0; i < 100; i++) {
    if (
      (await home()).posts[0]?.approval &&
      (await home("beta")).posts[0]?.approval
    )
      break;
    await sleep(25);
  }
  const msg = async (project = "alpha") => ({
    ...scope(project),
    id: (await home(project)).posts[0].id,
  });
  assert.equal(statSync(join(config.state, "home.sqlite")).mode & 0o777, 0o600);
  return {
    config,
    diagnostics: w.diagnostics,
    calls,
    call,
    home,
    msg,
    input,
    setReply: (f) => (reply = f),
    async restart() {
      await w.close();
      w = undefined;
      w = await open();
    },
  };
}
test("Home routes by original request, project and question, with one paid briefing and durable answers", async (t) => {
  const x = await setup(t);
  const a = await x.msg(),
    b = await x.msg("beta");
  assert.equal(x.calls.length, 0);
  assert.notEqual(a.id, b.id);
  const [first, second] = await Promise.all([
    x.call("home.brief", a),
    x.call("home.brief", a),
  ]);
  assert.deepEqual(first, second);
  assert.equal(x.calls.length, 1);
  const { tool, input, model, system } = x.calls[0];
  assert.equal(tool.name, "home_update");
  assert.match(system, /Markdown table/i);
  assert.match(system, /```mermaid/);
  assert.match(system, /```openui/);
  assert.match(system, /!\[.+?\]\(<artifacts\/.+?>\)/);
  assert.equal(model.model, "faux-1");
  assert.equal(input.originalRequest, "Check both readers");
  assert.equal(input.approvedGoal, "Verify alpha");
  assert.equal(input.capabilities.unavailable.decide, "Owner only");
  assert.equal(input.supervisorUpdate.operation, "git.commit");
  assert.equal((await x.home()).posts[0].brief.recommend, "rejected");
  await x.restart();
  assert.deepEqual(await x.call("home.brief", a), first);
  assert.equal(x.calls.length, 1);
  const message = "Review first.\n\n| Choice | Effect |\n| --- | --- |\n| Decline | Pause |\n\n```openui\nroot = Home([DAGProgress()])\n```";
  x.setReply(() => ({ message, recommend: "none" }));
  assert.equal((await x.call("home.ask", { ...a, text: "Compare my options" })).message, message);
  assert.equal(x.calls[1].system, system);
  await assert.rejects(
    x.call("home.decide", { ...b, id: a.id, choice: "approved" }),
    /changed/,
  );
  await assert.rejects(
    x.call("home.decide", { ...a, choice: "resume" }),
    /available/,
  );
  const decision = { ...a, choice: "rejected" };
  await x.call("home.decide", decision);
  await x.restart();
  assert.equal((await x.call("home.decide", decision)).recorded, true);
  await assert.rejects(
    x.call("home.decide", { ...a, choice: "approved" }),
    /already/,
  );
  const home = await x.home();
  assert.equal(home.history.length, 1);
  assert.match(home.history[0].subject, /step-1.*Decline/);
  assert.ok(home.posts.every((p) => !p.approval));
  assert.equal((await x.msg("beta")).id, b.id);
  assert.deepEqual((await x.home("beta")).history, []);
});
test("Home never executes recommendations or replays lost calls, and invalidates stale replies", async (t) => {
  const x = await setup(t);
  const a = await x.msg();
  x.setReply(() => ({
    message: "Proceed",
    recommend: "approved",
    action: "start",
  }));
  await assert.rejects(x.call("home.brief", a), /invalid recommendation/);
  assert.equal((await x.home()).posts[0].unavailable, true);
  await x.restart();
  assert.deepEqual(await x.call("home.brief", a), {});
  assert.equal(x.calls.length, 1);
  const ask = () =>
    x.call("home.ask", { ...a, text: "What do you recommend?" });
  x.setReply(() => ({ message: "Go", recommend: "resume" }));
  await assert.rejects(ask(), /invalid recommendation/);
  x.setReply(() => ({ message: "Proceed", recommend: "approved" }));
  assert.equal((await ask()).recommend, "approved");
  assert.equal((await x.msg()).id, a.id);
  x.setReply(async () => {
    await x.call("auto.pause", a);
    return { message: "Go", recommend: "approved" };
  });
  await assert.rejects(ask(), /changed/);
  await assert.rejects(
    x.call("home.decide", { ...a, choice: "approved" }),
    /changed/,
  );
  assert.equal((await x.home()).posts[0].automatic, false);
  assert.deepEqual((await x.home()).history, []);
});
test("Opting out keeps owner choices while suppressing paid briefings", async (t) => {
  const x = await setup(t, false);
  const a = await x.msg();
  await assert.rejects(x.call("home.brief", a), /off/);
  assert.equal(x.calls.length, 0);
  assert.deepEqual(
    (await x.home()).posts[0].options.map((x) => x.id),
    ["approved", "rejected"],
  );
});
test("A held diagnosis requires explicit resolution and a verified pass before acceptance", () => {
  const impl = {
    spec: { id: "s", title: "Write", kind: "implementation" },
    status: "held",
    attempts: 2,
    qcRounds: 2,
    lastQc: { runId: "qc-s-2", attempt: 2, verdict: "fail" },
  };
  const state = {
    auto: { enabled: false, config: { maxAttempts: 4 } },
    approvals: [],
    canExtend: true,
    diagnoses: [],
    workflow: {
      definition: { maxQcRounds: 3 },
      tasks: {
        s: impl,
        "diag-a-one": {
          status: "done", parentTaskId: "s",
          spec: { id: "diag-a-one", kind: "diagnosis", dependsOn: [{ taskId: "s", gate: "qc_finalized" }] },
        },
        "synthesis-a": {
          status: "done", parentTaskId: "s",
          spec: { id: "synthesis-a", kind: "synthesis", dependsOn: [{ taskId: "diag-a-one", gate: "completed" }] },
        },
      },
      amendments: [
        {
          id: "a",
          status: "activated",
          targetTaskId: "s",
          synthesisTaskId: "synthesis-a",
          agents: [{ id: "one" }],
          afterQcRunId: "qc-s-2",
        },
      ],
    },
  };
  const choices = () => questions(state)[0].options.map((o) => o.id);
  assert.deepEqual(choices(), []);
  state.diagnoses.push({
    amendment: "a",
    runId: "synth",
    summary: "Retry with a local fixture.",
  });
  assert.equal(
    questions(state)[0].report.summary,
    "Retry with a local fixture.",
  );
  assert.deepEqual(choices(), ["rework"]);
  impl.lastQc.verdict = "pass";
  assert.deepEqual(choices(), ["accept_pass", "rework"]);
  impl.lastQc.attempt = 1;
  assert.deepEqual(choices(), [], "a superseded review cannot authorize more work");
  impl.lastQc.attempt = 2;
  impl.qcRounds = 3;
  assert.deepEqual(choices(), ["accept_pass", "extend"]);
});

test("A declined attempt stays paused across restart and requires a reviewed plan", async (t) => {
  const x = await setup(t, false);
  const initial = await x.msg();
  await x.call("auto.pause", initial);
  const paused = await x.msg();
  await x.call("home.decide", { ...paused, choice: "rejected" });
  await x.restart();
  const [recovery] = (await x.home()).posts;
  assert.equal(recovery.kind, "recovery");
  assert.equal(recovery.taskId, "step-1");
  assert.equal(recovery.enabled, false);
  assert.deepEqual(recovery.options, []);
  assert.match(recovery.advice, /Review the plan/);
  await assert.rejects(
    x.call("home.decide", { ...(await x.msg()), choice: "resume" }),
    /available/,
  );
  assert.equal((await x.home()).history.length, 1);
});

test("An approval after pausing cannot resume scheduling or redirect the original Home planner", async (t) => {
  const x = await setup(t);
  const b = await x.msg("beta");
  assert.equal((await x.home("beta")).total, 2);
  await assert.rejects(
    x.call("launch", { ...x.input, batch: "different" }),
    /already started/,
  );
  await x.call("auto.pause", b);
  const paused = await x.msg("beta");
  assert.notEqual(paused.id, b.id);
  const info = await x.call("dag.info", paused);
  assert.equal(info.planner.model, "faux-2");
  assert.equal(info.homePlanner, "faux/faux-1");
  x.setReply(() => ({ change: { kind: "decline", reason: "Keep it simple" } }));
  await assert.rejects(
    x.call("home.change", {
      ...paused,
      source: "home",
      text: "Split the step",
    }),
    /Keep it simple/,
  );
  assert.equal(x.calls[0].model.model, "faux-1");
  await x.call("home.decide", { ...paused, choice: "approved" });
  const after = await x.home("beta");
  assert.equal(after.posts[0].enabled, false);
  assert.deepEqual(
    after.posts[0].options.map((x) => x.id),
    ["resume"],
  );
  assert.match(after.history.at(-1).subject, /Allow attempt/);
  assert.deepEqual((await x.home()).history, []);
});

test("diagnostics correlate both active projects and send only a reviewed excerpt once", async (t) => {
  const x = await setup(t);
  const { collect } = await import("../studio/diagnostic-snapshot.mjs");
  const { preview } = await import("../studio/diagnostic-export.mjs");
  const s = collect(x.config.state);
  assert.deepEqual(s.diagnostics.gaps, []);
  assert.equal(s.workflow.length, 2);
  assert.equal(s.diagnostics.routes.length, 2);
  assert.ok(
    s.diagnostics.routes.every(
      (r) => r.received === r.sequence && r.sequence > 0,
    ),
  );
  assert.ok(s.diagnostics.approvals.length >= 2);
  assert.doesNotMatch(
    JSON.stringify(s),
    /Check both readers|Verify alpha|Reads files|faux-1/,
  );
  const data = preview(s);
  const { ticket, payload } = x.diagnostics.preview(data, "ja");
  await assert.rejects(x.diagnostics.ask({ ticket }), /preview/);
  assert.equal(x.calls.length, 0);
  x.setReply(() => ({
    diagnosis: "Likely held",
    evidence: "approval",
    uncertainty: "timing",
    repair: "verify",
    regression: "simulate",
  }));
  const request = { ticket, confirm: true, payload: { injected: true } };
  const result = await x.diagnostics.ask(request);
  assert.equal(result.repair, "verify");
  assert.deepEqual(x.calls[0].input, payload);
  assert.equal(x.calls[0].model.model, "faux-1");
  await assert.rejects(x.diagnostics.ask(request), /preview/);
  assert.equal(x.calls.length, 1);
});
