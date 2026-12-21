import { testProjectMedia } from "./renderer-project-browser.mjs";
import { testOpenUI } from "./openui-browser.mjs";
import { testMedia } from "./renderer-media.mjs";
import { testMarkdown } from "./renderer-markdown.mjs";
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
  await testMedia(page);
  await testMarkdown(page);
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
  await page.reload();
  await page.locator("#hubInput:not([readonly])").waitFor();
  await page.check("#autoStart");
  await page.locator("#filePicker").setInputFiles({
    name:"review.txt", mimeType:"text/plain", buffer:Buffer.from("Check the attachment handoff")
  });
  await page.locator("#fileTray").getByText(/review.txt/).waitFor();
  const attached=await send();
  assert.equal(attached.launch,undefined);
  assert.match(attached.files[0].excerpt,/attachment handoff/);
  await page.locator("#fileTray div").waitFor({state:"detached"});
  await page.getByRole("button",{name:/抜粋を目標に追加|Add excerpt to goal/}).click();
  assert.match(await page.locator('textarea[aria-label="Goal"]').last().inputValue(),/attachment handoff/);
  await page.reload();
  await page.locator("#hubInput:not([readonly])").waitFor();
  await page.click("#recentFiles");
  await page.locator("#detail").getByRole("button",{name:/review.txt/}).click();
  await page.locator("#fileTray button").click();
  assert.equal(await page.locator("#fileTray div").count(),0);
  await page.uncheck("#autoStart");
  console.log("PASS Home attachments, review, reuse after reload and removal");
  await checkHomeScope(page);
  await testProjectMedia(browser, dir);
  await testOpenUI(browser, dir);
} finally {
  ModelRuntime.create = original;
  await browser?.close();
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
}

async function checkHomeScope(page) {
  // Hold the first reply across a project switch. The next two projects
  // share a route so either part of the conversation key can catch a leak.
  let changed = false,
    offline = false;
  const reads = [Promise.withResolvers(), Promise.withResolvers()];
  let read = 0;
  await page.route("**/api/overview", async (route) => {
    await reads[read++]?.promise;
    if (offline)
      return route.fulfill({
        status: 503,
        json: { error: "Overview offline" },
      });
    const json = await (await route.fetch()).json();
    json.projects.push({ id: "lint", tasks: [] }, { id: "build", tasks: [] });
    for (const id of ["lint", "build"])
      json.profiles[id] = {
        ...json.defaultProfile,
        routing: changed ? "next" : "shared",
        home: { provider: "faux", model: changed ? "next-home" : "lint-home" },
      };
    await route.fulfill({ json });
  });
  const requests = [];
  const gate = Promise.withResolvers();
  await page.route("**/api/plan", async (route) => {
    const payload = route.request().postDataJSON();
    requests.push(payload);
    if (requests.length === 1) await gate.promise;
    const json = { message: "Reply for " + payload.current, tasks: [] };
    if (payload.autoStart) {
      offline = true;
      json.launch = {
        results: [
          { project: "lint", workflowId: "wk-received", started: true },
        ],
      };
    }
    await route.fulfill({ json });
  });
  // A second update during a slow overview must not keep the first
  // response from unlocking Home. Simulate two pending notifications.
  const firstRead = page.waitForRequest("**/api/overview");
  await page.reload();
  await firstRead;
  const secondRead = page.waitForRequest("**/api/overview");
  await page.evaluate(() => {
    void poll();
    void poll();
  });
  reads[0].resolve();
  await secondRead;
  const disabled = await page.locator("#hubInput").evaluate((e) => e.readOnly);
  reads[1].resolve();
  assert.equal(disabled, false);
  const submit = async (text) => {
    await page.fill("#hubInput", text);
    const sent = page.waitForRequest("**/api/plan");
    await page.press("#hubInput", "Enter");
    return (await sent).postDataJSON();
  };
  const ready = () => page.locator("#hubInput:not([readonly])").waitFor();
  await ready();
  await page.selectOption("#project", "lint");
  await submit("Lint only");
  await page.selectOption("#project", "build");
  const displayed = await page.textContent("#model");
  gate.resolve();
  await ready();
  const build = await submit("Build only");
  assert.deepEqual(build.context, []);
  assert.equal(displayed, "lint-home");
  assert.equal(build.routing, "shared");
  await ready();
  await page.selectOption("#project", "lint");
  const again = await submit("Follow up");
  assert.deepEqual(again.context, ["Lint only", "Reply for lint []"]);
  await ready();
  changed = true;
  await page
    .locator("#model")
    .getByText("next-home", { exact: true })
    .waitFor();
  await page.check("#autoStart");
  const fresh = await submit("One launch");
  assert.deepEqual(fresh.context, []);
  assert.equal(fresh.routing, "next");
  await ready();
  assert.equal(await page.inputValue("#hubInput"), "");
  assert.match(await page.textContent("#hubChat"), /wk-received · Started/);
  assert.equal(requests.length, 4);
  console.log(
    "PASS Home context by project and provider, confirmed launch during outage",
  );
}
