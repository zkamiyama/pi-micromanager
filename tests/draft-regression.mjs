import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";

const ready = (p) => p.locator("#hubInput:not([readonly])").waitFor();
const saved = (p) => p.locator("#drafts[data-state=saved]").waitFor();
const click = (p, name) => p.getByRole("button", { name, exact: true }).click();
async function enable(p) {
  await p.uncheck("#autoFollow");
  await p.locator("#autoStart:enabled").waitFor();
  await p.click("#drafts");
  await p.selectOption("#draftDays", "7");
  await p.locator("#draftDays:enabled").waitFor();
  await p.click("#draftClose");
}
async function manual(p) {
  const launch = p.waitForResponse("**/api/launch");
  await click(p, "Start");
  const reply = await (await launch).json();
  assert.ok(reply.results?.[0].started, JSON.stringify(reply));
  await p
    .getByText(/alpha · wk-.* · Started/)
    .first()
    .waitFor();
}
const options = { semanticMemory: false };
await run(
  async ({ p, newPage, calls, errors }) => {
    await enable(p);
    const text = "work: check the docs";
    await p.fill("#hubInput", text);
    await saved(p);
    const other = await newPage();
    assert.equal(await other.inputValue("#hubInput"), text);
    // Disallow any cleanup via client deletion. Admission must retire the draft.
    await p.route("**/api/drafts.put", (r) =>
      r.request().postDataJSON().value === null
        ? r.abort("connectionreset")
        : r.continue(),
    );
    const started = p.waitForResponse("**/api/plan");
    await p.press("#hubInput", "Enter");
    assert.ok((await (await started).json()).launch.results[0].started);
    await ready(p);
    await p.reload();
    await ready(p);
    assert.equal(await p.inputValue("#hubInput"), "");
    const stale = other.waitForResponse("**/api/plan");
    await other.press("#hubInput", "Enter");
    assert.equal((await stale).status(), 400);
    await ready(other);
    assert.equal(calls.length, 1);
    assert.equal(await p.locator("#task option").count(), 1);
    assert.deepEqual(errors, []);
  },
  undefined,
  "en",
  options,
);

await run(
  async ({ p, calls, errors }) => {
    await enable(p);
    await p.fill("#hubInput", "work manually");
    await p.click("#manual");
    await p.locator('[aria-label="Target project"]').waitFor();
    await saved(p);
    await p.reload();
    await ready(p);
    await p.click("#drafts");
    await click(p, "Review plan");
    await manual(p);
    assert.equal(await p.inputValue("#hubInput"), "");
    await p.reload();
    await ready(p);
    assert.equal(await p.inputValue("#hubInput"), "");
    await p.fill("#hubInput", "work on another file");
    await p.click("#manual");
    await p.locator('[aria-label="Target project"]').waitFor();
    const newer = "Next request, still unsent";
    await p.fill("#hubInput", newer);
    await saved(p);
    await manual(p);
    await p.reload();
    await ready(p);
    assert.equal(await p.inputValue("#hubInput"), newer);
    assert.equal(await p.locator("#task option").count(), 2);
    assert.equal(calls.length, 0);
    assert.deepEqual(errors, []);
  },
  undefined,
  "en",
  options,
);

