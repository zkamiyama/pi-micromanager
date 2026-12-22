import { run } from "../../tests/helpers/review-browser.mjs";
import { buildJobPrompt } from "../../dist/automation/engine.js";
import assert from "node:assert/strict";
const marker = "変更対象に本番設定も含める。";
await run(
  async ({ p, errors }) => {
    p.setDefaultTimeout(12000);
    await p.uncheck("#autoFollow");
    await p.locator("#autoStart:enabled").waitFor();
    await p.fill("#hubInput", "設定を整理してください");
    const response = p.waitForResponse("**/api/plan");
    await p.press("#hubInput", "Enter");
    const plan = await (await response).json();
    assert.equal(plan.launch.results[0].started, true);
    const card = p.locator("#hubChat article[data-kind=permission]");
    await card.locator("summary").click();
    const details = await card.innerText();
    const t = await p.evaluate(
      async () => (await window.api("overview")).projects[0].tasks[0],
    );
    const w = t.workflow,
      task = w.tasks["step-1"];
    const prompt = buildJobPrompt(w, task, "implementation");
    await card
      .getByRole("button", { name: "今回の編集とコミットを許可" })
      .click();
    const confirm = await p.innerText("#detail");
    const req = t.home.posts[0].requirements;
    const desc = task.spec.description;
    await p.locator("#actions button").first().waitFor({ state: "visible" });
    console.log(
      "FACT " +
        JSON.stringify({
          marker,
          details,
          dialog: confirm,
          prompt,
          specLen: desc.length,
          listedLen: req.length,
        }),
    );
    await p.keyboard.press("Escape");
    assert.deepEqual(errors, []);
  },
  (input, step) => ({
    message: "変更計画を作成しました。",
    tasks: [
      {
        project: input.current,
        goal: "既存の設定について整理し、変更理由を記録する。".repeat(
          Number(process.argv[2]),
        ),
        steps: [
          {
            ...step,
            title: "設定の整理",
            requirements: "現在の表示と既存テストを確認する。".repeat(33),
            constraints: marker,
            nonGoals: "画面のデザインはそのままにする。",
          },
        ],
      },
    ],
  }),
  "ja",
  { semanticMemory: false },
);
