// Exercise one local owner's pages and tabs. Substitute Sol and quick launch
// at the HTTP boundary so that these checks cannot call a model or publish.
import assert from "node:assert/strict";
import { standalone } from "./intent/standalone.mjs";

const options = { publication: [{ repository: "fixture/disposable", baseBranch: "main" }] };
const button = (p, name) => p.getByRole("button", { name, exact: true });
const task = (p) => p.getByPlaceholder("開発する内容と完了条件");
const settings = (p) => p.getByTitle("設定", { exact: true }).click();
const select = (p) => p.getByLabel("ワークフロー", { exact: true });
const local = "公開なしでタスクを作成";
const save = "目標の設定を保存";
const newTask = "新規作成";
const planner = "計画だけ作成";
const status = (p) => p.locator("aside[role=status]");

async function create(p, title) {
  await task(p).fill(title);
  await button(p, local).click();
  await button(p, "この作業に設定を保存").waitFor();
  return select(p).inputValue();
}

async function delayed(p, op, action, during, respond = (r) => r.continue()) {
  const path = "**/api/" + op;
  const release = Promise.withResolvers();
  await p.route(path, async (route) => {
    await release.promise;
    await respond(route);
  }, { times: 1 });
  let response;
  try {
    await Promise.all([p.waitForRequest(path), button(p, action).click()]);
    await during();
    response = p.waitForResponse(path);
  } finally {
    release.resolve();
  }
  const res = await response;
  assert.equal(res.status(), 200);
  await select(p).and(p.locator(":enabled")).waitFor();
  return res.json();
}

export const observed = { arrivals: [], visits: [], quick: [] };
const errors = [];
async function check(name, exercise) {
  try {
    await standalone(options, async ({ p, q, open }) => {
      const failures = [];
      for (const page of [p, q]) page.on("pageerror", (error) => failures.push(error));
      const start = async (tab) => {
        await open(tab);
        tab.setDefaultTimeout(12000);
        await task(tab).waitFor();
      };
      await start(p);
      await exercise(p, q, start);
      assert.deepEqual(failures, []);
    });
    console.log("PASS " + name);
  } catch (error) {
    errors.push(error);
    console.error("FAIL " + name, error);
  }
}

await check("an idle page follows the first workflow created in another tab", async (p, q, start) => {
  await start(q);
  const id = await create(q, "first live task");
  await p.getByTitle("更新").click();
  await select(p).locator('option[value="' + id + '"]').waitFor({ state: "attached" });
  observed.arrivals.push((await select(p).inputValue()) === id);
  assert.equal(await select(p).inputValue(), id);
  await p.locator(".taskcard").filter({ hasText: "first live task" }).waitFor();
  await button(p, "履歴").click();
  await p.getByRole("heading", { name: "作業記録", exact: true }).waitFor();
});

await check("editing project settings keeps the unassigned view when work arrives", async (p, q, start) => {
  await settings(p);
  const editor = p.getByLabel("目標の設定（JSON）");
  await editor.fill('{"unfinished":');
  await start(q);
  const id = await create(q, "new work");
  await p.getByTitle("更新").click();
  await select(p).locator('option[value="' + id + '"]').waitFor({ state: "attached" });
  observed.arrivals.push((await select(p).inputValue()) === id);
  assert.equal(await select(p).inputValue(), "");
  assert.equal(await editor.inputValue(), '{"unfinished":');
  await select(p).selectOption(id);
  await settings(p);
  assert.equal(await editor.inputValue(), '{"unfinished":');
});

await check("an empty workspace does not swallow an edit when another tab creates the first workflow", async (p, q, start) => {
  await task(p).fill("draft before any workflow");
  await start(q);
  const id = await create(q, "another task");
  await p.getByTitle("更新").click();
  await select(p).locator('option[value="' + id + '"]').waitFor({ state: "attached" });
  observed.arrivals.push((await select(p).inputValue()) === id);
  assert(await task(p).isVisible());
  assert.equal(await task(p).inputValue(), "draft before any workflow");
  assert(await p.getByTitle("更新").evaluate((e) => e === document.activeElement));
  await select(p).selectOption(id);
  await button(p, newTask).click();
  assert.equal(await task(p).inputValue(), "");
  await select(p).selectOption("");
  const refresh = p.waitForResponse("**/api/snapshot");
  await p.getByTitle("更新").click();
  await refresh;
  await task(p).waitFor();
  observed.arrivals.push((await select(p).inputValue()) === id);
  assert.equal(await task(p).inputValue(), "draft before any workflow");
});

