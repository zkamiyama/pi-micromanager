import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";

// Script the proposal independently of the wording of the owner's message.
let offerPlan;
await run(async ({ p, calls, errors }) => {
  const posts = [], decisions = [];
  p.on("request", request => {
    if (request.url().endsWith("/api/plan")) posts.push(request.postDataJSON());
    if (request.url().endsWith("/api/home.decide")) decisions.push(request.postDataJSON());
  });
  const send = async (text, { propose = false } = {}) => {
    offerPlan = propose;
    await p.fill("#hubInput", text);
    const reply = p.waitForResponse("**/api/plan");
    await p.press("#hubInput", "Enter");
    const response = await reply;
    const result = await response.json();
    assert.ok(response.ok(), JSON.stringify(result));
    await p.locator("#hubInput:not([readonly])").waitFor();
    assert.equal(posts.at(-1).text, text);
    assert.equal(posts.at(-1).autoStart, await p.isChecked("#autoStart"));
    assert.equal(await p.locator("#title").isVisible(), false);
    return result;
  };
  assert.equal(await p.locator("html").getAttribute("lang"), "ja");
  assert.match(await p.innerText("#hubChat"), /開始前に計画を確認/);
  assert.match(await p.getAttribute("#hubInput", "placeholder"), /相談や依頼/);
  await p.click("#piSettings");
  await p.locator("#pi-implementer").waitFor();
  assert.equal(await p.innerText("#piTitle"), "モデルとアカウント");
  assert.match(await p.innerText("#piPlannerHint"), /チャットでの回答、計画作成、結果報告/);
  assert.equal(await p.innerText("#piSave"), "モデルを保存");
  await p.click("#piClose");
  // Review mode prevents a launch even if Planner mistakes a reply for work.
  await p.uncheck("#autoStart");
  const proposal = await send("yes.", { propose: true });
  assert.equal(proposal.tasks.length, 1);
  assert.equal(proposal.launch, undefined);
  assert.equal(calls.length, 1);
  await p.click("#homeOverview");
  await p.locator("#homeDisplay .mm-switch button").last().click();
  const cost = p.locator("#homeDisplay section[data-openui=CostSummary]");
  const usage = p.waitForResponse("**/api/home.usage");
  await cost.locator("button[data-usage]").click();
  assert.deepEqual(await (await usage).json(), {
    rows: [],
    routing: { home: 0, planner: 1, estimatedUsd: null },
  });
  await cost.getByText(/報告 0 回、Planner 1 回/).waitFor();
  assert.match(await cost.innerText(), /推定額 不明/);
  assert.match(await cost.innerText(), /作業者の実行に該当する記録はありません/);
  await p.click("#homeOverview");
  await p.check("#autoStart");
  // The preference stays on. Planner returns no work for conversational turns,
  // including words formerly intercepted even without a pending question.
  await send("出力形式を決めよう");
  for (const reply of ["はい", "いいえ", "yes.", "NO!", "はい。", "resume", "extend qc"]) {
    const result = await send(reply);
    assert.deepEqual(result.tasks, []);
    assert.equal(result.launch, undefined);
    assert.ok(posts.at(-1).requestId);
    assert.equal(calls.at(-1).input.request, reply);
  }
  const work = await send("Implement the approval buttons", { propose: true });
  assert.ok(work.launch.results[0].started);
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
  // Even an exact option label or an old command is a Planner message.
  for (const reply of ["はい", "承認", "Decline", "Allow attempt", "approve!"]) {
    assert.equal((await send(reply)).launch, undefined);
    assert.equal(await card.isVisible(), true);
  }
  await p.selectOption("#project", "bravo");
  await send("no");
  assert.equal(calls.at(-1).input.current, "bravo");
  assert.deepEqual(calls.at(-1).input.conversation, []);
  assert.equal(await card.isVisible(), true);
  assert.doesNotMatch(await p.innerText("#hubChat"), /出力形式を決めよう/);
  assert.deepEqual(decisions, []);
  assert.deepEqual(errors, []);
  console.log("PASS Planner routing, unchanged launch preferences and explicit decision controls");
}, (input, step, tool) => {
  if (tool === "home_update") return { message: "Inspect the scope first.", recommend: "none" };
  if (!offerPlan) return { message: "出力は CSV 形式でよろしいですか？", tasks: [] };
  return { message: "提案", tasks: [{ project: input.current, goal: "Review format", steps: [step] }] };
}, "ja", {
  models: [{ provider: "faux", model: "planner-test" }, { provider: "faux", model: "home-test" }],
  defaults: { roles: { home: { model: 1 }, planner: { model: 0 } } },
  semanticMemory: false,
});
