import { run } from "./helpers/review-browser.mjs";
import { newWorkflow, applyAction } from "../dist/core/workflow.js";
import { definition } from "../studio/workspace.mjs";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { WorkflowReports } from "../dist/automation/workflow-reports.js";
import assert from "node:assert/strict";
import { WorkflowStore } from "../dist/core/store.js";
import { PermissionLedger } from "../dist/automation/permissions.js";
import { homeDesk } from "../studio/home.mjs";
import { join } from "node:path";

async function showTask(p, task) {
  await p.route("**/api/overview", async (route) => {
    const json = await (await route.fetch()).json();
    json.projects.find((project) => project.id === "alpha").tasks = [task()];
    await route.fulfill({ json });
  });
  return () => p.evaluate(() => window.refresh());
}

await run(async ({ p, dir, errors }) => {
  const step = {
    title: "units",
    requirements: "Read data",
    constraints: "Offline",
    nonGoals: "Publication",
    criteria: ["Handles milliseconds", "Correct result"],
    after: [],
  };
  const id = "wk-sample";
  let g = newWorkflow(
    definition("Example", [step, { ...step, title: "Docs" }], id),
    "now",
  );
  for (const t of ["step-1", "step-2"])
    g = applyAction(g, { type: "start", taskId: t }, "now");
  const q = {
    taskId: "step-1",
    id: "unit-decision",
    runId: "impl-step-1-1",
    question: "Which units?",
    category: "ambiguous",
    impact: "Time scale",
    alternative: "Assume ms",
    criterion: 1,
    evidence: "README",
  };
  const generation = 3,
    auto = {
      enabled: true,
      status: "Running step-1 (waiting for input), step-2 (implementer)",
      generation,
      config: { maxAttempts: 3 },
    };
  let inputs = [];
  const snapshot = async () => ({
    workflow: g,
    auto,
    approvals: [],
    inputs,
  });
  const file = dir + "/reports.sqlite";
  const ledger = new AutopilotLedger(file);
  const reports = new WorkflowReports(
    file,
    {
      projectId: "alpha",
      workspaceId: "local",
      origin: () => ({
        requestedBy: "home",
        requestId: "sample",
        conversationId: "here",
      }),
      deliver: () => true,
    },
    snapshot,
    () => {
      throw Error("delivery failed");
    },
  );
  reports.bind(id);
  const data = async () => {
    const report = await reports.refresh(id);
    return {
      workflow: g,
      status: auto.status,
      enabled: true,
      approvals: [],
      runs: [
        {
          phase: "running",
          taskId: "step-1",
          runId: q.runId,
          seat: "implementer",
        },
        {
          phase: g.revision === 2 ? "running" : "sealed",
          taskId: "step-2",
          runId: "impl-step-2-1",
          seat: "implementer",
        },
      ],
      history: [],
      home: { ...report, goal: "Example", total: 1 },
    };
  };
  let current = await data();
  const reload = await showTask(p, () => current);

  const refresh = async () => {
    current = await data();
    await reload();
  };
  const answer = p.getByRole("textbox", { name: /^(Clarify |質問に回答 · )/ });
  await refresh();
  await p
    .locator("#inboxList")
    .getByRole("button", { name: "Open DAG" })
    .click();
  inputs = [q];
  await refresh();
  assert.equal(
    await p.innerText("#inboxStats"),
    "1 running · 1 needs you · 1 awaiting answer",
  );
  assert.equal(await p.innerText("#allCount"), "1");
  assert.match(await p.innerText("#hubToast"), /1 awaiting answer/);
  await p.click("#hubToast");
  await p
    .locator("#inboxList")
    .getByRole("button", { name: "Answer question" })
    .click();
  const focused = () => answer.evaluate((e) => e === document.activeElement);
  assert.ok(await focused());
  const text = "Use milliseconds throughout, including response durations.";
  await answer.fill(text);
  await answer.evaluate((e) => e.setSelectionRange(4, 16));
  const original = current.home.posts[0].id;
  const address = (await answer.getAttribute("aria-label")).slice("Clarify ".length);
  await p.selectOption("#lang", "ja");
  assert.equal(await answer.getAttribute("aria-label"), "質問に回答 · " + address);
  g = applyAction(
    g,
    {
      type: "implementation_finished",
      taskId: "step-2",
      headSha: "a".repeat(40),
      criteriaRevision: 0,
      testsPassed: true,
    },
    "now",
  );
  await refresh();
  assert.notEqual(current.home.posts[0].id, original);
  assert.equal(
    await p.innerText("#inboxStats"),
    "実行中 0件 · 要対応 1件 · 回答待ち 1件",
  );
  assert.equal(await answer.inputValue(), text);
  assert.ok(await focused());
  assert.deepEqual(
    await answer.evaluate((e) => [e.selectionStart, e.selectionEnd]),
    [4, 16],
  );
  assert.equal(await p.locator("#inboxList .attention").count(), 1);
  await p
    .locator("#inboxList")
    .getByRole("button", { name: "質問に回答" })
    .click();
  assert.ok(await focused());
  await p.selectOption("#lang", "en");
  assert.equal(await answer.getAttribute("aria-label"), "Clarify " + address);
  inputs = [{ ...q, id: "separate-input" }];
  await refresh();
  assert.equal(await answer.inputValue(), "");
  inputs = [];
  await refresh();
  assert.equal(await answer.count(), 0);
  assert.equal(await p.innerText("#inboxStats"), "1 running · 0 need you");
  assert.equal(await p.innerText("#allCount"), "");
  assert.deepEqual(errors, []);
  // A final background overview can still be fetching cookies when the
  // browser closes. Finish its callback while the ledger is still open.
  await p.unrouteAll({ behavior: "wait" });
  await reports.close();
  ledger.close();
});

