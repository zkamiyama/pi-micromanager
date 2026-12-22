// The host and disposable checkout are real. Intercept every Quick Start
// before opening Studio, including requests made unexpectedly during boot.
import assert from "node:assert/strict";
import { standalone } from "./intent/standalone.mjs";

export const observed = { drafts: [], launches: [] };

const options = { publication: [{ repository: "fixture/disposable", baseBranch: "main" }] };
const button = (p, name) => p.getByRole("button", { name, exact: true });
const task = (p) => p.getByPlaceholder("開発する内容と完了条件");
const goal = (p) => p.getByPlaceholder("例　請求書に配送先の住所を追加");
const json = (p) => p.getByPlaceholder("Workflow JSON");
const selected = (p) => p.getByLabel("ワークフロー", { exact: true });
const start = (p) => button(p, "計画して実行");
const uncertain = (p) => p.getByText(/前回の受付を確認できません/);
async function loseReply(p) {
  await Promise.all([
    p.waitForEvent("requestfailed", (r) => r.url().endsWith("/api/auto.quick.start")),
    start(p).click(),
  ]);
  await uncertain(p).waitFor();
}
const openReceipt = (p) => button(p, "入力をクリアして受付済みの依頼を開く");
const saved = (p) => p.getByText("下書きを保存しました", { exact: true }).waitFor();
const failed = (p) => p.getByRole("alert").filter({ hasText: "保存できません" }).first().waitFor();
const receipt = (request) => ({
  ...request, goal: request.goal.trim(), workflowId: "quick-recorded", phase: "needs_attention",
});

const failures = [];
async function check(name, exercise) {
  try {
    await run(exercise);
    console.log("PASS " + name);
  } catch (error) {
    console.error("FAIL " + name, error);
    failures.push(error);
  }
}

async function run(exercise) {
  await standalone(options, async ({ p: first, open, restart }) => {
    const errors = [], requests = [];
    const replies = {
      snapshot: [],
      exact: null,
      send: (route) => route.abort(),
    };
    const boot = async (tab) => {
      tab.on("pageerror", (error) => errors.push(error));
      await tab.route("**/api/auto.quick.start", (route) => {
        const request = route.request().postDataJSON();
        requests.push(request);
        return replies.send(route, request);
      });
      await tab.route("**/api/snapshot", async (route) => {
        if (!replies.snapshot.length && !replies.exact) return route.continue();
        const s = await (await route.fetch()).json();
        // Older receipts fall out of the ordinary list of recent goals.
        // The host can still return one when asked for its exact request.
        s.quick.goals = [...replies.snapshot];
        if (replies.exact && route.request().postDataJSON().requestId === replies.exact.requestId)
          s.quick.goals.push(replies.exact);
        await route.fulfill({ json: s });
      });
      await open(tab);
      tab.setDefaultTimeout(12000);
      await task(tab).waitFor();
      return tab;
    };
    const p = await boot(first);
    await p.getByTitle("設定", { exact: true }).click();
    await button(p, "目標の設定を保存").click();
    await goal(p).waitFor();
    const reopen = async (options) => boot(await restart(options));
    const another = async (tab) => boot(await tab.context().browser().newPage());
    await exercise({ p, reopen, another, requests, replies });
    assert.deepEqual(errors, []);
  });
}

await check("restore incomplete edits on reload and cold start in the correct workflow",
  async ({ p, reopen, requests }) => {
    const fields = [task, goal, json];
    const first = ["first\nline two", "goal α", '{"id":'];
    const second = ["second", "goal β", '{"other":'];
    async function write(text) {
      for (const [i, field] of fields.entries()) await field(p).fill(text[i]);
    }
    async function read(id, text) {
      const values = await Promise.all(fields.map((field) => field(p).inputValue()));
      observed.drafts.push(...values);
      assert.deepEqual(values, text);
      assert.equal(await selected(p).inputValue(), id);
    }
    await write(first);
    // A user can reload immediately after the final input event.
    await p.reload();
    await read("", first);
    p = await reopen();
    await read("", first);

    await button(p, "公開なしでタスクを作成").click();
    await button(p, "この作業に設定を保存").waitFor();
    const id = await selected(p).inputValue();
    assert(id);
    await button(p, "新規作成").click();
    for (const field of fields) assert.equal(await field(p).inputValue(), "");
    await write(second);
    await saved(p);
    p = await reopen({ host: true });
    await read(id, second);
    await selected(p).selectOption("");
    assert.equal(await task(p).inputValue(), "");
    assert.equal(await goal(p).inputValue(), first[1]);
    assert.equal(await json(p).inputValue(), first[2]);
    assert.equal(requests.length, 0);
  });