await run(
  async ({ p, newPage, errors }) => {
    await enable(p);
    await p.fill("#hubInput", "Initial request");
    await saved(p);
    const q = await newPage();
    const remote = "Tab A: add smoke tests",
      local = "Tab B: document deployment";
    await p.fill("#hubInput", remote);
    await saved(p);
    await q.fill("#hubInput", local);
    await q.locator("#drafts[data-state=error]").waitFor();
    await q.click("#drafts");
    const values = await q
      .locator("#draftList textarea")
      .evaluateAll((list) => list.map((el) => el.value));
    assert.deepEqual(values, [local, remote]);
    assert.equal(
      await q.getByRole("button", { name: "Copy this tab" }).count(),
      1,
    );
    q.once("dialog", (d) => d.accept());
    await click(q, "Save this version");
    await saved(q);
    await q.reload();
    await ready(q);
    assert.equal(await q.inputValue("#hubInput"), local);
    assert.equal(await p.inputValue("#hubInput"), remote);
    await p.fill("#hubInput", "Tab A: newer unsaved copy");
    await p.locator("#drafts[data-state=error]").waitFor();
    await p.click("#drafts");
    p.once("dialog", (d) => d.accept());
    await click(p, "Use saved copy");
    await saved(p);
    await p.click("#draftClose");
    assert.equal(await p.inputValue("#hubInput"), local);
    assert.deepEqual(errors, []);
  },
  undefined,
  "en",
  options,
);

await run(
  async ({ p, errors }) => {
    await enable(p);
    await p.uncheck("#autoStart");
    await p.locator("#autoFollow:enabled").waitFor();
    await p.fill("#hubInput", "work: README");
    const planning = p.waitForRequest("**/api/plan");
    await p.press("#hubInput", "Enter");
    const { draftVersion } = (await planning).postDataJSON();
    assert.ok(draftVersion);
    const constraints = p.locator('textarea[aria-label="Constraints"]');
    await constraints.fill("Keep all examples");
    await saved(p);
    await p.selectOption("#project", "bravo");
    assert.equal(await constraints.isVisible(), false);
    await p.click("#drafts");
    await click(p, "Review plan");
    await constraints.waitFor();
    assert.equal(await p.inputValue("#project"), "alpha");
    assert.equal(await constraints.inputValue(), "Keep all examples");
    assert.equal(
      await p.evaluate(() => document.activeElement.getAttribute("aria-label")),
      "Target project",
    );
    await p.reload();
    await ready(p);
    await p.click("#drafts");
    await click(p, "Review plan");
    const launch = p.waitForRequest("**/api/launch");
    await manual(p);
    const payload = (await launch).postDataJSON();
    assert.equal(payload.sourceProject, "alpha");
    assert.equal(payload.sourceVersion, draftVersion);
    assert.deepEqual(errors, []);
  },
  undefined,
  "en",
  options,
);
await run(
  async ({ p, errors }) => {
    // The manual preview may predate the choice to persist pending drafts.
    await p.fill("#hubInput", "work: enable saving mid-review");
    await p.click("#manual");
    await p.locator('[aria-label="Target project"]').waitFor();
    p.once("dialog", (d) => d.accept());
    await enable(p);
    await saved(p);
    await manual(p);
    await p.reload();
    await ready(p);
    assert.equal(await p.inputValue("#hubInput"), "");
    assert.deepEqual(errors, []);
  },
  undefined,
  "en",
  options,
);
await run(
  async ({ p, errors }) => {
    // A manual launch retires the source before the response reaches the tab.
    // A later edit in that window must survive another reload.
    await enable(p);
    await p.fill("#hubInput", "work: race with newer edit");
    await p.click("#manual");
    await p.locator('[aria-label="Target project"]').waitFor();
    const submitted = Promise.withResolvers(),
      release = Promise.withResolvers();
    await p.route("**/api/launch", async (r) => {
      const response = await r.fetch();
      submitted.resolve();
      await release.promise;
      await r.fulfill({ response });
    });
    const done = manual(p);
    await submitted.promise;
    const savedAfter = p.waitForResponse("**/api/drafts.put");
    await p.fill("#hubInput", "Keep this pending request");
    await savedAfter;
    release.resolve();
    await done;
    await saved(p);
    await p.reload();
    await ready(p);
    assert.equal(await p.inputValue("#hubInput"), "Keep this pending request");
    assert.deepEqual(errors, []);
  },
  undefined,
  "en",
  options,
);
console.log(
  "PASS submitted revisions, manual edits, draft conflict comparison and project navigation",
);
