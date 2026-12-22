import { chromium } from "playwright";
import { openStudio } from "../studio/server.mjs";
import assert from "node:assert/strict";
const app = await openStudio({});
const browser = await chromium.launch({ chromiumSandbox: true });
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(12000);
  await p.goto(
    process.env.STUDIO_PREVIEW
      ? new URL("../dist/micromanager-demo.html", import.meta.url).href
      : "http://" + app.authority + "/#" + app.secret,
  );
  const click = (name) =>
    p.getByRole("button", { name, exact: true }).first().click();
  await p.locator(".taskcard").first().waitFor();
  if (process.env.SNAP)
    await p.screenshot({ path: process.env.SNAP + "/desktop.png" });
  await click("作業を開始");
  await click("テスト合格");
  await click("QC 合格");
  await click("Workflow");
  await p.locator(".react-flow__node").first().waitFor();
  assert.equal(await p.locator(".react-flow__node").count(), 4);
  await p.locator(".react-flow__node").nth(1).click();
  await click("Journal");
  await p.getByText("qc_finalized", { exact: true }).first().waitFor();
  await click("Review");
  await click("Orchestra");
  await p
    .locator(".taskcard")
    .filter({ hasText: "印刷プレビューを調整" })
    .click();
  await p.getByPlaceholder("調査したいことを入力").fill("折り返しを調べる");
  await click("次の QC 後に止めて調査");
  await click("調査を計画");
  await click("テスト合格");
  await click("QC 合格");
  for (const title of ["原因を調査", "Synthesize independent diagnoses"]) {
    await p
      .getByRole("heading", { name: title, exact: true, level: 3 })
      .click();
    await click("作業を開始");
    await click("作業を完了");
  }
  await p
    .locator(".taskcard")
    .filter({ hasText: "印刷プレビューを調整" })
    .click();
  await click("QC 合格を受理");
  await p
    .locator(".taskcard")
    .filter({ hasText: "長い住所の回帰テスト" })
    .getByText("開始可能")
    .waitFor();
  await p.reload();
  await p.locator(".taskcard").first().waitFor();
  for (const width of [390, 768]) {
    await p.setViewportSize({ width, height: 820 });
    for (const tab of ["Orchestra", "Workflow", "Review", "Journal"]) {
      await click(tab);
      await p.waitForTimeout(300);
      assert.equal(
        await p.evaluate(() => document.documentElement.scrollWidth),
        width,
        tab,
      );
      if (process.env.SNAP && width === 390)
        await p.screenshot({ path: process.env.SNAP + "/" + tab + ".png" });
    }
  }
  await click("新規作成");
  const goal = p.getByPlaceholder("例　請求書に配送先の住所を追加");
  const long = "条".repeat(160) + "個人情報は含めない";
  await goal.fill(long);
  assert.equal(await goal.inputValue(), long);
  await p.getByRole("alert").filter({ hasText: "160文字以内" }).waitFor();
  const create = p.getByRole("button", { name: "デモタスクを作成" });
  assert(await create.isDisabled());
  await goal.fill("短い目標");
  assert(await create.isEnabled());
  assert.deepEqual(errors, []);
  console.log("Studio browser journey passed");
} finally {
  await browser.close();
  await app.close();
}
