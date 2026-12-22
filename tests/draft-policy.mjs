import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";

const saved = (p) => p.locator("#drafts[data-state=saved]").waitFor();
async function choose(p, days, accept = true) {
  const dialogs = [];
  const handle = async (d) => {
    dialogs.push(d.message());
    await (accept ? d.accept() : d.dismiss());
  };
  p.on("dialog", handle);
  try {
    await p.selectOption("#draftDays", String(days));
    await p.locator("#draftDays:enabled").waitFor({ state: "attached" });
    return dialogs;
  } finally {
    p.off("dialog", handle);
  }
}

await run(async ({ p, newPage, errors }) => {
  await p.click("#drafts");
  await choose(p, 7);
  await p.click("#draftClose");
  await p.fill("#hubInput", "A note I might still need");
  await saved(p);
  const other = await newPage();
  await other.click("#drafts");
  await p.fill("#hubInput", "New evidence from the other tab");
  await saved(p);
  await choose(other, 0);
  const observer = await newPage();
  assert.equal(
    await observer.inputValue("#hubInput"),
    "New evidence from the other tab",
    "An old view cannot delete another tab's updated draft",
  );
  assert.deepEqual(errors, []);
});

await run(async ({ p, newPage, errors }) => {
  await p.click("#drafts");
  await choose(p, 7);
  await p.click("#draftClose");
  const stale = await newPage();
  await p.fill("#hubInput", "Keep on cancel");
  await saved(p);
  await p.click("#drafts");
  assert.match((await choose(p, 0, false))[0], /permanently delete/);
  assert.equal(await p.inputValue("#draftDays"), "7");
  p.once("dialog", (d) => d.dismiss());
  await p.getByRole("button", { name: "Delete", exact: true }).click();
  await p.locator("#draftList button:enabled").first().waitFor();
  assert.equal(await p.inputValue("#hubInput"), "Keep on cancel");
  await choose(p, 0);
  await p.click("#draftClose");
  await p.fill("#hubInput", "");
  await p.click("#drafts");
  await choose(p, 7);
  await p.click("#draftClose");

  const local = "New draft in an older tab";
  await stale.fill("#hubInput", local);
  await stale.locator("#drafts[data-state=error]").waitFor();
  const observer = await newPage();
  assert.equal(await observer.inputValue("#hubInput"), "");
  await stale.click("#drafts");
  stale.once("dialog", (d) => d.accept());
  await stale.getByRole("button", { name: "Review current settings" }).click();
  assert.equal(
    await stale.getByLabel("This tab", { exact: true }).inputValue(),
    local,
  );
  stale.once("dialog", (d) => d.accept());
  await stale.getByRole("button", { name: "Save this version" }).click();
  await saved(stale);
  assert.equal(await (await newPage()).inputValue("#hubInput"), local);
  assert.deepEqual(errors, []);
});

await run(async ({ p, newPage, errors }) => {
  await p.click("#drafts");
  await choose(p, 7);
  await p.click("#draftClose");
  await p.fill("#hubInput", "First copy");
  await saved(p);
  const second = await newPage();
  await second.click("#drafts");
  const held = Promise.withResolvers();
  const release = Promise.withResolvers();
  await second.route(
    "**/api/drafts.settings",
    async (route) => {
      held.resolve();
      await release.promise;
      await route.continue();
    },
    { times: 1 },
  );
  const update = choose(second, 1);
  await held.promise;
  await p.selectOption("#project", "bravo");
  await p.fill("#hubInput", "Additional copy");
  await saved(p);
  release.resolve();
  await update;
  await second.locator("#draftList [role=alert]").waitFor();
  second.once("dialog", (d) => d.accept());
  await second.getByRole("button", { name: "Review current settings" }).click();
  await second.locator("#draftList").getByText("Additional copy").waitFor();
  assert.equal(await second.inputValue("#draftDays"), "7");
  await choose(second, 1);
  assert.equal(await second.inputValue("#draftDays"), "1");
  assert.deepEqual(errors, []);
});
await run(async ({ p, newPage, errors }) => {
  await p.click("#drafts");
  await p.route(
    "**/api/drafts.settings",
    async (route) => {
      await route.fetch();
      await route.abort("connectionreset");
    },
    { times: 1 },
  );
  await choose(p, 7);
  assert.match(
    await p.innerText("#draftList"),
    /Could not confirm draft settings/,
  );
  p.once("dialog", (d) => d.accept());
  await p.getByRole("button", { name: "Review current settings" }).click();
  await p.locator("#draftDays:enabled").waitFor({ state: "attached" });
  assert.equal(await p.inputValue("#draftDays"), "7");
  await p.click("#draftClose");
  await p.fill("#hubInput", "Recovered after a lost receipt");
  await saved(p);
  assert.equal(
    await (await newPage()).inputValue("#hubInput"),
    "Recovered after a lost receipt",
  );
  assert.deepEqual(errors, []);
});

// Opt-in does not include text entered in an editor after leaving the
// confirmation, while the host is still changing the retention setting.
await run(async ({ p, newPage, errors }) => {
  await p.click("#drafts");
  const held = Promise.withResolvers(),
    release = Promise.withResolvers();
  await p.route("**/api/drafts.settings", async (route) => {
    held.resolve();
    await release.promise;
    await route.continue();
  });
  const update = choose(p, 7);
  await held.promise;
  await p.click("#draftClose");
  await p.fill("#hubInput", "Written while still waiting");
  release.resolve();
  await update;
  await p.locator("#drafts:not([data-state=saving])").waitFor();
  assert.equal(await (await newPage()).inputValue("#hubInput"), "");
  assert.equal(await p.inputValue("#hubInput"), "Written while still waiting");
  await p.click("#drafts");
  await p.getByRole("button", { name: "Retry save" }).click();
  await saved(p);
  assert.equal(
    await (await newPage()).inputValue("#hubInput"),
    "Written while still waiting",
  );
  assert.deepEqual(errors, []);
});

await run(async ({ p, newPage, errors }) => {
  await p.click("#drafts");
  await choose(p, 7);
  const held = Promise.withResolvers(),
    release = Promise.withResolvers();
  await p.route("**/api/drafts.settings", async (route) => {
    held.resolve();
    await release.promise;
    await route.continue();
  });
  const writes = [];
  p.on("request", (r) => {
    if (r.url().endsWith("/api/drafts.put")) writes.push(r.postDataJSON());
  });
  const update = choose(p, 0);
  await held.promise;
  await p.press("#draftClose", "Escape");
  await p.fill("#hubInput", "Entered after opting out");
  // The pagehide handler normally flushes a pending autosave immediately.
  await p.evaluate(() => dispatchEvent(new Event("pagehide")));
  release.resolve();
  await update;
  await p.locator("#drafts[data-state=off]").waitFor();
  const other = await newPage();
  assert.equal(await other.inputValue("#hubInput"), "");
  assert.equal(await p.inputValue("#hubInput"), "Entered after opting out");
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
});
console.log(
  "PASS draft deletion, policy changes, stale opt-in, concurrent edits and lost receipts",
);
