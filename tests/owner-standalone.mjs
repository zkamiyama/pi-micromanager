// Exercise real standalone snapshots and actions. For stale or unavailable
// evidence, substitute selected snapshot fields at the HTTP boundary.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { openStudio } from "../studio/server.mjs";

const browser = await chromium.launch({ chromiumSandbox: true });
after(() => browser.close());

async function studio(t, changeSnapshot) {
  const app = await openStudio({});
  const p = await browser.newPage();
  const errors = [];
  p.setDefaultTimeout(8000);
  p.on("pageerror", (error) => errors.push(error.message));
  t.after(async () => {
    // A final snapshot poll can still be reading its API response.
    await p.unrouteAll({ behavior: "wait" });
    await p.close();
    await app.close();
    assert.deepEqual(errors, []);
  });
  if (changeSnapshot)
    await p.route("**/api/snapshot", async (route) => {
      const snapshot = await (await route.fetch()).json();
      changeSnapshot(snapshot);
      await route.fulfill({ json: snapshot });
    });
  await p.addInitScript(() => localStorage.setItem("studio-tip-language", "ja"));
  await p.goto("http://" + app.authority + "/#" + app.secret);
  await p.locator(".taskcard").first().waitFor();
  const button = (name) => p.getByRole("button", { name, exact: true });
  const click = (name) => button(name).click();
  const task = (name) =>
    p.getByRole("heading", { name, exact: true, level: 3 }).click();
  const inspector = p.locator(".inspector");
  async function load() {
    await click("新規作成");
    await p.getByPlaceholder("ワークフローの JSON").fill(
      JSON.stringify({
        id: "expense",
        title: "Expenses",
        maxQcRounds: 1,
        maxParallelByRole: {
          planner: 1,
          architect: 1,
          implementer: 1,
          reviewer: 1,
        },
        tasks: ["api", "ui"].map((id) => ({
          id,
          title: "Expense " + id,
          role: "implementer",
          kind: "implementation",
          dependsOn: [],
        })),
      }),
    );
    await click("検証して取り込む");
    await inspector.getByText("Expense api", { exact: true }).waitFor();
  }
  return { p, button, click, task, inspector, load };
}

test("An investigation draft belongs to one workflow and task, even through tab changes", async (t) => {
  const { p, button, click, task, load } = await studio(t);
  const draft = p.getByPlaceholder("調査したいことを入力");
  const long = "条".repeat(4000) + "末尾";
  await draft.fill(long);
  await task("印刷プレビューを調整");
  assert.equal(await draft.inputValue(), "");
  await draft.fill("only for printing");
  await click("履歴");
  await click("作業");
  assert.equal(await draft.inputValue(), "only for printing");
  await load();
  assert.equal(await draft.inputValue(), "");
  await p.getByLabel("ワークフロー").selectOption("billing");
  assert.equal(await draft.inputValue(), long);
  assert(await button("次の QC 後に止めて調査").isDisabled());
  await p.getByRole("alert").filter({ hasText: "4,000" }).waitFor();
  await draft.fill("only for wrapping");
  await click("次の QC 後に止めて調査");
  await click("予約を取り消す");
  assert.equal(await draft.inputValue(), "");
  await task("印刷プレビューを調整");
  assert.equal(await draft.inputValue(), "only for printing");
});

test("Starting the suggested task keeps it selected and respects role capacity", async (t) => {
  const { p, button, click, task, inspector, load } = await studio(t);
  await load();
  await click("作業を開始");
  await p
    .locator(".taskcard")
    .filter({ hasText: "Expense api" })
    .getByText("実行中")
    .waitFor();
  assert.equal(await inspector.locator("h2").innerText(), "Expense api");
  await task("Expense ui");
  assert(await button("作業を開始").isDisabled());
  await task("Expense api");
  await click("テスト合格");
  await task("Expense ui");
  assert(await button("作業を開始").isEnabled());
});

