import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";

await run(async ({ p, calls, errors }) => {
  const posts = [];
  p.on("request", request => {
    if (request.url().endsWith("/api/plan")) posts.push(request.postDataJSON());
  });
  const send = async text => {
    await p.fill("#hubInput", text);
    const reply = p.waitForResponse("**/api/plan");
    await p.press("#hubInput", "Enter");
    const response = await reply;
    const result = await response.json();
    assert.ok(response.ok(), JSON.stringify(result));
    await p.locator("#hubInput:not([readonly])").waitFor();
    return result;
  };
  assert.equal(await p.locator("html").getAttribute("lang"), "ja");
  assert.match(await p.innerText("#hubChat"), /開始前に計画を確認/);
  assert.match(await p.getAttribute("#hubInput", "placeholder"), /相談や依頼/);
  await p.click("#piSettings");
  await p.locator("#pi-implementer").waitFor();
  assert.equal(await p.innerText("#piTitle"), "モデルとアカウント");
  assert.match(await p.innerText("#piPlannerHint"), /両方のプロバイダーに送られ/);
  assert.equal(await p.innerText("#piSave"), "モデルを保存");
  await p.click("#piClose");
  // The first two calls plan a task. No worker was started or billed.
  await p.uncheck("#autoStart");
  const proposal = await send("task");
  assert.equal(proposal.tasks.length, 1);
  assert.equal(calls.length, 2);
  await p.click("#homeOverview");
  await p.locator("#homeDisplay .mm-switch button").last().click();
  const cost = p.locator("#homeDisplay section[data-openui=CostSummary]");
  const usage = p.waitForResponse("**/api/home.usage");
  await cost.locator("button[data-usage]").click();
  assert.deepEqual(await (await usage).json(), {
    rows: [],
    routing: { home: 1, planner: 1, estimatedUsd: null },
  });
  await cost.getByText(/Home 1 回、Planner 1 回/).waitFor();
  assert.match(await cost.innerText(), /推定額 不明/);
  assert.match(await cost.innerText(), /作業者の実行に該当する記録はありません/);
  await p.click("#homeOverview");
  await p.check("#autoStart");
  // A provider may still propose work for a short reply. Never auto-start it.
  await send("出力形式を決めよう");
  for (const reply of ["はい", "いいえ", "yes.", "NO!", "はい。"]) {
    const result = await send(reply);
    assert.equal(result.launch, undefined);
    assert.equal(posts.at(-1).autoStart, false);
    assert.equal(calls.at(-1).input.request, reply);
  }
  await send("task");
  const card = p.locator('#hubChat [data-kind="permission"]').first();
  await card.waitFor();
  const allow = card.getByRole("button", { name: "今回の編集とコミットを許可" });
  await allow.click();
  assert.match(await p.innerText("#detail"), /作業範囲と合格条件/);
  assert.match(await p.innerText("#detail"), /独立した工程も含め/);
  assert.match(await p.innerText("#detail"), /実行中の作業は続きます/);
  assert.equal(await p.innerText("#actions"), "今回の編集とコミットを許可");
  await p.keyboard.press("Escape");
  await p.selectOption("#lang", "en");
  await card.getByRole("button", { name: "Allow attempt" }).waitFor();
  await p.selectOption("#lang", "ja");
  await card.getByRole("button", { name: "今回は拒否" }).click();
  assert.equal(await p.innerText("#actions"), "今回は拒否");
  await p.keyboard.press("Escape");
  assert.match(await p.textContent("#inboxList"), /今回の編集とコミットを許可/);
  await send("はい");
  assert.equal(await p.locator("#title").isVisible(), false);
  assert.equal(await card.isVisible(), true);
  await p.selectOption("#project", "bravo");
  await send("no");
  assert.equal(calls.at(-1).input.current, "bravo");
  assert.deepEqual(calls.at(-1).input.conversation, []);
  assert.equal(await card.isVisible(), true);
  assert.doesNotMatch(await p.innerText("#hubChat"), /出力形式を決めよう/);
  assert.deepEqual(errors, []);
  console.log("PASS routing usage, short answers, cross-project pending approval");
}, (input, step, tool) => {
  if (tool === "home_intake")
    return { delegate: ["task", "yes."].includes(input.request), message: "出力は CSV 形式でよろしいですか？" };
  if (tool === "home_update") return { message: "Inspect the scope first." };
  return { message: "提案", tasks: [{ project: input.current, goal: "Review format", steps: [step] }] };
}, "ja", {
  models: [{ provider: "faux", model: "planner-test" }, { provider: "faux", model: "home-test" }],
  defaults: { roles: { home: { model: 1 }, planner: { model: 0 } } },
  semanticMemory: false,
});