await check("only explicit retries send, and all retries share the original request",
  async ({ p, reopen, requests, replies }) => {
    async function observe(sends, draft) {
      const view = {
        sends: requests.length,
        keys: new Set(requests.map((r) => r.requestId)).size,
        draft: await goal(p).inputValue(),
      };
      observed.launches.push(view);
      assert.deepEqual(view, { sends, keys: 1, draft });
    }
    const text = "recover this";
    await goal(p).fill(text);
    await loseReply(p);
    await observe(1, text);
    replies.snapshot = [
      { ...receipt(requests[0]), requestId: "unrelated" },
      { ...receipt(requests[0]), goal: "different" },
    ];
    p = await reopen();
    await uncertain(p).waitFor();
    assert.equal(await openReceipt(p).count(), 0);
    await observe(1, text);
    await loseReply(p);
    await observe(2, text);
    replies.snapshot = [];
    p = await reopen({ host: true });
    await uncertain(p).waitFor();
    await observe(2, text);
    replies.send = (route, request) => route.fulfill({ json: receipt(request) });
    await goal(p).fill("  " + text + "  ");
    await start(p).click();
    await p.waitForFunction(() => sessionStorage.getItem("workflow") === "quick-recorded");
    await observe(3, "");
    assert.deepEqual(requests, Array(3).fill(requests[0]));
    p = await reopen();
    await observe(3, "");
    assert.equal(await uncertain(p).count(), 0);
  });

await check("quit during the first response and follow the accepted request without resending",
  async ({ p, reopen, requests, replies }) => {
    // Kill the browser after dispatch, before even the first failure handler.
    const dispatched = Promise.withResolvers();
    replies.send = (_, request) => {
      replies.exact = receipt(request);
      dispatched.resolve();
      return p.waitForEvent("close");
    };
    await goal(p).fill("accepted just before closing");
    await Promise.all([p.waitForRequest("**/api/auto.quick.start"), start(p).click()]);
    // The request event can be emitted before the route handler sees it.
    await dispatched.promise;
    assert.equal(requests.length, 1);
    replies.send = (route) => route.abort();
    p = await reopen();
    await openReceipt(p).waitFor();
    assert(await start(p).isDisabled());
    assert.equal(await goal(p).inputValue(), requests[0].goal);
    await p.reload();
    await openReceipt(p).waitFor();
    assert(await start(p).isDisabled());
    await openReceipt(p).click();
    await p.waitForFunction(() => sessionStorage.getItem("workflow") === "quick-recorded");
    p = await reopen();
    assert.equal(await goal(p).inputValue(), "");
    assert.equal(await openReceipt(p).count(), 0);
    assert.equal(requests.length, 1);
  });

