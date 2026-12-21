import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { openStudio } from "../studio/server.mjs";

const dir = mkdtempSync(join(tmpdir(), "home-auto-"));
const original = ModelRuntime.create;
const calls = [];
let browser, app;
try {
  ModelRuntime.create = async () => ({
    getModel(provider, id) {
      return { provider, id };
    },
    async completeSimple(model, context) {
      const tool = context.tools[0].name;
      calls.push([model.id, tool]);
      const result =
        tool === "home_intake"
          ? { delegate: true, message: "Planning" }
          : {
              message: "Proposed",
              tasks: [
                {
                  project: "parser",
                  goal: "Parser",
                  steps: [
                    {
                      title: "Read",
                      requirements: "Read local file",
                      constraints: "Local",
                      nonGoals: "No publishing",
                      criteria: ["Read", "No writes"],
                      after: [],
                    },
                  ],
                },
              ],
            };
      return {
        role: "assistant",
        provider: model.provider,
        model: model.id,
        stopReason: "stop",
        content: [{ type: "text", text: JSON.stringify(result) }],
      };
    },
  });
  app = await openStudio({
    projects: {},
    state: join(dir, "state"),
    newProjectRoot: join(dir, "projects"),
    models: [
      { provider: "faux", model: "planner-test" },
      { provider: "faux", model: "home-test" },
    ],
    defaults: { roles: { home: { model: 1 }, planner: { model: 0 } } },
  });
  browser = await chromium.launch({ chromiumSandbox: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.goto("http://" + app.authority + "/#" + app.secret);
  await page.getByText("home-test", { exact: true }).waitFor();
  assert.ok(await page.isChecked("#autoStart"));
  await page.uncheck("#autoFollow");
  const send = async () => {
    await page.fill("#hubInput", "Build parser");
    const response = page.waitForResponse((r) => r.url().endsWith("/api/plan"));
    await page.press("#hubInput", "Enter");
    return (await response).json();
  };
  const first = await send();
  assert.ok(first.launch?.results[0].started, JSON.stringify(first));
  await page
    .locator("#hubChat")
    .getByText(/Started/)
    .waitFor();
  assert.deepEqual(calls, [
    ["home-test", "home_intake"],
    ["planner-test", "propose_workspace_plan"],
  ]);
  await page.uncheck("#autoStart");
  await page.reload();
  await page.getByText("home-test", { exact: true }).waitFor();
  assert.equal(await page.isChecked("#autoStart"), false);
  assert.equal((await send()).launch, undefined);
  await page
    .getByRole("button", { name: "Start", exact: true })
    .first()
    .waitFor();
  console.log(
    "PASS separate Home and Planner, automatic start and persisted review preference",
  );
} finally {
  ModelRuntime.create = original;
  await browser?.close();
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
}
