import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homeDesk } from "../studio/home.mjs";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { WorkflowReports } from "../dist/automation/workflow-reports.js";
import {
  RunSafetyLedger,
  DEFAULT_LIMITS,
} from "../dist/security/run-safety.js";

async function fixture(t) {
  const state = mkdtempSync(join(tmpdir(), "reply-"));
  const path = join(state, "autopilot.sqlite");
  const ledger = new AutopilotLedger(path);
  const safety = new RunSafetyLedger(join(state, "safety.sqlite"));
  const db = new DatabaseSync(path);
  const k = "a".repeat(64);
  const q = {
    id: "input",
    runId: "run",
    taskId: "step",
    category: "missing",
    question: "Which units?",
    impact: "Timeout",
    alternative: "Use seconds",
    evidence: "read README",
    criterion: 1,
  };
  safety.reserve(k, "fixture", DEFAULT_LIMITS, Date.now());
  safety.questions.draft(k, q);
  safety.questions.park(k);
  const snapshot = {
    workflow: {
      definition: { id: "wf", title: "task" },
      revision: 1,
      amendments: [],
      tasks: {
        step: { spec: { id: "step", title: "Timeout" }, status: "running" },
      },
    },
    auto: {
      enabled: true,
      generation: 1,
      config: { models: { planner: { provider: "faux", model: "one" } } },
    },
    inputs: [q],
    approvals: [],
  };
  let router,
    calls = 0;
  const host = {
    async request(op, i) {
      if (op === "auto.report.inspect") {
        await router.refresh(i.workflowId);
        return { ...snapshot, delivered: router.acknowledged(i.workflowId) };
      }
      assert.equal(op, "auto.report.answer");
      return router.answer(i, async (post) => {
        calls++;
        safety.questions.answer(k, post.inputId, i.answer);
        safety.questions.take(k, post.inputId);
        snapshot.inputs = [];
      });
    },
  };
  const home = homeDesk({
    state,
    roots: new Map([["alpha", state]]),
    hosts: new Map([["alpha", host]]),
    notify() {},
  });
  const open = () =>
    new WorkflowReports(
      path,
      { ...home.receiver("alpha"), projectId: "project", workspaceId: "main" },
      async () => snapshot,
      () => {},
      {
        decided: () => false,
        applied: () => false,
        clarified: (w, run, id, hash) =>
          w === "wf" &&
          run === "run" &&
          safety.questions.ownerAnswerMatches(k, id, hash),
      },
    );
  router = open();
  t.after(async () => {
    await router.close();
    home.close();
    db.close();
    safety.close();
    ledger.close();
    rmSync(state, { recursive: true, force: true });
  });
  router.bind("wf");
  const {
    posts: [post],
  } = await router.refresh("wf");
  const reply = (answer) =>
    home.execute("home.decide", {
      project: "alpha",
      workflowId: "wf",
      id: post.id,
      choice: "clarify",
      answer,
    });
  return {
    reply,
    db,
    calls: () => calls,
    async restart() {
      await router.close();
      router = open();
      return router.refresh("wf");
    },
  };
}

test("concurrent and repeated Home answers confirm only the accepted text", async (t) => {
  const x = await fixture(t);
  const replies = await Promise.allSettled([
    x.reply("seconds"),
    x.reply("minutes"),
  ]);
  assert.equal(replies[0].status, "fulfilled");
  assert.equal(replies[1].status, "rejected");
  assert.equal((await x.reply(" seconds ")).recorded, true);
  await assert.rejects(x.reply("minutes"), /recorded/);
  assert.equal(x.calls(), 1);
});

test("evidence paths and Git revisions survive consumption and receipt reconciliation", async (t) => {
  const x = await fixture(t);
  const answer = "Windowsビルド・shadow同期に成功。検証証跡は `_tmp/mm/wb2/evidence/qualification.md` に提供済み。実機試験で判明した監視タイムアウトとSPIR-VのScalar Block Layout検証条件を修正し、同じStepで検証を続行してください。未検証の合格扱いは禁止。 " + "a".repeat(40);
  await assert.rejects(x.reply("x".repeat(701)));
  assert.equal(x.calls(), 0);
  assert.equal((await x.reply("  " + answer + "  ")).recorded, true);
  const packet = await x.restart();
  assert.doesNotMatch(JSON.stringify(packet), /qualification|a{40}/);
  assert.equal((await x.reply(answer)).recorded, true);
  await assert.rejects(x.reply(answer.replace("wb2", "wb3")), /recorded/);
  assert.equal(x.calls(), 1);
});

test("a lost receipt is recovered from the consumed owner answer without replay or disclosure", async (t) => {
  const x = await fixture(t);
  x.db.exec(
    "CREATE TRIGGER lose BEFORE INSERT ON report_answers BEGIN SELECT RAISE(ABORT,'lost receipt'); END",
  );
  await assert.rejects(x.reply("milliseconds"), /lost receipt/);
  x.db.exec("DROP TRIGGER lose");
  const packet = await x.restart();
  assert.equal(packet.history.length, 1);
  assert.doesNotMatch(JSON.stringify(packet), /milliseconds/);
  await assert.rejects(x.reply("days"), /recorded/);
  assert.equal((await x.reply("milliseconds")).recorded, true);
  assert.equal(x.calls(), 1);
});

test("the first retry can confirm an answer recovered during inbox inspection", async (t) => {
  const x = await fixture(t);
  x.db.exec(
    "CREATE TRIGGER lose BEFORE INSERT ON report_answers BEGIN SELECT RAISE(ABORT,'lost receipt'); END",
  );
  await assert.rejects(x.reply("seconds"), /lost receipt/);
  x.db.exec("DROP TRIGGER lose");
  assert.equal((await x.reply("seconds")).recorded, true);
  assert.equal(x.calls(), 1);
});