test("An exhausted QC hold requires a budget change and then a separate release", async (t) => {
  const { p, button, click, task, inspector, load } = await studio(t);
  await load();
  await task("Expense api");
  await click("作業を開始");
  await click("テスト合格");
  await click("QC 不合格");
  await p.getByPlaceholder("調査したいことを入力").fill("check the total");
  await click("今回の QC を調査");
  await click("調査を計画");
  for (const name of ["原因を調査", "Synthesize independent diagnoses"]) {
    await task(name);
    await click("作業を開始");
    await click("作業を完了");
  }
  await task("Expense api");
  assert(await button("再作業を承認").isDisabled());
  const budget = p.getByLabel("QC の新しい上限");
  const reason = p.getByLabel("上限を変更する理由");
  const extend = button("入力した理由で上限を変更");
  assert.equal(await reason.inputValue(), "");
  await reason.fill("x".repeat(1001));
  assert(await extend.isDisabled());
  await reason.fill("allow one more try");
  for (const invalid of ["1", "2.5", "101"]) {
    await budget.fill(invalid);
    assert(await extend.isDisabled());
  }
  await budget.fill("2");
  await extend.click();
  await inspector.getByText("1 / 2 回").waitFor();
  assert(await inspector.getByText("保留中").isVisible());
  await click("再作業を承認");
  await inspector.getByText("開始可能").waitFor();
  await click("作業を開始");
  await click("テスト合格");
  await click("QC 合格");
  await inspector.locator(".badge.passed").waitFor();
});

test("Leaving New Task preserves unsent fields and a successful launch clears only its own field", async (t) => {
  const { p, click } = await studio(t);
  const goal = p.getByPlaceholder("例　請求書に配送先の住所を追加");
  const plan = p.getByPlaceholder("ワークフローの JSON");
  await click("新規作成");
  await goal.fill("do not publish");
  await plan.fill("unfinished JSON");
  await click("履歴");
  await click("新規作成");
  assert.equal(await goal.inputValue(), "do not publish");
  assert.equal(await plan.inputValue(), "unfinished JSON");
  await click("デモタスクを作成");
  await p
    .locator(".inspector h2")
    .filter({ hasText: "do not publish" })
    .waitFor();
  await p.getByLabel("ワークフロー").selectOption("billing");
  await click("新規作成");
  assert.equal(await goal.inputValue(), "");
  assert.equal(await plan.inputValue(), "unfinished JSON");
  await p.reload();
  await click("新規作成");
  assert.equal(await plan.inputValue(), "");
});

test("A live instruction keeps its delivery mode and exact session across both views", async (t) => {
  let another = false;
  const { p, click, inspector } = await studio(t, (s) => {
    s.runs = [
      {
        workflowId: "billing",
        taskId: "api",
        runId: "impl-api-1",
        sessionId: "one",
        seat: "implementer",
        phase: "running",
      },
    ];
    if (another) {
      s.runs[0].phase = "blocked";
      s.runs.push({
        ...s.runs[0],
        runId: "impl-api-2",
        sessionId: "two",
        phase: "running",
      });
    }
  });
  const sent = [];
  await p.route("**/api/agents.history", (r) => r.fulfill({ json: [] }));
  await p.route("**/api/agents.command", (r) => {
    sent.push(r.request().postDataJSON());
    return r.fulfill({ json: { status: "ok", requestId: sent.at(-1).requestId } });
  });
  const desk = p.locator(".docks");
  await desk.locator("select").selectOption("followUp");
  await desk.locator("textarea").fill("check one more condition");
  another = true;
  await p.getByTitle("更新").click();
  await desk.getByText(/impl-api-2/).waitFor();
  assert.equal(
    await desk.getByPlaceholder("この実行に指示する").inputValue(),
    "",
  );
  assert.equal(await desk.locator("select").inputValue(), "steer");
  assert.match(
    await p.getByRole("heading", { name: /実行中の担当/ }).innerText(),
    /実行中の担当\s+1\s+準備中・要確認\s+1/,
  );
  another = false;
  await p.getByTitle("更新").click();
  await desk.getByText(/impl-api-2/).waitFor({ state: "detached" });
  await click("履歴");
  await click("作業");
  await inspector.locator("summary").click();
  const instruction = inspector.getByPlaceholder("この実行に指示する");
  assert.equal(await instruction.inputValue(), "check one more condition");
  assert.equal(await inspector.locator("select").inputValue(), "followUp");
  await instruction.fill("x".repeat(16001));
  assert(await desk.getByRole("button", { name: "送信" }).isDisabled());
  await instruction.fill("check one more condition");
  await p.route("**/api/agents.command", (r) =>
    r.fulfill({ json: { status: "ok", requestId: "older" } }), { times: 1 });
  await inspector.getByRole("button", { name: "送信" }).click();
  await p.getByRole("status").filter({ hasText: "受付を確認できません" }).waitFor();
  assert.equal(await instruction.inputValue(), "check one more condition");
  await inspector.getByRole("button", { name: "送信" }).click();
  await p.getByRole("status").filter({ hasText: "ok" }).waitFor();
  assert.equal(await desk.locator("textarea").inputValue(), "");
  assert.deepEqual(
    sent.map(({ requestId, ...rest }) => rest),
    [
      {
        workflowId: "billing",
        taskId: "api",
        runId: "impl-api-1",
        sessionId: "one",
        action: "followUp",
        text: "check one more condition",
      },
    ],
  );
});

