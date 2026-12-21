import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { WorkflowReports } from "../dist/automation/workflow-reports.js";
test("A failed receiver retains the last report, redelivers on restart and cannot redirect a pending answer", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "outbox-")),
    path = join(dir, "autopilot.sqlite");
  const ledger = new AutopilotLedger(path);
  const db = new DatabaseSync(path);
  const rows = [];
  const snapshot = {
    auto: {
      enabled: false,
      generation: 3,
      status: "Paused by operator",
      config: {},
    },
    workflow: {
      definition: { id: "wf" },
      revision: 4,
      tasks: {},
      amendments: [],
    },
    approvals: [],
  };
  let failRead = false;
  let ready = false,
    route = "original";
  const open = () =>
    new WorkflowReports(
      path,
      {
        projectId: "project",
        workspaceId: "main",
        origin: () => ({
          requestedBy: "home",
          requestId: "batch",
          conversationId: route,
        }),
        deliver: (m) => {
          rows.push(m);
          if (!ready) throw Error("simulated outage");
          return true;
        },
      },
      async () => {
        if (failRead) throw Error("Source busy");
        return snapshot;
      },
      () => {},
    );
  let router = open();
  t.after(async () => {
    await router.close();
    db.close();
    ledger.close();
    rmSync(dir, { recursive: true, force: true });
  });
  router.bind("wf");
  const state = () => db.prepare("SELECT * FROM report_routes").get();
  await router.refresh("wf");
  assert.equal(state().pending, 1);
  assert.equal(router.acknowledged("wf"), undefined);
  assert.equal(rows[0].posts[0].kind, "paused");
  await router.close();
  ready = true;
  route = "other";
  router = open();
  await router.retry();
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], rows[1]);
  assert.equal(rows[1].conversationId, "original");
  assert.equal(state().pending, 0);
  assert.equal(router.acknowledged("wf"), rows[1].sequence);
  await router.refresh("wf");
  assert.equal(rows.length, 2);
  const input = {
    ...rows[0].posts[0],
    choice: "resume",
    workflowId: "wf",
    conversationId: "other",
  };
  const apply = () => assert.fail("A stale or redirected reply was executed");
  await assert.rejects(router.answer(input, apply), /changed/);
  input.conversationId = "original";
  snapshot.auto.generation++;
  await assert.rejects(router.answer(input, apply), /changed/);
  assert.equal(rows.at(-1).generation, 4);
  failRead = true;
  router.changed("wf");
  await router.settled("wf");
  assert.ok(state().dirty);
  assert.equal(router.acknowledged("wf"), undefined);
  failRead = false;
  await router.retry();
  assert.equal(state().dirty, 0);
  snapshot.workflow.revision--;
  await assert.rejects(router.refresh("wf"), /backward/);
  assert.equal(state().revision, 4);
});

test("Only current reports reach a reconnected inbox. Concurrent answers execute once and unproved replies never replay", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "route-delivery-")),
    path = join(dir, "autopilot.sqlite");
  const ledger = new AutopilotLedger(path);
  const snapshot = {
    auto: {
      generation: 2,
      enabled: false,
      status: "Paused by operator",
      config: {},
    },
    workflow: {
      definition: { id: "wf" },
      revision: 4,
      tasks: {},
      amendments: [],
    },
    approvals: [],
  };
  let online = false;
  const delivered = [];
  const port = {
    projectId: "p",
    workspaceId: "main",
    origin: () => ({
      requestedBy: "home",
      conversationId: "owner",
      requestId: "req",
      legacyHistory: [
        {
          id: "old",
          label: "approved",
          subject: "Accepted earlier attempt",
          at: 1,
        },
      ],
    }),
    deliver(packet) {
      if (!online) return false;
      delivered.push(packet);
      return true;
    },
  };
  const router = new WorkflowReports(
    path,
    port,
    async () => snapshot,
    () => {},
  );
  t.after(async () => {
    await router.close();
    ledger.close();
    rmSync(dir, { recursive: true, force: true });
  });
  router.bind("wf");
  assert.deepEqual(router.feedback("wf"), ["Accepted earlier attempt"]);
  assert.deepEqual(router.feedback("another"), []);
  const first = await router.refresh("wf");
  snapshot.auto.generation++;
  await router.refresh("wf");
  online = true;
  await router.retry();
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].generation, 3);
  assert.notEqual(first.posts[0].id, delivered[0].posts[0].id);
  const i = {
    ...delivered[0].posts[0],
    workflowId: "wf",
    conversationId: "owner",
    choice: "resume",
  };
  await assert.rejects(
    router.answer(i, async () => {
      throw Error("preflight failed");
    }),
    /preflight/,
  );
  await router.retry();
  assert.equal(router.feedback("wf").length, 1);
  let applications = 0;
  const answer = () =>
    router.answer(i, async () => {
      applications++;
      snapshot.auto.enabled = true;
      snapshot.auto.generation++;
    });
  await Promise.all([answer(), answer()]);
  assert.equal(applications, 1);
  assert.equal(delivered.at(-1).posts.length, 0);
  assert.equal(delivered.at(-1).history.length, 2);
  await assert.rejects(
    router.answer({ ...i, choice: "approved" }, async () => assert.fail()),
    /recorded/,
  );
});
