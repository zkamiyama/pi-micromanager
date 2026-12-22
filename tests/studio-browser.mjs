import { chromium } from "playwright";
import { openStudio } from "../studio/server.mjs";
import assert from "node:assert/strict";
const app = await openStudio({});
const browser = await chromium.launch({ chromiumSandbox: true });
try {
  const p = await browser.newPage({ locale: "ja-JP", viewport: { width: 1440, height: 900 } });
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
  const language = p.locator("#lang");
  const checkEnglish = async () => {
    await p.getByRole("button", { name: "Start task", exact: true }).waitFor();
    assert.equal(await p.locator("html").getAttribute("lang"), "en");
    assert.equal(await language.inputValue(), "en");
    assert.doesNotMatch(await p.innerText("body"), /[ぁ-んァ-ン一-龠]/);
  };
  await checkEnglish();
  await p.evaluate(() => localStorage.setItem("studio-tip-language", "unsupported"));
  await p.reload();
  await checkEnglish();
  for (const width of [320, 390, 768, 1024, 1440]) {
    await p.setViewportSize({ width, height: 860 });
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width);
    const overflow = await p.locator("button, select").evaluateAll((items) =>
      items.filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.textContent),
    );
    assert.deepEqual(overflow, [], "Clipped controls at " + width);
  }
  await language.selectOption("ja");
  await p.getByText("印刷プレビューを調整", { exact: true }).first().waitFor();
  await p.reload();
  await p.getByRole("button", { name: "作業を開始" }).waitFor();
  assert.equal(await p.locator("html").getAttribute("lang"), "ja");
  await click("作業を開始");
  await click("テスト合格");
  await click("QC 合格");
  const notice = p.locator("aside[role=status]");
  await notice.filter({ hasText: "操作を記録しました" }).waitFor();
  await language.selectOption("en");
  await notice.filter({ hasText: "Action recorded" }).waitFor();
  assert.doesNotMatch(await p.innerText("body"), /[ぁ-んァ-ン一-龠]/);
  await language.selectOption("ja");
  await notice.filter({ hasText: "操作を記録しました" }).waitFor();
  await click("DAG");
  await p.locator(".react-flow__node").first().waitFor();
  assert.equal(await p.locator(".react-flow__node").count(), 4);
  await p.locator(".react-flow__node").nth(1).click();
  await click("履歴");
  await p.getByText("qc_finalized", { exact: true }).first().waitFor();
  await click("レビュー");
  await click("作業");
  await p
    .locator(".taskcard")
    .filter({ hasText: "印刷プレビューを調整" })
    .click();
  await p.getByPlaceholder("調査したいことを入力").fill("折り返しを調べる");
  await click("次の QC 後に止めて調査");
  await click("調査を計画");
  await click("テスト合格");
  await click("QC 合格");
  for (const title of ["原因を調査", "調査結果をまとめる"]) {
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
  // The server keeps investigation tasks across reloads. The offline demo resets.
  const taskCount = await p.locator(".taskcard").count();
  for (const width of [320, 390, 768]) {
    await p.setViewportSize({ width, height: 820 });
    for (const tab of ["作業", "DAG", "レビュー", "履歴"]) {
      await click(tab);
      await p.waitForTimeout(300);
      if (tab === "DAG") {
        const controls = p.locator(".react-flow__controls");
        await controls.getByRole("button", { name: "全体を表示" }).waitFor();
        assert.deepEqual(await controls.locator("button svg").evaluateAll(
          (icons) => icons.map((icon) => icon.getBoundingClientRect().width >= 10),
        ), [true, true, true]);
        await p.waitForFunction((expected) => {
          const frame = document.querySelector(".graph").getBoundingClientRect();
          const nodes = Array.from(document.querySelectorAll(".react-flow__node"));
          return nodes.length === expected && nodes.every((node) => {
            const box = node.getBoundingClientRect();
            return box.left >= frame.left && box.right <= frame.right &&
              box.top >= frame.top && box.bottom <= frame.bottom;
          });
        }, taskCount);
      }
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
  await language.selectOption("en");
  assert.equal(await p.getByPlaceholder("Example: Add a delivery address to invoices").inputValue(), "短い目標");
  assert.equal(await p.evaluate(() => localStorage.getItem("studio-tip-language")), "en");
  assert.deepEqual(errors, []);
  console.log("Studio browser journey passed");
} finally {
  await browser.close();
  await app.close();
}
