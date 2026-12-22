import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";

const button = (box, name) => box.getByRole("button", { name, exact: true });
const ready = p => p.locator("#hubInput:not([readonly])").waitFor();
const saved = p => p.locator("#drafts[data-state=saved]").waitFor();
async function enable(p) {
  p.setDefaultTimeout(12000);
  await p.uncheck("#autoFollow");
  await p.click("#drafts");
  await p.selectOption("#draftDays", "7");
  await p.locator("#draftDays:enabled").waitFor();
  await p.click("#draftClose");
}
const actions = ["close", "reopen", "remove", "review"];
export async function observeVisits(cases = actions) {
  const rows = [];
  await run(async ({ p, errors, calls }) => {
    await enable(p);
    const drafts = p.locator("#draftDialog");
    for (const step of cases) {
      await p.selectOption("#project", "alpha");
      await p.fill("#hubInput", "Check files " + step);
      await p.click("#manual");
      const name = p.locator('[aria-label="Target project"]:visible');
      await name.first().waitFor();
      await saved(p);
      await p.selectOption("#project", "bravo");
      await p.fill("#hubInput", "Keep editing bravo");
      await saved(p);
      await p.click("#drafts");
      const row = drafts.locator(".packet").filter({ has: button(p, "Review plan") })
        .filter({ hasText: "Check files " + step });
      const go = await button(row, "Review plan").elementHandle();
      const release = Promise.withResolvers(), sent = Promise.withResolvers();
      await p.route("**/api/overview", async route => {
        sent.resolve();
        await release.promise;
        await route.continue();
      }, { times: 1 });
      await go.click();
      await sent.promise;
      try {
        if (step === "remove") {
          p.once("dialog", d => d.accept());
          await button(row, "Delete").click();
          await row.waitFor({ state: "detached" });
        } else if (step !== "review") {
          await p.click("#draftClose");
          if (step === "reopen") await p.click("#drafts");
          else await p.focus("#hubInput");
        }
      } finally {
        release.resolve();
      }
      await p.waitForFunction(b => !b.disabled, go);
      rows.push([step, await p.inputValue("#project"), await drafts.isVisible(),
        await name.count() > 0]);
      if (step === "close") assert.ok(await p.locator("#hubInput").evaluate(el => el.matches(":focus")));
      if (step === "review") assert.ok(await name.last().evaluate(el => el.matches(":focus")));
      if (await drafts.isVisible()) await p.click("#draftClose");
    }
    assert.equal(calls.length, 0);
    assert.deepEqual(errors, []);
  });
  return rows;
}

export async function checkPlanText() {
  await run(async ({ p, errors }) => {
    await enable(p);
    await p.fill("#hubInput", "Review a plan");
    await p.click("#manual");
    const contents = {
      "Target project": " alpha ",
      Goal: "  Review a plan\n",
      Step: " Check the example ",
      Requirements: "\n  keep this indentation\n    and nested lines\n",
      Constraints: " Local only\n",
      "Out of scope": "  Never publish  ",
      "Criteria · one per line": "\n  All tests pass\n\n  All examples run\n",
    };
    for (const [label, value] of Object.entries(contents)) await p.getByLabel(label, { exact: true }).fill(value);
    await saved(p);
    await p.reload();
    await ready(p);
    await p.click("#drafts");
    await button(p, "Review plan").click();
    const restored = {};
    for (const label of Object.keys(contents)) restored[label] = await p.getByLabel(label, { exact: true }).inputValue();
    assert.deepEqual(restored, contents);
    const launch = p.waitForResponse("**/api/launch");
    await button(p, "Start").click();
    const res = await launch;
    assert.ok((await res.json()).results?.[0].started);
    const [task] = res.request().postDataJSON().tasks;
    assert.equal(task.project, "alpha");
    assert.equal(task.goal, contents.Goal.trim());
    assert.equal(task.steps[0].criteria.length, 2);
    assert.deepEqual(errors, []);
  });
}
export async function checkConflict() {
  await run(async ({ p, newPage, errors }) => {
    await enable(p);
    await p.fill("#hubInput", "Review a plan");
    await p.click("#manual");
    const goal = p.getByLabel("Goal", { exact: true });
    await goal.fill("Plan in the first tab");
    await saved(p);
    const other = await newPage();
    await other.click("#drafts");
    await button(other, "Review plan").click();
    await goal.fill("Latest host plan");
    await saved(p);
    const stale = other.getByLabel("Goal", { exact: true });
    await stale.fill("Local plan");
    await other.locator("#drafts[data-state=error]").waitFor();
    await other.click("#drafts");
    assert.match(await other.getByLabel("This tab", { exact: true }).inputValue(), /Local plan/);
    const use = button(other, "Use saved copy");
    assert.equal(await use.count(), 1, "A competing plan must be recoverable without overwriting it");
    other.once("dialog", d => d.accept());
    await use.click();
    await button(other, "Review plan").click();
    assert.equal(await stale.inputValue(), "Latest host plan");

    // Closing the dialog while a read is in flight revokes permission
    // to replace the current editor even if its previous value is unchanged.
    await p.fill("#hubInput", "Remote words");
    await saved(p);
    await other.fill("#hubInput", "Local words");
    await other.locator("#drafts[data-state=error]").waitFor();
    await other.click("#drafts");
    const hold = Promise.withResolvers();
    await other.route("**/api/drafts.list", async r => {
      await hold.promise;
      await r.continue();
    }, { times: 1 });
    const fetching = other.waitForRequest("**/api/drafts.list");
    const copy = await use.elementHandle();
    other.once("dialog", d => d.accept());
    await copy.click();
    await fetching;
    await other.click("#draftClose");
    await other.click("#drafts");
    hold.resolve();
    await other.waitForFunction(b => !b.disabled, copy);
    assert.equal(await other.inputValue("#hubInput"), "Local words");
    await other.click("#draftClose");
    await p.fill("#hubInput", "");
    await saved(p);
    await other.fill("#hubInput", "");
    await other.waitForFunction(() => drafts.get(homeKey)?.conflict === null && !drafts.get(homeKey)?.pending);
    await other.click("#drafts");
    other.once("dialog", d => d.accept());
    await button(other, "Discard local copy").click();
    await saved(other);
    assert.equal(await other.inputValue("#hubInput"), "");
    assert.deepEqual(errors, []);
  });
}