for (const op of ["create", "auto.quick.configure"]) {
  await check(op + " can navigate only within the original visit", async (p) => {
    const initial = await create(p, "initial");
    for (const history of [1, 2, 0]) {
      const isCreate = op === "create";
      if (isCreate) {
        await button(p, newTask).click();
        await task(p).fill("created " + history);
      } else await settings(p);
      const receipt = await delayed(p, op, isCreate ? local : save, async () => {
        if (history) await button(p, "履歴").click();
        if (history === 2) {
          if (isCreate) await button(p, newTask).click();
          else await settings(p);
        }
      });
      const destination = isCreate ? receipt.definition.id : initial;
      const selected = await select(p).inputValue();
      const heading = await p.getByRole("heading", { level: 2 }).first().innerText();
      const moved = isCreate ? selected === destination : heading === "新しい作業";
      observed.visits.push({ create: isCreate, history, moved });
      assert.equal(moved, history === 0);
      if (history) {
        assert.equal(selected, initial);
        assert.equal(heading, history === 1 ? "作業記録" : isCreate ? "新しい作業" : "実行設定");
        if (isCreate) {
          assert((await status(p).innerText()).includes(destination));
          if (history === 2) assert.equal(await task(p).inputValue(), "");
        }
      }
    }
  });
}

await check("an unrelated creation receipt cannot consume the submitted description", async (p) => {
  await task(p).fill("preserve this");
  await p.route("**/api/create", (r) => r.fulfill({ json: { definition: { id: "unrelated" } } }), { times: 1 });
  await button(p, local).click();
  await status(p).filter({ hasText: "作成結果が一致しません" }).waitFor();
  assert.equal(await task(p).inputValue(), "preserve this");
  assert.equal(await select(p).inputValue(), "");
  assert(await create(p, "preserve this"));
});

await check("a pending Sol proposal remains reserved after returning to New Task", async (p) => {
  await create(p, "first");
  let ref;
  let stale = true;
  await p.route("**/api/auto.proposal", (r) => r.fulfill({ json: {
    ...ref, runId: stale ? "unrelated" : ref.runId, phase: "settled",
    proposal: { id: "mine", title: stale ? "wrong project" : "my plan" }, canAccept: true,
  } }));
  const details = p.getByText(/読み取り専用の計画を依頼する/);
  await button(p, newTask).click();
  await task(p).fill("plan a correction");
  await details.click();
  await delayed(p, "auto.propose", planner, async () => {
    await button(p, "履歴").click();
    await button(p, newTask).click();
    await details.click();
  }, (r) => {
    const { requestId } = r.request().postDataJSON();
    assert(requestId);
    ref = { requestId, draftWorkflowId: "draft-manual-" + requestId, runId: "goal-manual-" + requestId };
    return r.fulfill({ json: ref });
  });
  assert(await button(p, planner).isDisabled());
  await p.getByRole("alert").filter({ hasText: /計画/ }).waitFor();
  assert.equal(await p.getByText(/wrong project/).count(), 0);
  assert(await button(p, "計画を採用").isDisabled());
  stale = false;
  await p.getByTitle("更新").click();
  await p.getByText(/my plan/).waitFor();
  assert(await button(p, "計画を採用").isEnabled());
  stale = true;
  await p.getByTitle("更新").click();
  await p.getByRole("alert").filter({ hasText: /計画/ }).waitFor();
  assert.equal(await p.getByText(/my plan/).count(), 0);
  assert(await button(p, "計画を採用").isDisabled());
  const detached = p.waitForResponse((res) => res.url().endsWith("/api/recovery.write") &&
    res.request().postDataJSON().changes.some((c) => c.key === '["plan"]' && c.value === null));
  await button(p, "表示を解除（実行は継続）").click();
  assert((await detached).ok());
  await button(p, planner).and(p.locator(":enabled")).waitFor();
  assert(await button(p, planner).isEnabled());
});

