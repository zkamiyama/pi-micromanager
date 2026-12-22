// Real local-owner control plane. Stop at the pre-commit gate, before model dispatch.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStudio } from "../studio/server.mjs";
const tmp = mkdtempSync(join(tmpdir(), "studio-owner-"));
const project = join(tmp, "project");
execFileSync("/usr/bin/git", ["init", "-q", "-b", "main", project]);
writeFileSync(join(project, "initial"), "hello");
execFileSync("/usr/bin/git", ["-C", project, "add", "initial"]);
execFileSync("/usr/bin/git", [
  "-C",
  project,
  "-c",
  "user.email=fixture@example.org",
  "-c",
  "user.name=Fixture",
  "commit",
  "-qm",
  "test",
]);
const app = await openStudio({
  project,
  state: join(tmp, "state"),
  models: [{ provider: "faux", model: "faux-1" }],
  publication: [{ repository: "fixture/disposable", baseBranch: "main" }],
});
const b = await chromium.launch({ chromiumSandbox: true });
try {
  const p = await b.newPage();
  p.setDefaultTimeout(15000);
  p.on("dialog", (d) => d.accept());
  p.on("pageerror", (e) => console.log(e.message));
  const click = (name) =>
    p.getByRole("button", { name, exact: true }).first().click();
  await p.addInitScript(() => localStorage.setItem("studio-tip-language", "ja"));
  await p.goto("http://" + app.authority + "/#" + app.secret);
  const goal = p.getByPlaceholder("開発する内容と完了条件");
  const long = "条".repeat(1500) + "個人情報は含めない";
  await goal.fill(long);
  assert.equal(await goal.inputValue(), long);
  await p.getByRole("alert").filter({ hasText: "1,500文字以内" }).waitFor();
  assert(
    await p
      .getByRole("button", { name: "公開なしでタスクを作成" })
      .isDisabled(),
  );
  assert(
    await p.locator("button").filter({ hasText: "計画だけ作成" }).isDisabled(),
  );
  await goal.fill("確認用の機能");
  await click("公開なしでタスクを作成");
  await click("この作業に設定を保存");
  await click("自動実行を開始・再開");
  await p.getByRole("button", { name: /承認依頼を確認/ }).click();
  await p
    .getByText(/git.commit/)
    .first()
    .waitFor();
  await click("拒否");
  await p
    .getByText(/rejected/)
    .first()
    .waitFor();
  await p.reload();
  await click("レビュー");
  assert.ok(
    await p
      .getByText(/rejected/)
      .first()
      .isVisible(),
  );
  // No launch. A default-only policy is legal, and parallel is a distinct
  // scheduling mode, not a truthy alias for sequential implementation.
  await p.getByTitle("設定", { exact: true }).click();
  const editor = p.locator('textarea[rows="15"]');
  const settings = JSON.parse(await editor.inputValue());
  settings.permissions = { default: "deny" };
  settings.config.convergenceMode = "parallel";
  await editor.fill(JSON.stringify(settings));
  await click("目標の設定を保存");
  await p.getByPlaceholder("例　請求書に配送先の住所を追加").waitFor();
  const copy = await p.locator(".setup").innerText();
  assert.match(copy, /git.push\s+deny/);
  assert.match(copy, /並列実装可/);
  console.log("Owner: create, configure, start, reject, reload passed");
} finally {
  await b.close();
  await app.close();
  rmSync(tmp, { recursive: true, force: true });
}
