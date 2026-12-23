import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";

const button = (el, name) => el.getByRole("button", { name, exact: true });
const sample = (p) =>
  p.evaluate(async () => (await window.api("overview")).projects[0].tasks);
async function submit(p, title) {
  await p.fill("#hubInput", title);
  await p.press("#hubInput", "Enter");
  await button(p.locator("#hubChat"), "Decline").waitFor();
}
async function toggle(p, warning, accept = true) {
  const dialog = p.waitForEvent("dialog");
  const clicked = p.click("#motion");
  const confirmation = await dialog;
  const text = confirmation.message();
  await (accept ? confirmation.accept() : confirmation.dismiss());
  await clicked;
  assert.match(text, warning);
}

await run(async ({ p, errors, newPage }) => {
  await p.selectOption("#lang", "en");
  await p.uncheck("#autoFollow");
  await submit(p, "work schedule");
  await button(p.locator("#inboxList"), "Open DAG").click();
  const [initial] = await sample(p);
  assert.equal(initial.enabled, true);
  await p.selectOption("#lang", "ja");
  await toggle(p, /実行中の作業は続きます/, false);
  await p.selectOption("#lang", "en");
  assert.equal((await sample(p))[0].generation, initial.generation);
  const request = p.waitForRequest("**/api/auto.pause");
  await toggle(p, /Running agents will continue/);
  assert.equal(
    (await request).postDataJSON().expectedGeneration,
    initial.generation,
  );
  await p
    .locator("#scheduleStatus")
    .filter({ hasText: "Scheduling paused · 0 running" })
    .waitFor();

  // Hold a confirmed Resume in transit. A second tab resumes and pauses
  // again, leaving the same button state but a newer generation.
  const [paused] = await sample(p);
  const other = await newPage();
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  await p.route(
    "**/api/auto.start",
    async (route) => {
      await hold;
      await route.continue();
    },
    { times: 1 },
  );
  const pending = p.waitForRequest("**/api/auto.start");
  const stale = p.waitForResponse("**/api/auto.start");
  await toggle(p, /Eligible steps can start.*Held steps stay on hold/);
  const start = await pending;
  const latest = await other.evaluate(async (workflowId) => {
    const scope = { project: "alpha", workflowId };
    await window.api("auto.start", scope);
    return window.api("auto.pause", scope);
  }, initial.workflow.definition.id);
  release();
  assert.equal(start.postDataJSON().expectedGeneration, paused.generation);
  assert.ok(latest.generation > paused.generation);
  assert.match((await (await stale).json()).error, /generation changed/);
  const [final] = await sample(p);
  assert.equal(final.enabled, false);
  assert.equal(final.generation, latest.generation);
  assert.equal(final.runs.length, 0);

  // An admitted session can outlive scheduling. Exercise its visible count
  // without granting this fixture a real model call.
  await p.keyboard.press("Escape");
  await p.route("**/api/overview", async (route) => {
    const json = await (await route.fetch()).json();
    json.projects[0].tasks[0].runs.push({
      runId: "running",
      taskId: "step-1",
      phase: "running",
      seat: "implementer",
    });
    await route.fulfill({ json });
  });
  await p.evaluate(() => window.refresh());
  await p
    .locator("#scheduleStatus")
    .filter({ hasText: "Scheduling paused · 1 running" })
    .waitFor();
  // An overview poll can still be in route.fetch when the fixture closes Chromium.
  await p.unrouteAll({ behavior: "wait" });
  assert.deepEqual(errors, []);
});

await run(
  async ({ p, errors }) => {
    await p.uncheck("#autoFollow");
    await submit(p, "work independent");
    const question = p.locator('#hubChat [data-kind="permission"]');
    await button(question, "Decline").click();
    assert.match(
      await p.innerText("#detail"),
      /entire DAG, including independent steps/,
    );
    await button(p.locator("#actions"), "Decline").click();
    const review = button(p.locator("#hubChat"), "Review plan");
    await review.waitFor();
    await p.reload();
    await review.click();
    const [blocked] = await sample(p);
    assert.equal(blocked.enabled, false);
    assert.equal(blocked.declinedStep, "step-1");
    assert.equal(blocked.runs.length, 0);
    assert.equal(blocked.approvals[0].state, "rejected");
    assert.deepEqual(blocked.home.posts[0].options, []);
    const pane = p.locator("#auditBody");
    await button(pane, "Preview removal of step-1").click();
    const apply = button(pane, "Apply changes");
    await apply.waitFor();
    assert.match(await pane.innerText(), /Remove · step-1/);
    assert.match(await pane.innerText(), /Keep · step-2/);
    assert.equal(
      (await sample(p))[0].workflow.revision,
      blocked.workflow.revision,
    );
    await apply.click();
    await button(pane, "Open DAG").click();
    const [revised] = await sample(p);
    assert.equal(revised.enabled, false);
    assert.equal(revised.runs.length, 0);
    assert.deepEqual(Object.keys(revised.workflow.tasks), ["step-2"]);
    assert.equal(revised.declinedStep, undefined);
    await toggle(p, /Eligible steps can start/);
    await p.waitForFunction(async () =>
      (await window.api("overview")).projects[0].tasks[0].approvals.some(
        (a) => a.taskId === "step-2" && a.state === "pending",
      ),
    );
    const [resumed] = await sample(p);
    assert.equal(resumed.enabled, true);
    assert.equal(resumed.runs.length, 0);
    assert.equal(resumed.workflow.tasks["step-2"].attempts, 0);
    assert.equal(
      resumed.approvals.find((a) => a.id === blocked.approvals[0].id).state,
      "rejected",
    );
    assert.deepEqual(errors, []);
  },
  (input, step) => ({
    message: "Ready",
    tasks: [
      {
        project: input.current,
        goal: input.request,
        steps: ["API", "UI"].map((title) => ({ ...step, title })),
      },
    ],
  }),
);

await run(async ({ p, errors }) => {
  await p.uncheck("#autoFollow");
  const submitDecision = async (surface, label) => {
    await button(p.locator(surface), label).click();
    assert.match(
      await p.innerText("#detail"),
      /entire DAG, including independent steps/,
    );
    const decision = p.waitForRequest("**/api/home.decide");
    await button(p.locator("#actions"), label).click();
    const req = (await decision).postDataJSON();
    assert.equal(req.choice, "rejected");
    return req;
  };
  const ids = new Set();
  for (const path of ["inbox", "home"]) {
    await submit(p, "work " + path);
    const [surface, label] =
      path === "inbox" ? ["#inboxList", "Reject"] : ["#hubChat", "Decline"];
    const req = await submitDecision(surface, label);
    ids.add(req.id);
    await p.waitForFunction(async (count) => {
      const tasks = (await window.api("overview")).projects[0].tasks;
      return (
        tasks.length === count &&
        tasks.every(
          (x) =>
            !x.enabled &&
            x.approvals[0].state === "rejected" &&
            x.home.history.length === 1,
        )
      );
    }, ids.size);
  }
  assert.equal(ids.size, 2);
  await p.reload();
  await p.locator("#hubChat .homeReceipt").nth(1).waitFor();
  const result = await sample(p);
  assert.equal(result.length, 2);
  for (const task of result) {
    assert.equal(task.approvals[0].state, "rejected");
    assert.equal(task.home.history.length, 1);
    const [receipt] = task.home.history;
    assert.ok(ids.has(receipt.id));
    assert.match(receipt.subject, /step-1.*Decline/);
    assert.equal(task.runs.length, 0);
  }
  assert.equal(await p.locator("#hubChat .homeReceipt").count(), 2);
  assert.deepEqual(errors, []);
});