await check("lost or mismatched quick receipts cannot spend a second request", async (p) => {
  await settings(p);
  await button(p, save).click();
  const goal = p.getByPlaceholder("例　請求書に配送先の住所を追加");
  const start = button(p, "計画して実行");
  await goal.fill("check receipt");
  const attempts = [];
  await p.route("**/api/auto.quick.start", async (route) => {
    const request = route.request().postDataJSON();
    attempts.push(request.requestId);
    if (attempts.length === 1) return route.abort();
    return route.fulfill({ json: {
      ...request, requestId: attempts.length === 2 ? "wrong" : request.requestId,
      workflowId: "quick-result", phase: "planning",
    } });
  });
  await start.click();
  await status(p).waitFor();
  observed.quick.push({ keys: new Set(attempts).size, draft: await goal.inputValue() });
  await settings(p);
  await button(p, newTask).click();
  await start.click();
  await status(p).filter({ hasText: "受付を確認できません" }).waitFor();
  observed.quick.push({ keys: new Set(attempts).size, draft: await goal.inputValue() });
  assert.equal(attempts[0], attempts[1]);
  assert.equal(await goal.inputValue(), "check receipt");
  await start.click();
  await p.waitForFunction(() => sessionStorage.getItem("workflow") === "quick-result");
  observed.quick.push({ keys: new Set(attempts).size, draft: await goal.inputValue() });
  assert.deepEqual(attempts, Array(3).fill(attempts[0]));
});

await check("an edited goal needs a new confirmation and identity", async (p) => {
  await settings(p);
  await button(p, save).click();
  const goal = p.getByPlaceholder("例　請求書に配送先の住所を追加");
  const start = button(p, "計画して実行");
  const attempts = [];
  const release = Promise.withResolvers();
  await p.route("**/api/auto.quick.start", async (route) => {
    attempts.push(route.request().postDataJSON());
    await release.promise;
    return route.abort();
  });
  await goal.fill("first");
  try {
    await Promise.all([p.waitForRequest("**/api/auto.quick.start"), start.click()]);
    assert.equal(await status(p).count(), 0, "No empty receipt while the request is in flight");
  } finally {
    release.resolve();
  }
  await status(p).waitFor();
  await goal.fill("changed");
  p.removeAllListeners("dialog");
  const warning = [];
  p.on("dialog", (dialog) => {
    warning.push(dialog.message());
    return warning.length === 1 ? dialog.dismiss() : dialog.accept();
  });
  await start.click();
  assert.match(warning[0], /重複/);
  assert.equal(attempts.length, 1);
  await start.click();
  await status(p).waitFor();
  assert.deepEqual(attempts.map((x) => x.goal), ["first", "changed"]);
  assert.notEqual(attempts[0].requestId, attempts[1].requestId);
});

await check("a later snapshot resolves a lost launch without another request", async (p) => {
  await settings(p);
  await button(p, save).click();
  const goal = p.getByPlaceholder("例　請求書に配送先の住所を追加");
  await goal.fill("follow the original");
  let receipt, count = 0;
  await p.route("**/api/snapshot", async (route) => {
    const s = await (await route.fetch()).json();
    if (receipt) s.quick.goals = [receipt];
    await route.fulfill({ json: s });
  });
  await p.route("**/api/auto.quick.start", (route) => {
    count++;
    receipt = { ...route.request().postDataJSON(), workflowId: "quick-original", phase: "needs_attention" };
    return route.abort();
  });
  const start = button(p, "計画して実行");
  await start.click();
  const recovered = button(p, "入力をクリアして受付済みの依頼を開く");
  await recovered.waitFor();
  assert(await start.isDisabled());
  await recovered.click();
  await p.waitForFunction(() => sessionStorage.getItem("workflow") === "quick-original");
  assert.equal(count, 1);
  assert.equal(await goal.inputValue(), "");
});

await check("keyboard activation in Review lands on the requested task", async (p) => {
  await create(p, "keyboard selection");
  await button(p, "レビュー").click();
  await p.locator(".reviewrow button").press("Enter");
  await p.locator(".inspector").waitFor();
  await p.evaluate(() => new Promise(requestAnimationFrame));
  assert(await p.locator(".inspector").evaluate((e) => e.contains(document.activeElement)));
});

if (errors.length) throw new AggregateError(errors, "Standalone continuity violations");
