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
const inputs = [];
let browser, app;
try {
  ModelRuntime.create = async () => ({
    getModel(provider, id) {
      return { provider, id };
    },
    async completeSimple(model, context) {
      const tool = context.tools[0].name;
      calls.push([model.id, tool]);
      inputs.push(JSON.parse(context.messages[0].content));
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
  // Keep the word-only path reproducible even if the owner installed the model.
  const home = process.env.HOME;
  process.env.HOME = dir;
  app = await openStudio({
    projects: {},
    state: join(dir, "state"),
    newProjectRoot: join(dir, "projects"),
    models: [
      { provider: "faux", model: "planner-test" },
      { provider: "faux", model: "home-test" },
    ],
    defaults: { roles: { home: { model: 1 }, planner: { model: 0 } } },
  }).finally(() => {
    if (home === undefined) delete process.env.HOME;
    else process.env.HOME = home;
  });
  browser = await chromium.launch({ chromiumSandbox: true });
  const page = await browser.newPage();
  await page.addInitScript(() => localStorage.setItem("studio-tip-language", "en"));
  page.setDefaultTimeout(8000);
  await page.goto("http://" + app.authority + "/#" + app.secret);
  await page.getByText("home-test", { exact: true }).waitFor();
  assert.ok(await page.isChecked("#autoStart"));
  assert.equal(await page.isVisible("#memory"), false);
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
  await checkProjectMemory(page, send);
  await checkHomeScope(page);
  await testProjectMedia(browser, dir);
  await testOpenUI(browser, dir);
} finally {
  ModelRuntime.create = original;
  await browser?.close();
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
}

async function checkProjectMemory(page, send) {
  const note = "出力には UTF-8 を使う";
  const updated = "Parser fixtures use JSON lines.";
  const saved = page.locator("#memoryList article");
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.inputValue("#project"), "parser");
  await page.click("#memory");
  assert.match(await page.textContent("#memoryTitle"), /parser/);
  await page.fill("#memoryText", note);
  await page.check("#memoryPinned");
  await page.click("#memorySave");
  await saved.getByText(note, { exact: true }).waitFor();
  assert.ok(await page.locator("#memoryDialog").evaluate(
    (dialog) => dialog.scrollWidth <= dialog.clientWidth,
  ));
  await page.reload();
  await page.click("#memory");
  await saved.getByText(note, { exact: true }).waitFor();
  await page.click("#memoryClose");
  const checkRecall = async (text, pinned) => {
    const before = inputs.length;
    const response = await send();
    assert.equal(response.tasks?.length, 1, JSON.stringify(response));
    await page.locator("#hubInput:not([readonly])").waitFor();
    assert.equal(inputs.length, before + 2);
    const [home, planner] = inputs.slice(before);
    assert.equal(home.current, "parser");
    assert.deepEqual(
      home.projectMemory?.map(({ text, pinned }) => ({ text, pinned })),
      text ? [{ text, pinned }] : undefined,
    );
    assert.equal(planner.projectMemory, undefined);
    assert.ok(!JSON.stringify(planner).includes(note));
    assert.ok(!JSON.stringify(planner).includes(updated));
  };
  await checkRecall(note, true);
  await page.click("#memory");
  await saved.locator(".memoryEdit").click();
  assert.ok(await page.isChecked("#memoryPinned"));
  await page.uncheck("#memoryPinned");
  await page.fill("#memoryText", updated);
  await page.click("#memorySave");
  await saved.getByText(updated, { exact: true }).waitFor();
  assert.equal(await saved.count(), 1);
  assert.match(await page.textContent("#memorySearchMode"), /npm run memory:setup/);
  const before = inputs.length;
  const draft = await page.inputValue("#hubInput");
  const matches = page.locator("#memoryMatches");
  await page.click("#memoryPreviewLabel");
  await page.fill("#memoryQuery", "Build parser");
  await page.press("#memoryQuery", "Enter");
  await matches.getByText(updated, { exact: true }).waitFor();
  assert.ok(await page.locator("#memoryDialog").evaluate(
    (dialog) => dialog.scrollWidth <= dialog.clientWidth,
  ));
  await page.fill("#memoryQuery", "Unrelated");
  assert.equal(await matches.textContent(), "");
  await page.click("#memoryCheck");
  await matches.filter({ hasText: /^(No matching notes[.]|該当するメモはありません。)$/ }).waitFor();
  assert.equal(inputs.length, before);
  assert.equal(await page.inputValue("#hubInput"), draft);
  await page.click("#memoryClose");
  await checkRecall(updated, false);
  await page.click("#memory");
  assert.equal(await page.inputValue("#memoryQuery"), "");
  assert.equal(await matches.textContent(), "");
  page.once("dialog", (dialog) => dialog.accept());
  await saved.locator(".memoryForget").click();
  await saved.waitFor({ state: "detached" });
  await page.click("#memoryClose");
  await checkRecall();
  await page.setViewportSize(viewport);
  console.log("PASS project memory save, reload, word preview, Home-only recall, edit and deletion");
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
      json.batch = "b" + payload.requestId;
      json.tasks = [{ project: "lint", goal: payload.text }];
      json.launch = {
        results: [
          { project: "lint", workflowId: "wk-" + json.batch + "-0", started: true },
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
  const transcript = () => page.innerText("#hubChat");
  assert.doesNotMatch(await transcript(), /Lint only|Reply for lint/);
  const build = await submit("Build only");
  assert.deepEqual(build.context, []);
  assert.equal(displayed, "lint-home");
  assert.equal(build.routing, "shared");
  await ready();
  await page.selectOption("#project", "lint");
  assert.match(await transcript(), /Lint only/);
  assert.match(await transcript(), /Reply for lint/);
  assert.doesNotMatch(await transcript(), /Build only|Reply for build/);
  const again = await submit("Follow up");
  assert.deepEqual(again.context, ["Lint only", "Reply for lint []"]);
  await ready();
  changed = true;
  await page
    .locator("#model")
    .getByText("next-home", { exact: true })
    .waitFor();
  await page.check("#autoStart");
  assert.doesNotMatch(await transcript(), /Follow up|Reply for lint/);
  const fresh = await submit("One launch");
  assert.deepEqual(fresh.context, []);
  assert.equal(fresh.routing, "next");
  await ready();
  assert.equal(await page.inputValue("#hubInput"), "");
  assert.ok((await page.textContent("#hubChat")).includes("wk-b" + fresh.requestId + "-0 · Started"));
  assert.equal(requests.length, 4);
  console.log(
    "PASS Home context by project and provider, confirmed launch during outage",
  );
}