export async function checkCancel() {
  await run(async ({ p, errors }) => {
    await enable(p);
    await p.fill("#hubInput", "Review a plan");
    await p.click("#manual");
    const goal = p.getByLabel("Goal", { exact: true });
    await goal.fill("Work that only exists here");
    await saved(p);
    const cancel = button(p, "Cancel");
    p.once("dialog", d => d.dismiss());
    await cancel.click();
    assert.equal(await goal.count(), 1, "Dismissing deletion keeps the plan");
    await p.route("**/api/drafts.put", r => r.fulfill({
      status: 503, json: { error: "Disk unavailable" },
    }), { times: 1 });
    p.once("dialog", d => d.accept());
    await cancel.click();
    await p.locator("#drafts[data-state=error]").waitFor();
    assert.equal(await goal.inputValue(), "Work that only exists here");
    await p.getByText(/Could not delete the plan/).waitFor();
    p.once("dialog", d => d.accept());
    await cancel.click();
    await goal.waitFor({ state: "detached" });
    assert.equal(await p.inputValue("#hubInput"), "Review a plan");
    assert.deepEqual(errors, []);
  });
}

export async function checkConcurrentSaves() {
  await run(async ({ p, errors }) => {
    await enable(p);
    const first = "あ".repeat(12000), second = "い".repeat(12000);
    const release = Promise.withResolvers();
    await p.route("**/api/drafts.put", async route => {
      await release.promise;
      await route.continue();
    }, { times: 1 });
    const saving = p.waitForRequest("**/api/drafts.put");
    await p.fill("#hubInput", first);
    await saving;
    try {
      await p.selectOption("#project", "bravo");
      await p.fill("#hubInput", second);
      await p.waitForFunction(() => {
        const draft = drafts.get(homeKey);
        return draft && !draft.timer && !draft.pending;
      });
      assert.equal(await p.locator("#drafts").getAttribute("data-state"), "saving",
        "Bravo must save while Alpha is waiting for its reply");
      const result = await p.evaluate(async () =>
        (await window.api("drafts.list")).items.find(d => d.key === "home/bravo")?.value.text);
      assert.ok(result === second, "The host did not save Bravo’s draft");
    } finally {
      release.resolve();
    }
    await saved(p);
    await p.reload();
    await ready(p);
    assert.ok(await p.inputValue("#hubInput") === first);
    await p.selectOption("#project", "bravo");
    assert.ok(await p.inputValue("#hubInput") === second);
    assert.deepEqual(errors, []);
  });
}

if (import.meta.main) {
  await checkConcurrentSaves();
  assert.deepEqual(await observeVisits(), [
    ["close", "bravo", false, false], ["reopen", "bravo", true, false],
    ["remove", "bravo", true, false], ["review", "alpha", false, true],
  ]);
  await checkPlanText();
  await checkConflict();
  await checkCancel();
  console.log("PASS draft visit ownership and exact plan text");
}