await check("recovering a request clears only the editor that started it",
  async ({ p, reopen, requests, replies }) => {
    await json(p).fill('{"unfinished":');
    await goal(p).fill("already accepted");
    await loseReply(p);
    replies.exact = receipt(requests[0]);
    await task(p).fill("new project work");
    await button(p, "公開なしでタスクを作成").click();
    await button(p, "この作業に設定を保存").waitFor();
    const id = await selected(p).inputValue();
    assert(id);
    await button(p, "新規作成").click();
    await goal(p).fill("unrelated goal");
    await saved(p);
    p = await reopen();
    assert.equal(await selected(p).inputValue(), id);
    assert.equal(await goal(p).inputValue(), "unrelated goal");
    assert(await start(p).isDisabled());
    await button(p, "元の依頼に戻る").click();
    await openReceipt(p).waitFor();
    assert.equal(await selected(p).inputValue(), "");
    assert.equal(await goal(p).inputValue(), "already accepted");
    await openReceipt(p).click();
    await p.waitForFunction(() => sessionStorage.getItem("workflow") === "quick-recorded");
    p = await reopen();
    assert.equal(await selected(p).inputValue(), id);
    assert.equal(await goal(p).inputValue(), "unrelated goal");
    await selected(p).selectOption("");
    assert.equal(await goal(p).inputValue(), "");
    assert.equal(await json(p).inputValue(), '{"unfinished":');
    assert.equal(requests.length, 1);
  });

await check("changing a recovered goal requires a separate confirmation",
  async ({ p, reopen, requests }) => {
    await goal(p).fill("original");
    await loseReply(p);
    await goal(p).fill("different goal");
    await saved(p);
    p = await reopen();
    assert.equal(await goal(p).inputValue(), "different goal");
    const warnings = [];
    p.removeAllListeners("dialog");
    p.on("dialog", (dialog) => {
      warnings.push(dialog.message());
      return warnings.length === 1 ? dialog.dismiss() : dialog.accept();
    });
    await start(p).click();
    assert.match(warnings[0], /重複/);
    assert.equal(requests.length, 1);
    await loseReply(p);
    assert.match(warnings[1], /重複/);
    assert.deepEqual(requests.map((r) => r.goal), ["original", "different goal"]);
    assert.notEqual(requests[0].requestId, requests[1].requestId);
  });

await check("a stale copy cannot launch or overwrite the first tab's pending request",
  async ({ p, reopen, another, requests }) => {
    await goal(p).fill("shared");
    await saved(p);
    p = await reopen();
    const q = await another(p);
    for (const tab of [p, q]) assert.equal(await goal(tab).inputValue(), "shared");
    await loseReply(p);
    await start(q).click();
    await failed(q);
    assert.equal(requests.length, 1);
    assert.equal(await goal(q).inputValue(), "shared");
    const [stale] = await Promise.all([
      q.waitForResponse("**/api/recovery.write"),
      goal(q).fill("late edit from the stale tab"),
    ]);
    assert.equal(stale.status(), 400);
    assert.equal(await goal(q).inputValue(), "late edit from the stale tab");
    p = await reopen();
    await uncertain(p).waitFor();
    assert.equal(await goal(p).inputValue(), "shared");
    await loseReply(p);
    assert.deepEqual(requests, [requests[0], requests[0]]);
  });

await check("a failed draft save leaves the text visible and preserves the last saved version",
  async ({ p, reopen, requests }) => {
    await goal(p).fill("committed");
    await saved(p);
    await p.route("**/api/recovery.write", (route) => route.abort());
    await goal(p).fill("uncommitted");
    await failed(p);
    assert.equal(await goal(p).inputValue(), "uncommitted");
    p = await reopen();
    assert.equal(await goal(p).inputValue(), "committed");
    assert.equal(requests.length, 0);
  });

await check("a lost reservation acknowledgement blocks dispatch until an explicit retry",
  async ({ p, reopen, requests }) => {
    await goal(p).fill("uncertain");
    await saved(p);
    let reservation;
    await p.route("**/api/recovery.write", async (route) => {
      const { changes } = route.request().postDataJSON();
      const claim = changes.find((c) => c.key === '["quick"]');
      if (!claim) return route.continue();
      const result = await route.fetch();
      assert.equal(result.status(), 200);
      reservation = claim.value.requestId;
      return route.abort();
    });
    await start(p).click();
    await failed(p);
    assert(reservation);
    assert.equal(requests.length, 0);
    p = await reopen();
    await uncertain(p).waitFor();
    assert.equal(requests.length, 0);
    await loseReply(p);
    assert.deepEqual(requests.map((r) => r.requestId), [reservation]);
  });

if (failures.length) throw new AggregateError(failures, "Standalone restart violations");
