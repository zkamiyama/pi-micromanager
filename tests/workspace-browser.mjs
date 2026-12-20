import { chromium } from "playwright";
import { openStudio } from "../studio/server.mjs";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir, homedir } from "node:os";
import assert from "node:assert/strict";
const live = process.argv.includes("--use-luna");
const dir = mkdtempSync(join(tmpdir(), "workspace-browser-"));
const app = await openStudio({
  projects: {},
  state: join(dir, "state"),
  newProjectRoot: join(dir, "projects"),
  ...(live
    ? {
        modelAuthFile: join(homedir(), ".pi/agent/auth.json"),
        models: [{ provider: "openai", model: "gpt-6-luna" }],
      }
    : { models: [{ provider: "faux", model: "faux-1" }] }),
});
let browser;
try {
  browser = await chromium.launch({ chromiumSandbox: true });
  const p = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  p.setDefaultTimeout(6500);
  const errors = [];
  p.on("pageerror", (e) => {
    errors.push(e.message);
    console.log(
      e.message,
      e.stack?.split("\n")[1]?.split("/workspace.js").at(-1)?.slice(-30),
    );
  });
  p.on("console", (m) => {
    if (m.type() === "error")
      console.log(m.text().split("http")[0].slice(0, 130));
  });
  await p.goto("http://" + app.authority + "/#" + app.secret);
  await p.locator("#home svg path").waitFor();
  await p.setViewportSize({ width: 390, height: 844 });
  await p.locator("#home svg path").waitFor();
  await p.setViewportSize({ width: 1400, height: 900 });
  await p
    .locator("#model")
    .getByText(live ? "gpt-6-luna" : "faux-1")
    .waitFor();
  await p.fill(
    "#hubInput",
    live
      ? "Create two new local projects luna-alpha and luna-beta. In each write a README.md containing only the project name. One task and one step per project."
      : "Create a fixture <img src=x>",
  );
  const planned = live
    ? p.waitForResponse((r) => r.url().endsWith("/api/plan"), {
        timeout: 100000,
      })
    : null;
  await p.click(live ? "#hubForm .primary" : "#manual");
  if (planned) {
    const result = await (await planned).json();
    assert.ok(result.tasks?.length === 2, result.error || result.message);
  }
  if (!live) await p.fill('[aria-label="Target project"]', "alpha");
  const button = (name) => p.getByRole("button", { name, exact: true }).first();
  await button("Start").waitFor({ timeout: 6000 });
  if (live)
    assert.deepEqual(
      (
        await p
          .locator(".packet input")
          .evaluateAll((els) => els.map((x) => x.value))
      ).sort(),
      ["luna-alpha", "luna-beta"],
    );
  console.log("Plan OK");
  if (!live) p.once("dialog", (dialog) => dialog.accept());
  await button("Start").click();
  await p
    .locator("#inboxList")
    .getByText("Reject", { exact: true })
    .first()
    .waitFor({ timeout: 18000 });
  await button("Open DAG").click();
  await p.locator("#cell0").waitFor();
  await p.click("#cell0 [aria-label=Quality]");
  await p.locator("#auditBody").getByText("No run yet").waitFor();
  await p.click("#auditClose");
  assert.equal(await p.locator(".cell img").count(), 0);
  await p.click("#grid");
  await p.click("#free");
  const percent = await p.textContent("#percent");
  await p.locator("#graph").hover({ position: { x: 80, y: 80 } });
  await p.mouse.wheel(0, 180);
  await p.waitForFunction(
    (old) => document.querySelector("#percent").textContent !== old,
    percent,
  );
  await p.locator("#cell0 .cap").dblclick();
  await p.locator("#focusInput").fill("Saved draft");
  await p.click("#focusView [aria-label=Quality]");
  await p.locator("#auditBody").getByText("No run yet").waitFor();
  await p.keyboard.press("Escape");
  await p.locator("#audit").waitFor({ state: "hidden" });
  assert.equal(await p.inputValue("#focusInput"), "Saved draft");
  await p.click("#focusExit");
  await p.locator("#focusView").waitFor({ state: "hidden" });
  assert.equal(await p.inputValue("#cell0 textarea"), "Saved draft");
  if (live) {
    await p.selectOption("#project", "luna-beta");
    await p.selectOption("#project", "luna-alpha");
  }
  await p.click("#home");
  await p.click("#revisions");
  await p.locator("#auditBody").getByText("History", { exact: true }).waitFor();
  if (!live) {
    await p.route(
      "**/api/metrics",
      (route) =>
        route.fulfill({
          json: {
            rows: [
              { project: "alpha", version: null, attempts: 2, reviews: 1 },
              {
                project: "alpha",
                version: "a".repeat(64),
                attempts: 205,
                green: 201,
                missingTests: 1,
                reviews: 4,
                passed: 3,
                missingReviews: 0,
                inconclusive: 1,
              },
            ],
          },
        }),
      { times: 1 },
    );
    await p.click("#auditRefresh");
    const body = p.locator("#auditBody");
    await body.getByText("208 / 209 sealed outcomes matched").waitFor();
    assert.match(await body.textContent(), /Profile unavailable/);
    assert.match(
      await body.textContent(),
      /201 \/ 205 confirmed passes · 1 unknown/,
    );
    assert.match(await body.textContent(), /75%\s+·\s+3 \/ 4/);
    assert.doesNotMatch(await body.textContent(), /98%/);
  }
  await p.click("#auditClose");
  await button("Reject").click();
  await p.click("#actions button");
  await p.waitForFunction(
    (n) =>
      Array.from(document.querySelectorAll("#inboxList button")).filter(
        (b) => b.textContent === "Reject",
      ).length === n,
    live ? 1 : 0,
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS",
    live ? "GPT-Luna × 2 projects" : "manual",
    "approval, graph, zoom, maximize, draft, home, reject",
  );
} finally {
  await browser?.close();
  for (const ws of app.websocketServer.clients) ws.terminate();
  await app.close();
  rmSync(dir, { recursive: true, force: true });
}
