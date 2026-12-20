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
});
const b = await chromium.launch({ chromiumSandbox: true });
try {
  const p = await b.newPage();
  p.setDefaultTimeout(15000);
  p.on("dialog", (d) => d.accept());
  p.on("pageerror", (e) => console.log(e.message));
  const click = (name) =>
    p.getByRole("button", { name, exact: true }).first().click();
  await p.goto("http://" + app.authority + "/#" + app.secret);
  await p.getByPlaceholder("開発する内容と完了条件").fill("確認用の機能");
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
  await click("Review");
  assert.ok(
    await p
      .getByText(/rejected/)
      .first()
      .isVisible(),
  );
  console.log("Owner: create, configure, start, reject, reload passed");
} finally {
  await b.close();
  await app.close();
  rmSync(tmp, { recursive: true, force: true });
}
