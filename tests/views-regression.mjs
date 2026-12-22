import { run } from "./helpers/review-browser.mjs";
import { definition } from "../studio/workspace.mjs";
import { newWorkflow, applyAction } from "../dist/core/workflow.js";
import { questions } from "../dist/automation/report-projection.js";
import assert from "node:assert/strict";
import { durableActivity } from "../dist/runtime/durable-runner.js";
const id = "wk-clarify",
  taskId = "step-1",
  runId = "impl-step-1-1";
const step = {
  title: "Calendar",
  requirements: "Fix calendar",
  constraints: "Offline",
  nonGoals: "No publishing",
  criteria: ["Correct format", "Timezone handled"],
  after: [],
};
const g = applyAction(
  newWorkflow(definition("date formatting", [step], id), "now"),
  { type: "start", taskId },
  "now",
);
const q = {
  id: "input-1",
  taskId,
  runId,
  category: "ambiguous",
  question: "Which time zone?",
  criterion: 2,
  impact: "Date boundary",
  alternative: "UTC",
  evidence: "Read README",
};
const auto = {
  generation: 2,
  enabled: true,
  status: "Running step-1 (waiting for input)",
  config: { maxAttempts: 3 },
};
const posts = questions({ workflow: g, auto, approvals: [], inputs: [q] }).map(
  (x) => ({
    ...x,
    id: "post1",
    revision: g.revision,
    generation: auto.generation,
  }),
);
const task = {
  workflow: g,
  approvals: [],
  ...auto,
  home: { posts, history: [], goal: "date formatting", total: 1 },
  history: [],
  runs: [
    {
      phase: "running",
      taskId,
      runId,
      seat: "implementer",
      sessionId: "sample",
    },
  ],
};
const toolEvent = (isError, id) => ({
  id,
  taskId,
  runId,
  seat: "implementer",
  ...durableActivity(
    {
      type: "tool_execution_end",
      toolName: "read",
      entry: { model: [{ role: "toolResult", isError }] },
    },
    "",
    id,
  ).event,
});
await run(
  async ({ p, errors }) => {
    p.setDefaultTimeout(15000);
    let listed = true;
    await p.route("**/api/overview", async (r) => {
      const json = await (await r.fetch()).json();
      json.projects.find((x) => x.id === "alpha").tasks = listed
        ? [structuredClone(task)]
        : [];
      await r.fulfill({ json });
    });
    const update = () => p.evaluate(() => window.refresh());
    await update();
    await p.click("#homeOverview");
    const inbox = await p.innerText("#inboxStats"),
      summary = await p.innerText(
        '#homeDisplay [data-openui="ProjectOverview"]',
      );
    assert.match(inbox, /0 running.*1 awaiting answer/);
    assert.match(summary, /Running\s*0/);
    assert.match(summary, /Awaiting answer\s*1/);
    const answer = p.locator('textarea[aria-label^="Clarify "]');
    const answerText = "a".repeat(700) + "!";
    await answer.focus();
    await p.keyboard.insertText(answerText);
    assert.equal(await answer.inputValue(), answerText);
    assert.equal(await answer.getAttribute("aria-invalid"), "true");
    await p
      .getByRole("button", { name: "Answer this step", exact: true })
      .click();
    assert.equal(await p.locator("#actions button:visible").count(), 0);
    await p.getByRole("button", { name: "Reply to Home", exact: true }).click();
    const reply = p.locator('textarea[aria-label^="Reply to Home"]');
    await p.keyboard.insertText("b".repeat(1000) + "!");
    assert.equal((await reply.inputValue()).length, 1001);
    assert.equal(await reply.getAttribute("aria-invalid"), "true");
    await reply.press("Enter");
    assert.equal(await p.locator("#hubChat .reply").locator("p").count(), 0);
    await p.click("#backDAG");
    assert.match(
      await p.innerText("#scheduleStatus"),
      /0 running.*1 awaiting answer/,
    );
    assert.equal(await p.innerText("#cell0 .status"), "Awaiting answer");
    // A saved answer does not resume a parked worker until the host admits it.
    task.home.posts = [];
    task.enabled = false;
    task.runs[0].inputState = "queued";
    task.status = "Paused by operator";
    await update();
    assert.equal(await p.innerText("#cell0 .status"), "Answer queued");
    assert.match(await p.innerText("#scheduleStatus"), /0 running.*1 answer queued/);
    assert.match(await p.innerText("#inboxStats"), /0 running.*1 answer queued/);
    assert.doesNotMatch(await p.innerText("#inboxStats"), /awaiting answer/);
    await p.click("#home");
    const overview = p.locator('#homeDisplay [data-openui="ProjectOverview"]');
    if (!await overview.count()) await p.click("#homeOverview");
    await p.getByRole("button", {name: "Refresh status"}).click();
    await overview.getByText("Answer queued", { exact: true }).first().waitFor();
    assert.match(await overview.innerText(), /Answer queued\s*1/);
    await p.click("#backDAG");
    await p.click("#cell0 .fullButton");
    const draft = "Please keep the selected timezone.";
    await p.fill("#focusInput", draft);
    assert.ok(await p.isDisabled("#focusSend"));
    assert.ok(await p.isDisabled("#focusTiming"));
    assert.ok(await p.isDisabled("#cell0 form button"));
    await p.press("#focusInput", "Enter");
    assert.equal(await p.locator("#detail:visible").count(), 0);
    // The answer can wait for capacity even with scheduling enabled.
    task.enabled = true;
    await update();
    assert.ok(await p.isDisabled("#focusSend"));
    delete task.runs[0].inputState;
    await update();
    assert.equal(await p.inputValue("#focusInput"), draft);
    assert.ok(await p.isEnabled("#focusSend"));
    assert.ok(await p.isEnabled("#focusTiming"));
    task.runs[0].abortRequested = 1;
    await update();
    assert.equal(await p.innerText("#focusBar .status"), "Stopping");
    assert.match(await p.innerText("#inboxStats"), /0 running.*1 stopping/);
    assert.ok(await p.isDisabled("#focusSend"));
    await p.keyboard.press("Escape");
    assert.equal(await p.inputValue("#cell0 textarea"), draft);
    // Switch the fixture back to a live run to exercise event filtering.
    delete task.runs[0].abortRequested;
    task.status = "Running step-1 (implementer)";
    task.history = [toolEvent(true, 1), toolEvent(false, 2)];
    await update();
    assert.match(await p.innerText("#scheduleStatus"), /1 running$/);
    assert.equal(await p.innerText("#cell0 .status"), "Running");
    await p.click("#panel");
    const rows = p.locator("#events .row");
    assert.equal(await rows.count(), 2);
    assert.match(await rows.first().innerText(), /Failed.*read failed/);
    assert.match(await rows.last().innerText(), /read finished/);
    await p.selectOption("#filter", { index: 1 });
    const important = await rows.allInnerTexts();
    assert.equal(important.length, 1);
    assert.match(important[0], /Failed/);
    task.workflow = applyAction(
      g,
      {
        type: "implementation_finished",
        taskId,
        headSha: "a".repeat(40),
        criteriaRevision: 0,
        testsPassed: true,
      },
      "now",
    );
    task.runs[0].phase = "sealed";
    task.status = "Awaiting QC";
    await update();
    assert.deepEqual(await rows.allInnerTexts(), important);
    await p.click("#home");
    assert.match(await p.innerText("#inboxStats"), /0 running/);
    await p.click("#homeOverview");
    await p.click("#homeOverview");
    assert.match(
      await p.innerText('#homeDisplay [data-openui="ProjectOverview"]'),
      /Awaiting answer\s*0/,
    );
    listed = false;
    await update();
    assert.ok(
      await p.isDisabled("#manageDag"),
      "A dropped workflow must leave the editor list too",
    );
    assert.deepEqual(errors, []);
  },
  undefined,
  "en",
  { semanticMemory: false },
);

