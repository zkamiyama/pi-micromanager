// Lose the HTTP reply after the real owner server commits. The model boundary
// is a test double. These disposable projects never publish or call a model.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DurableRunHost } from "../dist/runtime/durable-runner.js";
import { standalone } from "./intent/standalone.mjs";

const options = { publication: [{ repository: "fixture/disposable", baseBranch: "main" }] };
const task = (p) => p.getByPlaceholder("開発する内容と完了条件");
const goal = (p) => p.getByPlaceholder("例　請求書に配送先の住所を追加");
const button = (p, name) => p.getByRole("button", { name, exact: true });
const local = "公開なしでタスクを作成";
const settings = (p) => p.getByTitle("設定", { exact: true }).click();
const saved = (p) => p.getByText("下書きを保存しました", { exact: true }).waitFor();

test("An unconfirmed local task keeps its creation ID through host and browser restart", async () => {
  await standalone(options, async ({ p, open, restart }) => {
    await open(p);
    await task(p).fill("one local task");
    let first;
    await p.route("**/api/create", async (r) => {
      first = r.request().postDataJSON();
      assert.equal((await r.fetch()).status(), 200);
      await r.abort();
    });
    await button(p, local).click();
    await p.getByText(/タスクは作成済み/).waitFor();
    const q = await restart({ host: true });
    await open(q);
    await q.getByText(/タスクは作成済み/).waitFor();
    assert.equal(await task(q).inputValue(), "one local task");
    const retry = q.waitForRequest("**/api/create");
    await button(q, local).click();
    assert.deepEqual((await retry).postDataJSON(), first);
    await button(q, "この作業に設定を保存").waitFor();
    const workflows = q.getByLabel("ワークフロー", { exact: true });
    assert.equal(await workflows.inputValue(), first.id);
    assert.equal(await workflows.locator("option").count(), 1);
    // Incomplete settings are an edit, not authorization to configure.
    const editor = q.getByLabel("目標の設定（JSON）");
    await editor.fill('{"incomplete":');
    await saved(q);
    const t = await restart();
    await open(t);
    await settings(t);
    assert.equal(await t.getByLabel("目標の設定（JSON）").inputValue(), '{"incomplete":');
  });
});

test("A lost Sol reply restores only the original plan, without another model request", async () => {
  await standalone(options, async ({ p, open, restart }) => {
    let count = 0, requestId;
    const intercept = async (tab) => {
      await tab.route("**/api/auto.propose", (r) => {
        count++;
        requestId = r.request().postDataJSON().requestId;
        return r.abort();
      });
      await tab.route("**/api/auto.proposal", (r) => {
        assert.deepEqual(r.request().postDataJSON(), { requestId });
        return r.fulfill({ json: {
          requestId, draftWorkflowId: "draft-manual-" + requestId,
          runId: "goal-manual-" + requestId, canAccept: true,
          proposal: { id: "only-plan", title: "Checked plan" },
        } });
      });
      await open(tab);
      await tab.getByText(/読み取り専用の計画を依頼する/).click();
    };
    await intercept(p);
    await task(p).fill("build once");
    const request = p.waitForRequest("**/api/auto.propose");
    await button(p, "計画だけ作成").click();
    assert((await request).postDataJSON().requestId);
    await p.getByText(/Checked plan/).waitFor();
    const q = await restart({ host: true });
    await intercept(q);
    await q.getByText(/Checked plan/).waitFor();
    assert.equal(await task(q).inputValue(), "build once");
    assert(await button(q, "計画だけ作成").isDisabled());
    assert(await button(q, "計画を採用").isEnabled());
    assert.equal(count, 1);
  });
});

