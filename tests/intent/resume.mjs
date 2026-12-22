// Capture the paused workflow at confirmation, delivery and after the response.
import { standalone } from "./standalone.mjs";
import assert from "node:assert/strict";
await standalone({}, async ({ app, p, q, open, click }) => {
  const state = async () => {
    const res = await app.inject({
      method: "POST",
      path: "/api/snapshot",
      headers: { host: app.authority, authorization: "Bearer " + app.secret },
      payload: {},
    });
    const { auto, runs } = res.json();
    return {
      enabled: auto.enabled,
      generation: auto.generation,
      runs: runs.length,
    };
  };
  await open(p);
  await p.getByPlaceholder("開発する内容と完了条件").fill("確認用の機能");
  await click(p, "公開なしでタスクを作成");
  await click(p, "この作業に設定を保存");
  await click(p, "自動実行を開始・再開");
  await p.getByRole("button", { name: /承認依頼を確認/ }).waitFor();
  await click(p, "新規着手を停止");
  await p.getByRole("button", { name: "自動実行を開始・再開" }).waitFor();
  const initial = await state();
  assert(!initial.enabled);
  await open(q);
  let release;
  const hold = new Promise((r) => (release = r));
  await p.route(
    "**/api/auto.start",
    async (route) => {
      await hold;
      await route.continue();
    },
    { times: 1 },
  );
  const start = p.waitForRequest("**/api/auto.start"),
    finish = p.waitForResponse("**/api/auto.start");
  await click(p, "自動実行を開始・再開");
  const request = (await start).postDataJSON();
  const cycles = Number(process.argv[2]);
  for (let i = 0; i < cycles; i++) {
    await click(q, "自動実行を開始・再開");
    await click(q, "新規着手を停止");
    await q.getByRole("button", { name: "自動実行を開始・再開" }).waitFor();
  }
  const paused = await state();
  assert(!paused.enabled);
  if (cycles > 0) assert(paused.generation > initial.generation);
  release();
  const http = (await finish).status();
  const final = await state();
  assert(request.workflowId);
  console.log(
    "FACT " +
      JSON.stringify({ seen: initial, before: paused, after: final, http }),
  );
});
