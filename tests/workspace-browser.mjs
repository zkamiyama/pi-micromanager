import { chromium } from "playwright";
import { openStudio } from "../studio/server.mjs";
import {
  mkdirSync,
  mkdtempSync,
  rmdirSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir, homedir } from "node:os";
import assert from "node:assert/strict";
const live = process.argv.includes("--use-luna");
const dir = mkdtempSync(join(tmpdir(), "workspace-browser-"));
const fixtureAuth = join(dir, "auth.json");
if (!live) writeFileSync(fixtureAuth, "{}", { mode: 0o600 });
const app = await openStudio({
  projects: {},
  state: join(dir, "state"),
  newProjectRoot: join(dir, "projects"),
  ...(live
    ? {
        modelAuthFile: join(homedir(), ".pi/agent/auth.json"),
        models: [{ provider: "openai", model: "gpt-6-luna" }],
      }
    : {
        modelAuthFile: fixtureAuth,
        models: [
          { provider: "faux", model: "faux-1" },
          { provider: "opencode-go", model: "claude-haiku-5-5" },
          { provider: "openai-codex", model: "gpt-5.3-codex-spark" },
        ],
      }),
});
let browser;
try {
  browser = await chromium.launch({ chromiumSandbox: true });
  const p = await browser.newPage({ locale: "ja-JP", viewport: { width: 1400, height: 900 } });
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
  await p.locator("#hubInput:not([readonly])").waitFor();
  assert.equal(await p.inputValue("#lang"), "en");
  assert.equal(await p.locator("html").getAttribute("lang"), "en");
  assert.equal(await p.locator("#manual").textContent(), "Manual");
  if (!live) {
    await p.selectOption("#lang", "ja");
    assert.equal(await p.textContent("#draftLabel"), "下書き");
    assert.match(await p.textContent("#inboxList"), /タスクはありません/);
    assert.match(await p.textContent("#hubStats"), /案件/);
    await p.reload();
    await p.locator("#hubInput:not([readonly])").waitFor();
    assert.equal(await p.inputValue("#lang"), "ja");
    assert.equal(await p.locator("html").getAttribute("lang"), "ja");
    await p.selectOption("#lang", "en");
    assert.equal(await p.textContent("#draftLabel"), "Drafts");
    assert.match(await p.textContent("#inboxList"), /No tasks/);
    assert.match(await p.textContent("#hubChat"), /Turn off automatic start to review the DAG first/);
  }
  await p.locator("#home svg path").waitFor();
  await p.setViewportSize({ width: 390, height: 844 });
  await p.locator("#home svg path").waitFor();
  await p.setViewportSize({ width: 1400, height: 900 });
  await p
    .locator("#model")
    .getByText(live ? "gpt-6-luna" : "faux-1")
    .waitFor();
  const waitSaved = () =>
    p.locator('#drafts[data-state="saved"]').waitFor({ state: "attached" });
  if (!live) {
    await p.locator("#diagnostics").click();
    await p.waitForSelector("#diagnosticData:not(:empty)");
    assert.match(
      await p.locator("#diagnosticData").textContent(),
      /environment/,
    );
    const download = p.waitForEvent("download");
    await p.locator("#diagnosticDownload").click();
    const file = await download;
    assert.equal(file.suggestedFilename(), "studio-diagnostics.zip");
    assert.equal(
      readFileSync(await file.path())
        .subarray(0, 2)
        .toString(),
      "PK",
    );
    await p.locator("#diagnosticClose").click();
    await p.fill("#hubInput", "Private by default");
    await p.reload();
    await p.locator('#drafts[data-state="off"]').waitFor();
    assert.equal(await p.inputValue("#hubInput"), "");
    await p.click("#drafts");
    await p.selectOption("#draftDays", "7");
    await p.locator('#drafts[data-state="on"]').waitFor();
    assert.equal(await p.innerText("#draftState"), (await p.inputValue("#lang")) === "ja" ? "オン" : "On");
    await p.click("#draftClose");
    await p.route(
      "**/api/drafts.put",
      (route) =>
        route.fulfill({ status: 409, json: { error: "Draft write failed" } }),
      { times: 1 },
    );
    await p.fill("#hubInput", "保留中の作業");
    await p.locator('#drafts[data-state="error"]').waitFor();
    assert.equal(await p.inputValue("#hubInput"), "保留中の作業");
    await p.click("#drafts");
    await p.getByRole("button", { name: "Retry save" }).click();
    await waitSaved();
    // A deletion can finish after the dialog closes and editing resumes.
    const deletion = Promise.withResolvers();
    await p.route(
      "**/api/drafts.put",
      async (route) => {
        await deletion.promise;
        await route.continue();
      },
      { times: 1 },
    );
    const pending = p.waitForRequest("**/api/drafts.put");
    p.once("dialog", (dialog) => dialog.accept());
    await p.getByRole("button", { name: "Delete", exact: true }).click();
    assert.equal((await pending).postDataJSON().value, null);
    await p.click("#draftClose");
    await p.fill("#hubInput", "New text during deletion");
    deletion.resolve();
    await waitSaved();
    assert.equal(await p.inputValue("#hubInput"), "New text during deletion");
    await p.click("#drafts");
    await p.getByText("New text during deletion", { exact: true }).waitFor();
    p.once("dialog", (dialog) => dialog.accept());
    await p.getByRole("button", { name: "Delete", exact: true }).click();
    await p.getByText("No saved drafts yet.").waitFor();
    await p.click("#draftClose");
    assert.equal(await p.inputValue("#hubInput"), "");
  }
  await p.fill(
    "#hubInput",
    live
      ? "Create two new local projects luna-alpha and luna-beta. In each write a README.md containing only the project name. One task and one step per project."
      : "Create a fixture <img src=x>",
  );
  assert.equal(await p.isChecked("#autoStart"),true);
  if(live)await p.uncheck("#autoStart");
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
  if (!live) {
    const draft = await p.inputValue('[aria-label="Goal"]');
    await p.fill('[aria-label="Requirements"]', "Edited before Start");
    await waitSaved();
    await p.reload();
    await waitSaved();
    assert.equal(await p.inputValue("#hubInput"), draft);
    assert.equal(await button("Start").count(), 0);
    await p.click("#drafts");
    await button("Review plan").click();
    assert.equal(await p.inputValue('[aria-label="Target project"]'), "alpha");
    assert.equal(
      await p.inputValue('[aria-label="Requirements"]'),
      "Edited before Start",
    );
    assert.equal(await p.locator(".packet img").count(), 0);
    for (const index of ["1", "0"]) {
      await p.click("#piSettings");
      if (index === "1") {
        assert.equal(await p.locator("#pi-home").count(), 0);
        assert.equal(await p.inputValue("#pi-planner"),"0");
        await p.selectOption("#pi-architect", "1");
        assert.equal(await p.inputValue("#pi-supervisor"), "1");
        await p.selectOption("#pi-architect", "0");
        assert.equal(await p.inputValue("#pi-supervisor"), "0");
        await p.selectOption("#pi-supervisor", "off");
      }
      await p.selectOption("#pi-qc", index);
      await p.click("#piSave");
      await p.getByText("Saved for future work.").waitFor();
      await p.click("#piClose");
      await button("Start").click();
      await p.getByText("Review changed settings", { exact: true }).waitFor();
      await p.keyboard.press("Escape");
      assert.equal(await p.inputValue('[aria-label="Goal"]'), draft);
    }
    await p.click("#piSettings");
    await p.locator("#pi-supervisor").waitFor();
    assert.equal(await p.inputValue("#pi-supervisor"), "off");
    await p.selectOption("#pi-supervisor", "1");
    assert.equal(await p.isDisabled("#piSave"),false);
    await p.selectOption("#pi-supervisor", "off");
    await p.selectOption("#pi-architect", "1");
    await p.selectOption("#pi-supervisor", "2");
    assert.match(await p.innerText("#piRecovery"), /Cascade on/);
    assert.match(await p.innerText("#piRecovery"), /6 attempts/);
    assert.match(await p.innerText("#piRecovery"), /attempt/i);
    await p.click("#piSave");
    await p.getByText("Saved for future work.").waitFor();
    await p.click("#piClose");
    await button("Start").click();
    await p.getByText("Review changed settings", { exact: true }).waitFor();
    await p.keyboard.press("Escape");
    const preview = await p.innerText(".packet .policy");
    assert.match(preview, /Architect.*opencode-go/);
    assert.match(preview, /DAG Supervisor.*openai-codex/);
    assert.match(preview, /attempt/i);
  }
  console.log("Plan OK");
  if (!live) {
    // A temporary path collision prevents project creation. The approved
    // request must survive a page reload without starting on its own.
    mkdirSync(join(dir, "projects", "alpha"));
    p.once("dialog", (dialog) => dialog.accept());
  }
  if (live) await p.uncheck(".homeFollow input");
  await button("Start").click();
  if (!live) {
    await button("Retry remaining").waitFor();
    rmdirSync(join(dir, "projects", "alpha"));
    await p.reload();
    await button("Retry remaining").waitFor();
    assert.equal(await button("Reject").count(), 0);
    p.once("dialog", (dialog) => dialog.accept());
    await button("Retry remaining").click();
    await p
      .locator("#hubChat")
      .getByText(/alpha · wk-.+ · Started/)
      .waitFor();
    assert.equal(await button("Retry remaining").count(), 0);
  }
  await p
    .locator("#inboxList")
    .getByText("Reject", { exact: true })
    .first()
    .waitFor({ timeout: 18000 });
  await button("Open DAG").click();
  await p.locator("#cell0").waitFor();
  if (!live) {
    const timing = p.locator("#cell0 .edit select");
    const original = await timing.inputValue();
    await p.selectOption("#lang", "ja");
    assert.equal(await timing.inputValue(), original);
    assert.equal(await timing.locator("option").first().textContent(), "今すぐ");
    assert.equal(await p.locator("#fit").getAttribute("aria-label"), "全体を表示");
    await p.locator("#cell0").getByRole("button", { name: "検証結果" }).click();
    await p.locator("#auditBody").getByText("未実行", {exact:true}).waitFor();
    await p.click("#auditClose");
    await p.selectOption("#lang", "en");
    assert.equal(await timing.inputValue(), original);
    assert.equal(await timing.locator("option").first().textContent(), "Now");
    assert.equal(await p.locator("#fit").getAttribute("aria-label"), "Fit graph");
  }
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
  } else {
    await waitSaved();
    await p.reload();
    await waitSaved();
    assert.equal(await p.inputValue("#hubInput"), "");
    await p.click("#drafts");
    assert.equal(await button("Review plan").count(), 0);
    await p.click("#draftClose");
    await p.click("#backDAG");
    assert.equal(await p.inputValue("#cell0 textarea"), "Saved draft");
    await p.locator("#cell0 .cap").dblclick();
    assert.equal(await p.inputValue("#focusInput"), "Saved draft");
    await p.click("#focusExit");
    await checkDraftDelivery(p);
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
  if (live) await button("Reject").click();
  else {
    const card = p.locator('#hubChat [data-kind="permission"]');
    await card.waitFor();
    assert.equal(await card.locator("img").count(), 0);
    await card.getByRole("button", { name: "Allow attempt", exact: true }).click();
    await p
      .locator("#actions button")
      .filter({ hasText: "Allow attempt" })
      .waitFor({ timeout: 5000 });
    await p.keyboard.press("Escape");
    await p.setViewportSize({ width: 390, height: 844 });
    await card.getByRole("button", { name: "Ask Planner" }).click();
    const reply = card.getByRole("textbox");
    await p.route(
      "**/api/home.ask",
      (route) =>
        route.fulfill({
          json: {
            message: "Review <img src=x> ![Audio](<artifacts/音声 1.wav>)",
            recommend: "rejected",
          },
        }),
      { times: 1 },
    );
    await reply.fill("What are the risks?");
    await reply.press("Enter");
    await card.getByText("Planner recommends · Decline").waitFor();
    await card.getByRole("button", { name: /alpha @ HEAD .*artifacts\/音声 1\.wav/ }).waitFor();
    assert.equal(await card.locator("img").count(), 0);
    assert.equal(await card.locator("audio").count(), 0);
    // Neither a translated command nor the exact visible label chooses
    // an option, even if Planner recommended that very option.
    for (const text of ["却下", "Decline", "yes!"]) {
      await p.route("**/api/home.ask", route => route.fulfill({
        json: { message: "Discussion only: " + text, recommend: "none" },
      }), { times: 1 });
      const asked = p.waitForRequest("**/api/home.ask");
      await reply.fill(text);
      await reply.press("Enter");
      const request = (await asked).postDataJSON();
      assert.equal(request.text, text);
      assert.equal(request.choice, undefined);
      await card.getByText("Discussion only: " + text, { exact: true }).waitFor();
      assert.ok(await p.isHidden("#title"));
    }
    await card.getByRole("button", { name: "Decline", exact: true }).click();
    await p.locator("#actions button").waitFor();
    assert.equal(
      await p
        .locator("#inboxList button")
        .filter({ hasText: "Reject" })
        .count(),
      1,
    );
  }
  await p.click("#actions button");
  if (!live)
    await p
      .locator("#hubChat .homeReceipt")
      .filter({ hasText: "Decline" })
      .waitFor();
  await p.waitForFunction(
    (n) =>
      Array.from(document.querySelectorAll("#inboxList button")).filter(
        (b) => b.textContent === "Reject",
      ).length === n,
    live ? 1 : 0,
  );
  if (!live) {
    // No new runs after the model change. Stop before OAuth opens a provider.
    await p.setViewportSize({ width: 390, height: 844 });
    await p.click("#piSettings");
    await p.locator("#pi-qc").waitFor();
    assert.equal(await p.inputValue("#piScope"), "alpha");
    assert.equal(await p.inputValue("#pi-supervisor"), "2");
    await p.selectOption("#pi-qc", "1");
    assert.equal(await p.isDisabled("#piSave"),false);
    await p.selectOption("#pi-architect", "2");
    await p.click("#piState-qc");
    assert.equal(await p.inputValue("#piProvider"), "opencode-go");
    await p.click("#piBrowse summary");
    await p.selectOption("#piSource", "anthropic");
    await p.fill("#piFind", "CLAUDE");
    await p.locator("#piEntry").waitFor();
    const entry = JSON.parse(await p.inputValue("#piEntry"));
    assert.equal(entry.provider, "anthropic");
    assert.match(entry.model, /claude/i);
    assert.equal(
      await p.locator('#piProvider option[value="anthropic"]').count(),
      0,
    );
    await p.selectOption("#piSource", "opencode-go");
    await p.selectOption("#piCandidate", "claude-haiku-5-5");
    await p.click("#piUse");
    const key = "example-fake-key";
    await p.fill("#piApiKey", key);
    await p.click("#piStoreKey");
    await p.getByText("Credential saved for opencode-go.").waitFor();
    assert.equal(await p.inputValue("#piApiKey"), "");
    assert.equal(JSON.parse(readFileSync(fixtureAuth))["opencode-go"].key, key);
    assert(!(await p.content()).includes(key));
    await p.selectOption("#piProvider", "openai-codex");
    await p.click("#piOAuth");
    await p.locator("select#piAnswer").waitFor();
    await p.click("#piCancel");
    await p.locator("#piSignIn").waitFor({ state: "hidden" });
    await p.click("#piModels");
    assert.equal(await p.inputValue("#pi-qc"), "1");
    await p.click("#piSave");
    await p.getByText("Saved for future work.").waitFor();
    await p.selectOption("#piScope", "");
    await p.waitForFunction(
      () => document.getElementById("pi-qc").value === "0",
    );
    await p.selectOption("#piScope", "alpha");
    await p.waitForFunction(
      () => document.getElementById("pi-qc").value === "1",
    );
    await p.getByText("Pinned for this project", { exact: false }).waitFor();
    p.once("dialog", (dialog) => dialog.dismiss());
    await p.click("#piReset");
    assert.equal(await p.inputValue("#pi-qc"), "1");
    p.once("dialog", (dialog) => dialog.accept());
    await p.click("#piReset");
    await p.getByText("Inherits workspace defaults.").waitFor();
    assert.equal(await p.inputValue("#pi-qc"), "0");
    assert(await p.locator("#piReset").isHidden());
    await p.click("#piClose");
    await p.click("#drafts");
    const approveDeletion = dialog => dialog.accept();
    p.on("dialog", approveDeletion);
    await p.selectOption("#draftDays", "0");
    await p.locator('#drafts[data-state="off"]').waitFor();
    p.off("dialog", approveDeletion);
    await p.reload();
    await p.locator('#drafts[data-state="off"]').waitFor();
    await p.click("#backDAG");
    assert.equal(await p.inputValue("#cell0 textarea"), "");
    await p.click("#home");
    console.log(
      "PASS scoped model selection, temporary Pi key and OAuth cancel",
    );
  }
  assert.deepEqual(errors, []);
  if (!live) {
    await checkHomeRouting(p);
    await checkClarifications(p);
    await checkSupervision(p);
    await checkRecovery(p);
    await checkInbox(p);
    assert.deepEqual(errors, []);
  }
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

async function checkDraftDelivery(p) {
  // Give the restored node a different run. Intercept every send so this
  // test cannot enqueue a real agent command, even on regression.
  let sends = 0;
  const delivery = Promise.withResolvers();
  const overview = async (route) => {
    const json = await (await route.fetch()).json();
    const t = json.projects[0].tasks[0];
    t.runs = [
      {
        taskId: t.workflow.definition.tasks[0].id,
        phase: "running",
        seat: "worker",
        runId: "impl-step-1-2",
        sessionId: "fixture",
      },
    ];
    await route.fulfill({ json });
  };
  const send = async (route) => {
    const input = route.request().postDataJSON();
    assert.equal(input.runId, "impl-step-1-2");
    assert.equal(input.text, "Saved draft");
    sends++;
    if (sends === 2) await delivery.promise;
    await route.fulfill(
      sends === 1
        ? { status: 409, json: { error: "Fixture conflict" } }
        : { json: { requestId: input.requestId, status: "ok" } },
    );
  };
  await p.route("**/api/overview", overview);
  await p.route("**/api/agents.command", send);
  await p.reload();
  await p.click("#backDAG");
  const input = p.locator("#cell0 textarea");
  assert.equal(await input.inputValue(), "Saved draft");
  p.once("dialog", (dialog) => dialog.dismiss());
  await input.press("Enter");
  assert.equal(sends, 0);
  p.once("dialog", (dialog) => dialog.accept());
  await input.press("Enter");
  await p.locator("#detail").filter({ hasText: "Fixture conflict" }).waitFor();
  await p.keyboard.press("Escape");
  assert.equal(await input.inputValue(), "Saved draft");
  p.once("dialog", (dialog) => dialog.accept());
  const started = p.waitForRequest("**/api/agents.command");
  await input.press("Enter");
  await started;
  // Reopening the graph replaces the form while its command is in flight.
  await p.click("#home");
  await p.click("#backDAG");
  const locked = await input.evaluate((el) => el.readOnly);
  delivery.resolve();
  assert.equal(locked, true);
  await p.waitForFunction(() => {
    const input = document.querySelector("#cell0 textarea");
    return input && !input.readOnly && input.value === "";
  });
  assert.equal(sends, 2);
  await p.unroute("**/api/agents.command", send);
  await p.unroute("**/api/overview", overview);
  await p.reload();
  await p.click("#backDAG");
  assert.equal(await input.inputValue(), "");
  await input.fill("Draft to clear");
  await p.locator('#drafts[data-state="saved"]').waitFor({ state: "attached" });
}

async function checkInbox(p) {
  await p.setViewportSize({ width: 1400, height: 900 });
  // Reproduce a background worker plus two sibling questions in the same workflow.
  let second = "needs_human",
    running = true,
    inboxRead = false;
  await p.route("**/api/overview", async (route) => {
    const json = await (await route.fetch()).json();
    const t = json.projects[0].tasks[0];
    const spec = t.workflow.definition.tasks[0];
    const tasks = ["Background", "First decision", "Second decision"].map(
      (title, i) => ({ ...spec, id: "step-" + (i + 1), title }),
    );
    const activity = route.request().postDataJSON().activity;
    if (activity === null) inboxRead = true;
    tasks.push({
      id: "diag-review-one", title: "Independent diagnosis", kind: "diagnosis",
      role: "reviewer", dependsOn: [{ taskId: "step-2", gate: "qc_finalized" }],
    });
    delete t.workflow.contests;
    t.workflow.definition.tasks = tasks;
    t.workflow.tasks = Object.fromEntries(
      tasks.map((spec, i) => [
        spec.id,
        { spec, status: [running ? "running" : "done", "held", second, "done"][i] },
      ]),
    );
    t.status = "QC budget exhausted for step-3";
    t.runs = running
      ? [{ taskId: "step-1", phase: "running", seat: "worker" }]
      : [];
    t.runs.push({ taskId: "diag-review-one", phase: "sealed", seat: "reviewer", sessionId: "diag" });
    t.history = activity?.project === json.projects[0].id &&
      activity.workflowId === t.workflow.definition.id
      ? [{ taskId: "diag-review-one", at: 2000, text: "Scoped diagnosis result" }]
      : [];
    t.approvals = [];
    await route.fulfill({ json });
  });
  await p.reload();
  const list = p.locator("#inboxList");
  await list
    .getByText(/First decision/)
    .first()
    .waitFor();
  assert.equal(await list.locator(".packet").count(), 2);
  assert.match(await list.innerText(), /Second decision/);
  assert.equal(await p.innerText("#inboxStats"), "1 running · 2 need you");
  const open = list
    .locator(".packet")
    .filter({ hasText: "Second decision" })
    .getByRole("button");
  await open.focus();
  running = false;
  await p.getByText("0 running · 2 need you", { exact: true }).waitFor();
  assert.ok(await open.evaluate((button) => document.activeElement === button));
  await open.press("Enter");
  await p.locator("#cell2 .cap:focus").waitFor();
  assert.equal(inboxRead, true);
  await p.locator("#mini3").getByText("Scoped diagnosis result").waitFor({ state: "attached" });
  await p.click("#home");
  assert.ok(await open.evaluate((button) => document.activeElement === button));
  second = "done";
  await p.getByText("0 running · 1 needs you", { exact: true }).waitFor();
  assert.equal(await list.locator(".packet").count(), 1);
  await p.setViewportSize({ width: 390, height: 844 });
  await list.getByRole("button").click();
  await p.locator("#cell1 .cap:focus").waitFor();
  await p.click("#home");
  await list.getByRole("button").waitFor();
  await p.click("#closeInbox");
  await p.locator("#hubInput").waitFor();
}

async function checkRecovery(p) {
  // Reproduce paused recovery with untrusted model text. Intercept scheduling
  // so even a broken test cannot dispatch paid work.
  const events = [
    {
      taskId: "step-1",
      at: 1000,
      role: "architect",
      event: "advise",
      summary: "Inspect the fixture <img src=x>",
    },
    {
      taskId: "step-1",
      at: 2000,
      role: "supervisor",
      event: "pause",
      summary: "Waiting for owner review",
      runId: "sample-run",
    },
  ];
  let resumes = 0,
    epoch = 3,
    workflowId;
  const overview = async (route) => {
    const json = await (await route.fetch()).json();
    const t = json.projects[0].tasks[0];
    workflowId = t.workflow.definition.id;
    t.workflow.tasks["step-1"].status = "ready";
    t.enabled = false;
    t.status = "Stopped";
    delete t.declinedStep;
    // The event log lists newer rows first. A decision can share the
    // millisecond of the request it supersedes.
    t.recoveryHistory = [
      events[1],
      { ...events[1], event: "review", summary: "Review requested" },
    ];
    if (resumes) {
      t.status =
        "Paused after interrupted recovery review. Inspect the original incident before resuming.";
      t.recoveryHistory = [
        { ...events[1], event: "wait", summary: "Observe the worker" },
      ];
    }
    await route.fulfill({ json });
  };
  const inspect = async (route) => {
    const json = await (await route.fetch()).json();
    json.recoveryHistory = [
      ...events.toReversed(),
      { ...events[0], event: "progress", summary: "The worker replied" },
      { ...events[0], event: "wait", summary: "Observe the worker" },
      {
        ...events[0],
        event: "recovered",
        summary: "Read-only recheck returned fail",
      },
    ];
    json.recoveryOutcomes = {
      intervened: 3,
      verifiedPassed: 1,
      pending: 0,
      held: 0,
      needsHuman: 1,
      unknown: 1,
      qcAcknowledged: 2,
      reportRecovered: 1,
    };
    json.enabled = false;
    json.generation = epoch;
    await route.fulfill({ json });
  };
  const restart = async (route) => {
    assert.deepEqual(route.request().postDataJSON(), {
      project: "alpha",
      workflowId,
      expectedGeneration: epoch,
    });
    resumes++;
    await route.fulfill({ json: {} });
  };
  await p.route("**/api/overview", overview);
  await p.route("**/api/inspect", inspect);
  await p.route("**/api/auto.start", restart);
  await p.setViewportSize({ width: 1400, height: 900 });
  await p.reload();
  await p.getByRole("button", { name: "Review recovery" }).click();
  const panel = p.locator("#auditBody");
  await panel.getByText(/Waiting for owner review/).waitFor();
  assert.match(await panel.innerText(), /sample-run/);
  assert.match(await panel.innerText(), /Inspect the fixture <img src=x>/);
  assert.equal(await panel.locator("img").count(), 0);
  assert.match(await panel.innerText(), /Report recovered/);
  assert.match(await panel.innerText(), /Activity resumed/);
  assert.match(await panel.innerText(), /Observation window/);
  assert.equal(await panel.locator(".pass").count(), 0);
  await panel.getByText("Workflow outcomes after intervention").click();
  assert.match(await panel.innerText(), /1 later passed verified QC/);
  assert.match(await panel.innerText(), /1 unknown/);
  await p.setViewportSize({ width: 390, height: 844 });
  const resume = panel.getByRole("button", { name: "Resume scheduling" });
  epoch++;
  p.once("dialog", (dialog) => dialog.accept());
  await resume.click();
  await panel.getByText(/changed/i).waitFor();
  assert.equal(resumes, 0);
  await p.click("#auditRefresh");
  p.once("dialog", (dialog) => dialog.accept());
  const res = p.waitForResponse((r) => r.url().endsWith("/api/auto.start"));
  await resume.click();
  await res;
  assert.equal(resumes, 1);
  await p.click("#auditClose");
  await p.setViewportSize({ width: 1400, height: 900 });
  await p.reload();
  await p
    .locator("#inboxList")
    .getByText(/Recovery interrupted/)
    .waitFor();
  await p.getByRole("button", { name: "Review recovery" }).waitFor();
  assert.equal(await p.innerText("#inboxStats"), "0 running · 1 needs you");
  assert.equal(resumes, 1);
  await p.unroute("**/api/overview", overview);
  await p.unroute("**/api/inspect", inspect);
  await p.unroute("**/api/auto.start", restart);
}

async function checkSupervision(p) {
  const pane = p.locator("#auditBody");
  const fill = (name, value) =>
    pane.getByLabel(name, { exact: true }).fill(value);
  const click = (name) =>
    pane.getByRole("button", { name, exact: true }).click();
  const apply = async () => {
    await pane.getByText("Review changes · home").waitFor();
    await click("Apply changes");
    await pane.getByText("Saved", { exact: true }).waitFor();
    await click("Open DAG");
  };
  await p.click("#findEvidence");
  await fill("Search terms", "missing-result");
  await click("Search");
  await pane.getByText("No matching sealed evidence").waitFor();
  await p.click("#auditClose");
  await p.click("#manageDag");
  await pane.getByText("Edit steps manually").click();
  await click("Add step");
  await fill("New ID", "verify");
  await fill("Title", "Check the output");
  await fill("After IDs", "step-1");
  await fill("Requirements", "Check both results.");
  await fill("Constraints", "Offline only.");
  await fill("Out of scope", "No network.");
  await fill("Criteria · 2–6 lines", "Result matches\nDetect mismatches");
  await fill("Reason for change", "Check output after building");
  await click("Preview edits");
  await apply();
  await p.locator("#cell1").waitFor();
  await p.click("#editDag");
  await pane.getByText("Start parallel alternatives").click();
  await pane.getByLabel("Unstarted step").selectOption("verify");
  await fill("Approaches · one per line", "Direct check\nTable-driven check");
  await fill("Comparison reason", "Compare verification strategies");
  await click("Preview alternatives");
  await pane.getByText("Table-driven check").waitFor();
  await apply();
  await p.locator("#cell2").waitFor();
  await p.click("#editDag");
  await pane.getByText("Alternatives · verify").waitFor();
  await p.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await p
      .locator("#audit")
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  await p.click("#auditClose");
  await p.setViewportSize({ width: 1400, height: 900 });
  // Present a settled fixture and check the exact request. The real server
  // still rejects selection without the required sealed receipts.
  await p.route(
    "**/api/dag.info",
    async (route) => {
      const json = await (await route.fetch()).json();
      const group = json.comparisons[0];
      Object.assign(group.candidates[1], {
        status: "passed",
        attempts: 1,
        blocked: null,
        verified: true,
        qc: {
          verdict: "pass",
          runId: "qc-verify-alt-2-1",
          headSha: "b".repeat(40),
        },
        checks: [
          {
            file: "test.mjs",
            line: 7,
            verdict: "pass",
            evidence: "Rejects a mismatch <img src=x>",
          },
        ],
        usage: { requests: 4, estimatedUsd: 0.125 },
      });
      await route.fulfill({ json });
    },
    { times: 1 },
  );
  await p.click("#editDag");
  await pane.getByText(/Rejects a mismatch/).waitFor();
  assert.equal(await pane.locator("img").count(), 0);
  assert.equal(
    await pane
      .getByRole("button", { name: "Select verify", exact: true })
      .count(),
    0,
  );
  await pane.getByText(/4 model requests .*0.1250/).waitFor();
  await fill("Selection reason", "Verified mismatch handling");
  const response = p.waitForResponse("**/api/dag.preview");
  await click("Select verify-alt-2");
  const refused = await response;
  assert.equal(refused.status(), 400);
  assert.deepEqual(refused.request().postDataJSON().change, {
    kind: "adopt",
    winner: "verify-alt-2",
    target: "verify",
    reason: "Verified mismatch handling",
  });
  await p
    .locator("#detail")
    .filter({ hasText: /Wait for all reviews/ })
    .waitFor();
  await p.keyboard.press("Escape");
  // Selection was refused. Explicitly discard the unsent reason.
  p.once("dialog", d => d.accept());
  await p.click("#auditClose");
  await p.click("#home");
  console.log(
    "PASS local evidence search, Home edit, DAG comparison, phone review and stale selection",
  );
}

async function checkHomeRouting(p) {
  let complete = 0,
    decisions = 0;
  const overview = async (route) => {
    const json = await (await route.fetch()).json();
    const project = json.projects[0];
    const base = project.tasks[0];
    project.tasks = [0, 1].map((index) => {
      const t = structuredClone(base);
      t.workflow.definition.id = "wk-route-" + index;
      const common = {
        id: "request" + index,
        planner: "fixture",
        advice: "Local summary",
      };
      const post =
        index < complete
          ? {
              ...common,
              id: "done" + index,
              kind: "complete",
              question: "Verified " + index,
              results: [],
              options: [],
            }
          : {
              ...common,
              kind: "recovery",
              brief: {
                message: "![Demo](artifacts/demo.webm)\n\n```openui\nroot = Home([DAGProgress(), CostSummary()])\n```",
                recommend: "none",
              },
              question: "Continue " + index + "?",
              report: { role: "supervisor", summary: "Inspect the fixture." },
              options: [{ id: "resume", label: "Resume scheduling" }],
            };
      t.home = {
        batch: "fixture",
        total: 2,
        goal: "Goal " + index,
        request: "Check both",
        history: [],
        posts: [post],
      };
      return t;
    });
    await route.fulfill({ json });
  };
  const trap = async (route) => {
    decisions++;
    await route.fulfill({ status: 409, json: { error: "Unexpected request" } });
  };
  await p.route("**/api/overview", overview);
  await p.route("**/api/plan", route => route.fulfill({
    json: { message: "Conversation only", tasks: [] },
  }));
  await p.route("**/api/home.decide", trap);
  await p.reload();
  await p.locator("#hubChat").getByText("Continue 1?").waitFor();
  const report = p.locator('[data-workflow="alpha/wk-route-1"]');
  const progress = report.locator('[data-openui="DAGProgress"]');
  await progress.waitFor();
  assert.match(await progress.innerText(), /wk-route-1/);
  assert.doesNotMatch(await progress.innerText(), /wk-route-0/);
  let usageScope;
  await p.route("**/api/home.usage", async (route) => {
    usageScope = route.request().postDataJSON();
    await route.fulfill({ json: { rows: [] } });
  }, { times: 1 });
  await report.locator("button[data-usage]").click();
  await report.getByText(/No recorded calls|該当する記録はありません/).waitFor();
  assert.deepEqual(usageScope, { project: "alpha", workflowId: "wk-route-1" });
  const demo = report.getByRole("button", { name: /alpha @ HEAD .*artifacts\/demo\.webm/ });
  await demo.waitFor();
  const original = await demo.elementHandle();
  await p.evaluate(() => window.renderHomeUpdates());
  assert.ok(await original.evaluate(el => el.isConnected), "Refreshing Home must preserve open previews");
  const discussion = p.waitForRequest("**/api/plan");
  await p.fill("#hubInput", "再開");
  await p.press("#hubInput", "Enter");
  assert.equal((await discussion).postDataJSON().text, "再開");
  await p.locator("#hubChat").getByText("Conversation only", { exact: true }).waitFor();
  assert.ok(await p.isHidden("#title"));
  await p
    .locator('[data-workflow="alpha/wk-route-1"]')
    .getByRole("button", { name: "Resume scheduling" })
    .click();
  await p.locator("#actions button").waitFor();
  assert.match(await p.textContent("#detail"), /Goal 1/);
  await p.keyboard.press("Escape");
  assert.equal(decisions, 0);
  const summary = p.locator("#hubChat").getByText(/All 2 assignments passed/);
  complete = 1;
  await p.reload();
  await p.locator("#hubChat").getByText("Verified 0").waitFor();
  assert.equal(await summary.count(), 0);
  complete = 2;
  await p.reload();
  await summary.waitFor();
  assert.equal(await summary.count(), 1);
  // The last decision can trigger another overview read. Drain this
  // scenario's handlers before reload cancels their requests.
  await p.unrouteAll({ behavior: "wait" });
  await p.reload();
  console.log("PASS Home question routing and combined completion");
}

async function checkClarifications(p) {
  const overview = async (route) => {
    const json = await (await route.fetch()).json();
    const project = json.projects[0],
      base = project.tasks[0];
    project.tasks = [0, 1].map((index) => {
      const t = structuredClone(base);
      t.workflow.definition.id = "wk-route-" + index;
      t.home = {
        goal: "Convert units",
        history: [],
        posts: [
          {
            id: "clarify" + index,
            kind: "clarification",
            taskId: "step-1",
            title: "Convert units",
            previousAnswer: "hours",
            blockedCount: index,
            criteria: ["Use the same unit"],
            question: "Which unit?",
            options: [{ id: "clarify", label: "Answer this step" }],
          },
        ],
      };
      return t;
    });
    await route.fulfill({ json });
  };
  const messages = [];
  const trap = async (route) => {
    messages.push(route.request().postDataJSON());
    await route.fulfill({ json: { recorded: true } });
  };
  await p.route("**/api/overview", overview);
  await p.route("**/api/plan", trap);
  await p.route("**/api/home.decide", trap);
  await p.reload();
  const row = p.locator('[data-workflow="alpha/wk-route-1"]');
  await row.getByText("Review previous answer").click();
  assert.equal(await row.getByLabel(/^Clarify /).inputValue(), "hours");
  await row.getByLabel(/^Clarify /).fill("minutes");
  await row.getByText("Review shared answer (2 steps)").click();
  await p.locator("#actions button").waitFor();
  assert.match(await p.textContent("#detail"), /wk-route-1/);
  assert.match(await p.textContent("#detail"), /wk-route-0/);
  assert.equal(messages.length, 0);
  await p.click("#actions button");
  for (let i = 0; i < 50 && messages.length < 2; i++)
    await p.waitForTimeout(100);
  assert.deepEqual(
    messages.map((m) => [m.workflowId, m.choice, m.answer]),
    [
      ["wk-route-1", "clarify", "minutes"],
      ["wk-route-0", "clarify", "minutes"],
    ],
  );
  console.log("PASS Home confirmation and scoped answers", messages.length);
  // The last decision can trigger another overview read. Drain this
  // scenario's handlers before reload cancels their requests.
  await p.unrouteAll({ behavior: "wait" });
  await p.reload();
}