test("A real Quick Start reservation survives a dropped reply and a cold restart", async () => {
  const original = DurableRunHost.prototype.launch;
  let calls = 0;
  DurableRunHost.prototype.launch = async () => {
    calls++;
    throw Error("Stopped at the model boundary");
  };
  try {
    await standalone(options, async ({ p, open, restart }) => {
      await open(p);
      await settings(p);
      await button(p, "目標の設定を保存").click();
      await goal(p).fill("One committed request");
      let id;
      await p.route("**/api/auto.quick.start", async (r) => {
        const res = await r.fetch();
        assert(res.ok());
        id = (await res.json()).workflowId;
        await r.abort();
      });
      await button(p, "計画して実行").click();
      await p.getByText(/Stopped at the model boundary/).waitFor();
      assert.equal(calls, 1);
      const q = await restart({ host: true });
      let starts = 0;
      await q.route("**/api/auto.quick.start", (r) => { starts++; return r.abort(); });
      await open(q);
      const follow = button(q, "入力をクリアして受付済みの依頼を開く");
      await follow.waitFor();
      assert((await follow.locator("..").innerText()).includes(id));
      assert(await button(q, "計画して実行").isDisabled());
      await follow.click();
      await q.waitForFunction((id) => sessionStorage.getItem("workflow") === id, id);
      await q.reload();
      assert.equal(await goal(q).inputValue(), "");
      assert.equal(starts, 0);
      assert.equal(calls, 1);
    });
  } finally {
    DurableRunHost.prototype.launch = original;
  }
});

test("Restart returns to the workflow settings being edited, without applying them", async () => {
  await standalone({}, async ({ p, open, restart }) => {
    await open(p);
    const selected = (page) => page.getByLabel("ワークフロー", { exact: true });
    const manual = (page) => page.getByLabel("個別ワークフローの設定（JSON）");
    const incomplete = '{"maxAttempts":';
    await task(p).fill("waiting for settings");
    await button(p, local).click();
    await button(p, "この作業に設定を保存").waitFor();
    const original = await selected(p).inputValue();
    await button(p, "新規作成").click();
    await task(p).fill("other work");
    await button(p, local).click();
    await button(p, "この作業に設定を保存").waitFor();
    assert.notEqual(await selected(p).inputValue(), original);
    await selected(p).selectOption(original);
    await p.locator(".taskcard").first().waitFor();
    await settings(p);
    await p.getByText(/詳細設定（役割別モデル/).click();
    await manual(p).fill(incomplete);
    await saved(p);
    const q = await restart({ host: true });
    const writes = [];
    await q.route("**/api/auto.configure", (r) => {
      writes.push(r.request().postDataJSON());
      return r.abort();
    });
    await open(q);
    await q.locator("fieldset").waitFor();
    assert.equal(await selected(q).inputValue(), original);
    assert(await manual(q).isVisible());
    assert.equal(await manual(q).inputValue(), incomplete);
    assert.deepEqual(writes, []);
  });
});

test("A second large edit can save while an earlier autosave is still in transit", async () => {
  await standalone({}, async ({ p, open, restart }) => {
    await open(p);
    const editor = (tab) => tab.getByPlaceholder("ワークフローの JSON");
    const first = "a".repeat(40000), latest = first + "newer";
    const release = Promise.withResolvers();
    let delayed;
    await p.route("**/api/recovery.write", async (r) => {
      if (r.request().postDataJSON().changes[0].value === first) await release.promise;
      await r.continue();
    });
    try {
      await Promise.all([p.waitForRequest("**/api/recovery.write"), editor(p).fill(first)]);
      await editor(p).fill(latest);
      await p.getByText(/下書きを保存しました|下書きを保存できません/).first().waitFor({ timeout: 5000 });
      assert.equal(await p.getByRole("alert").count(), 0);
      delayed = p.waitForResponse((r) => r.url().endsWith("/api/recovery.write") &&
        r.request().postDataJSON().changes[0].value === first);
    } finally {
      release.resolve();
    }
    assert.equal((await delayed).status(), 400, "the older edit must not overwrite the newer one");
    const q = await restart();
    await open(q);
    assert.equal((await editor(q).inputValue()).slice(-5), "newer");
  });
});
