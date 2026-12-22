import assert from "node:assert/strict";
import { run } from "../../tests/helpers/review-browser.mjs";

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

await run(
  async ({ p, errors, newPage }) => {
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
    await other.evaluate(async (workflowId) => {
      const scope = { project: "alpha", workflowId };
      await window.api("auto.start", scope);
      return window.api("auto.pause", scope);
    }, initial.workflow.definition.id);
    const [before] = await sample(p);
    assert.equal(before.enabled, false);
    assert(before.generation > paused.generation);
    assert.equal(
      start.postDataJSON().workflowId,
      initial.workflow.definition.id,
    );
    release();
    const http = (await stale).status();
    const [final] = await sample(p);
    const project = (t) => ({
      enabled: t.enabled,
      generation: t.generation,
      runs: t.runs.length,
    });
    console.log(
      "FACT " +
        JSON.stringify({
          seen: project(paused),
          before: project(before),
          after: project(final),
          http,
        }),
    );
    assert.deepEqual(errors, []);
  },
  undefined,
  "en",
  { semanticMemory: false },
);