// A's progress rotates B's permission ID twice while Home is explaining it.
await run(async ({ p, dir, errors }) => {
  const scope = ["alpha", "root", "test-wf"],
    store = new WorkflowStore(join(dir, "s.sqlite")),
    ledgerFile = join(dir, "a.sqlite"),
    ledger = new AutopilotLedger(ledgerFile);
  const permissions = new PermissionLedger(
    join(dir, "p.sqlite"),
    store,
    ledger,
  );
  const model = { provider: "faux", model: "primary" };
  const config = {
    models: { qc: model, architect: model, implementer: model, planner: model },
    workspaces: { a: "w-a", b: "w-b" },
    test: { file: "node", args: ["--test"] },
    maxAttempts: 3,
    maxConcurrentRuns: 2,
  };
  const def = {
    id: scope[2],
    title: "Check A and B",
    maxParallelByRole: {
      planner: 1,
      architect: 1,
      implementer: 32,
      reviewer: 32,
    },
    maxQcRounds: 3,
    permissions: {
      default: "deny",
      actions: { "git.commit": "ask", "git.integrate": "ask" },
    },
    tasks: ["a", "b"].map((id) => ({
      id,
      title: id,
      description: "Implement " + id,
      acceptanceCriteria: ["works", "tests"],
      kind: "implementation",
      role: "implementer",
      dependsOn: [],
    })),
  };
  let g = store.create(scope[0], scope[1], def);
  ledger.save(...scope, config);
  ledger.setStatus(...scope, true, "Running");
  const ask = (id) =>
    permissions.ensureCommit(...scope, id, 1, config.workspaces[id]);
  const decide = (a, choice) =>
    permissions.decide(scope[0], scope[1], a.approval.id, choice, scope[2]);
  const act = (a) => (g = store.act(...scope, g.revision, a.type, a));
  const calls = [],
    started = Promise.withResolvers(),
    release = Promise.withResolvers();
  const inspect = () => ({
    workflow: store.get(...scope),
    auto: ledger.get(...scope),
    approvals: permissions.list(...scope, true),
  });
  const home = homeDesk({
    state: dir,
    roots: new Map([["alpha", "root-path"]]),
    hosts: new Map([
      [
        "alpha",
        {
          request: async (op) => {
            assert.equal(op, "auto.report.inspect");
            return { ...inspect(), delivered: reports.acknowledged(scope[2]) };
          },
        },
      ],
    ]),
    available: () => true,
    notify() {},
    consult: async (payload) => {
      calls.push(payload);
      started.resolve();
      await release.promise;
      return { message: "Please review", recommend: "none" };
    },
  });
  const origin = home.origin(def.title, model);
  home.prepare(
    "batch",
    [{ project: scope[0], def, profile: config }],
    { origin, follow: true, tasks: [{ goal: def.title }] },
    () => "root-path",
  )();
  const reports = new WorkflowReports(
    ledgerFile,
    { ...home.receiver("alpha"), projectId: scope[0], workspaceId: scope[1] },
    inspect,
    () => {
      throw Error("delivery failed");
    },
  );
  reports.bind(scope[2]);

  try {
    decide(ask("a"), "approved");
    act({ type: "start", taskId: "a" });
    const present = () =>
      home.present("alpha", {
        ...inspect(),
        delivered: reports.acknowledged(scope[2]),
      });
    const refresh = await showTask(p, () => ({
      workflow: g,
      enabled: true,
      status: "Awaiting implementation permission",
      approvals: permissions.list(...scope, true),
      home: present(),
      runs: [],
      history: [],
    }));
    await p.route("**/api/home.brief", async (route) => {
      const result = await home.execute(
        "home.brief",
        route.request().postDataJSON(),
      );
      await route.fulfill({ json: result });
    });
    async function requestB() {
      const approval = ask("b");
      assert.equal(approval.decision, "ask");
      await reports.refresh(scope[2]);
      await refresh();
      return approval;
    }
    const response = p.waitForResponse("**/api/home.brief");
    await requestB();
    const first = present().posts[0];
    assert.equal(first.taskId, "b");
    await started.promise;
    const box = p.locator('textarea[aria-label^="Reply to Home for "]');
    await p.getByRole("button", { name: "Reply to Home", exact: true }).click();
    const text = "Bについて確認したいことがあります。";
    await box.fill(text);
    const headSha = "a".repeat(40);
    act({
      type: "implementation_finished",
      taskId: "a",
      headSha,
      criteriaRevision: 0,
      testsPassed: true,
    });
    // A read can observe the new graph before its report arrives.
    await refresh();
    assert.equal(await box.count(), 0);
    const second = await requestB();
    assert.notEqual(first.approval.id, second.approval.id);
    assert.equal(await box.inputValue(), text);
    assert.ok(await box.isVisible());
    assert.ok(await box.evaluate((el) => document.activeElement === el));
    assert.match(await p.innerText("#inboxStats"), /1 awaiting approval/);
    release.resolve();
    assert.ok((await response).ok());
    await p.getByText("Please review", { exact: true }).waitFor();
    // A confirmation opened on revision two cannot authorize revision three.
    await p
      .locator("article.homeQuestion")
      .getByRole("button", { name: "Allow attempt" })
      .click();
    act({
      type: "qc_finalized",
      taskId: "a",
      headSha,
      criteriaRevision: 0,
      attempt: 1,
      runId: "qc-a-1",
      verdict: "pass",
    });
    assert.throws(() => decide(second, "approved"), /no longer matches/);
    await requestB();
    await p.locator("#actions button").click();
    assert.match(await p.innerText("#detail"), /question changed/i);
    await p.keyboard.press("Escape");
    assert.equal(await box.inputValue(), text);
    const latest = present().posts[0];
    assert.notEqual(second.approval.id, latest.approval.id);
    assert.equal(latest.automatic, false);
    assert.equal(latest.brief.message, "Please review");
    const context = { project: scope[0], workflowId: scope[2] };
    await assert.rejects(
      home.execute("home.decide", {
        ...context,
        id: first.id,
        choice: "approved",
      }),
      /changed/,
    );
    assert.deepEqual(
      await home.execute("home.brief", { ...context, id: latest.id }),
      latest.brief,
    );
    assert.equal(calls.length, 1);
    const request = p.waitForRequest("**/api/home.ask");
    await p.route("**/api/home.ask", (route) =>
      route.fulfill({ json: { message: "Asked", recommend: "none" } }),
    );
    await p.getByRole("button", { name: "Send reply", exact: true }).click();
    assert.equal((await request).postDataJSON().id, latest.id);
    await p.getByText("Asked", { exact: true }).waitFor();
    // A new owner decision changes the explanation even for the same target.
    const packet = await reports.refresh(scope[2]);
    packet.sequence++;
    packet.history.push({
      id: "new-decision",
      at: 1,
      label: "approved",
      subject: "Owner approved another task",
    });
    home.receiver("alpha").deliver(packet);
    const changed = home.present("alpha", {
      ...inspect(),
      delivered: packet.sequence,
    }).posts[0];
    assert.notEqual(changed.adviceId, latest.adviceId);
    assert.equal(changed.automatic, true);
    assert.deepEqual(errors, []);
  } finally {
    release.resolve();
    await p.unrouteAll({ behavior: "wait" });
    await reports.close();
    home.close();
    permissions.close();
    ledger.close();
    store.close();
  }
});