test("A failed diff lookup cannot leave another task's diff in place", async (t) => {
  let changed = false;
  const { p, click } = await studio(t, (s) => {
    s.demo = false;
    if (changed)
      s.workflow.tasks.schema.lastQc = {
        runId: "next-qc",
        headSha: "new-sha",
        verdict: "pass",
      };
    s.workflow.tasks.ui.lastQc = {
      runId: "other-qc",
      headSha: "other-sha",
      verdict: "pass",
    };
  });
  await p.route("**/api/diff", (route) =>
    route.request().postDataJSON().runId === "demo-qc"
      ? route.fulfill({ json: { text: "schema diff" } })
      : route.fulfill({ status: 400, json: { error: "missing QC" } }),
  );
  await click("レビュー");
  const open = (task) =>
    p
      .locator(".reviewrow")
      .filter({ hasText: task })
      .getByText("QC の差分")
      .click();
  // A real workflow keeps the original titles even in the Japanese UI.
  await open("Format billing details");
  await p.getByText("schema diff").waitFor();
  changed = true;
  await p.getByTitle("更新").click();
  await p.getByRole("status").filter({ hasText: "以前のもの" }).waitFor();
  await p.getByText(/schema \/ demo-qc \/ simulation-1/).waitFor();
  await open("Adjust print preview");
  await p.getByRole("status").filter({ hasText: "missing QC" }).waitFor();
  assert.equal(await p.getByText("schema diff").count(), 0);
});

test("A missing screenshot clears the previously selected journal artifact", async (t) => {
  const { p, click } = await studio(t, (s) => {
    s.journal.local = {
      adrLinks: [],
      artifacts: [{ id: "doc", label: "notes", bytes: 14, state: "ready" }],
    };
    s.journal.screenshots = [{ id: "image", relativePath: "preview.png" }];
  });
  await p.route("**/api/auto.journal.local.read", (r) =>
    r.fulfill({ json: { text: "previous notes" } }),
  );
  await p.route("**/api/auto.screenshot.preview", (r) =>
    r.fulfill({ status: 400, json: { error: "missing image" } }),
  );
  await click("履歴");
  await p.getByRole("button", { name: /notes/ }).click();
  await p.getByText("previous notes").waitFor();
  await click("preview.png");
  await p.getByRole("status").filter({ hasText: "missing image" }).waitFor();
  assert.equal(await p.getByText("previous notes").count(), 0);
});

test("a restored investigation cannot release a different review, even with a passing result", async (t) => {
  const { graph, act, original, review } = await import("./helpers/owner-dag.mjs");
  const { diagnosisTaskId, synthesisTaskId } = await import("../dist/core/identifiers.js");
  const amendmentId = "i".repeat(64), id = "r".repeat(64);
  const g = graph("qc_passed");
  g.definition.maxQcRounds = 2;
  let done = review(act(g, "arm_diagnosis", {
    amendmentId, targetTaskId: original, afterQcRunId: "next",
    agents: [{ id, role: "architect", title: "Check", model: "faux" }],
  }), original, "pass");
  for (const taskId of [diagnosisTaskId(amendmentId, id), synthesisTaskId(amendmentId)])
    done = act(act(done, "start", { taskId }), "complete", { taskId });

  let stale = true;
  const { p, button, inspector } = await studio(t, (s) => {
    s.workflow = structuredClone(done);
    s.workflow.definition.id = "billing";
    if (stale) s.workflow.amendments[0].afterQcRunId = "previous";
  });
  await inspector.getByRole("alert").filter({ hasText: "QC が一致しません" }).waitFor();
  assert(await button("再作業を承認").isDisabled());
  assert.equal(await button("QC 合格を受理").count(), 0);
  stale = false;
  await p.getByTitle("更新").click();
  await button("QC 合格を受理").waitFor();
  assert(await button("再作業を承認").isEnabled());
});