await run(
  async ({ p, errors }) => {
    p.setDefaultTimeout(12000);
    await p.uncheck("#autoStart");
    await p.locator("#autoFollow:enabled").waitFor();
    await p.uncheck("#autoFollow");
    await p.click("#memory");
    const memory = p.locator("#memoryText");
    await memory.waitFor();
    const rule = "Note. ".repeat(60) + "!";
    await memory.focus();
    await p.keyboard.insertText(rule);
    assert.equal(await memory.inputValue(), rule);
    assert.ok(await p.isDisabled("#memorySave"));
    assert.match(await p.innerText("#memoryCount"), /Shorten by 1 /);
    const exact = rule.slice(1);
    await memory.fill(exact);
    await p.check("#memoryPinned");
    await p.click("#memorySave");
    await p.locator("#memoryList article", { hasText: exact }).waitFor();
    await p.click("#memoryClose");
    await p.fill("#hubInput", "work alpha");
    await p.press("#hubInput", "Enter");
    const input = p.locator("textarea[aria-label=Constraints]");
    const start = p.getByRole("button", { name: "Start", exact: true });
    await input.fill("");
    const constraints = "Limit. ".repeat(48) + "x" + "Do not publish";
    assert.equal(constraints.length, 351);
    await p.keyboard.insertText(constraints);
    assert.equal(await input.inputValue(), constraints);
    assert.ok(await start.isDisabled());
    assert.match(await input.locator("..").innerText(), /Shorten by 1 /);
    await input.fill(constraints.slice(1));
    const criteria = p.getByLabel("Criteria · one per line", { exact: true });
    const original = await criteria.inputValue();
    await criteria.fill("x".repeat(351) + "\nOther check");
    assert.ok(await start.isDisabled());
    assert.match(await criteria.locator("..").innerText(), /Line 1/);
    await criteria.fill(original);
    const launched = p.waitForResponse("**/api/launch");
    await start.click();
    const response = await launched;
    assert.equal(
      response.request().postDataJSON().tasks[0].steps[0].constraints,
      constraints.slice(1),
    );
    assert.equal((await response.json()).results[0].started, true);
    await p.locator("#inboxList .packet.attention").first().waitFor();
    await p.selectOption("#project", "bravo");
    assert.equal(await p.innerText("#hubContext"), "bravo");
    assert.equal(await p.innerText("#manageDag"), "No DAG");
    assert.ok(await p.isDisabled("#manageDag"));
    await p.selectOption("#project", "alpha");
    const info = p.waitForRequest("**/api/dag.info");
    await p.click("#manageDag");
    assert.equal((await info).postDataJSON().project, "alpha");
    await p.locator('[aria-label="Workflow"]').waitFor();
    await p.keyboard.press("Escape");
    await p.selectOption("#lang", "ja");
    const button = p.getByRole("button", {
      name: "今回の編集とコミットを許可",
      exact: true,
    });
    for (const [width, height] of [
      [390, 844],
      [360, 400],
      [640, 320],
      [320, 320],
    ]) {
      await p.setViewportSize({ width, height });
      await button.scrollIntoViewIfNeeded();
      const chat = await p.locator("#hubChat").boundingBox();
      assert.ok(chat.height >= 100, JSON.stringify(chat));
      await button.click();
      await p.locator("#actions button").waitFor();
      await p.keyboard.press("Escape");
    }
    assert.deepEqual(errors, []);
  },
  undefined,
  "en",
  { semanticMemory: false },
);
