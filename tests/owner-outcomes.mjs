import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";

// Make the write and the next read settle separately. Never send account
// values or these model requests outside the disposable local workspace.
const unavailable = (route) => route.fulfill({ status: 503, json: { error: "Offline" } });
export const observed = {};

async function memory(p) {
  const value = "Keep my changes even when I lose the connection";
  await p.click("#memory");
  await p.fill("#memoryText", value);
  const wait = Promise.withResolvers();
  await p.route("**/api/memory.save", async (route) => {
    await wait.promise;
    await unavailable(route);
  }, { times: 1 });
  const saving = p.waitForRequest("**/api/memory.save");
  await p.click("#memorySave");
  await saving;
  // Decline any explicit discard. An in-flight save isn't a saved copy.
  const keep = (dialog) => dialog.dismiss();
  p.on("dialog", keep);
  try {
    await p.keyboard.press("Escape");
    if (await p.isVisible("#memoryClose")) await p.click("#memoryClose");
  } finally {
    wait.resolve();
    p.off("dialog", keep);
  }
  if (await p.isVisible("#memoryDialog"))
    await p.locator("#memoryStatus", { hasText: "Offline" }).waitFor();
  observed.preserved = await p.isVisible("#memoryText") && await p.isEditable("#memoryText") &&
    (await p.inputValue("#memoryText")) === value;
  if (!observed.preserved) return;
  await p.click("#memorySave");
  await p.locator("#memoryList article", { hasText: value }).waitFor();
  await p.click(".memoryEdit");
  await p.fill("#memoryText", "local correction");
  p.on("dialog", keep);
  await p.click("#memoryCancel");
  p.off("dialog", keep);
  observed.cancelKept = (await p.inputValue("#memoryText")) === "local correction";
  if (observed.cancelKept) {
    p.once("dialog", d => d.accept());
    await p.click("#memoryCancel");
    assert.equal(await p.inputValue("#memoryText"), "");
  }
  await p.click("#memoryClose");

  // A different question must not silently consume a reviewed selection.
  await p.click("#memory");
  await p.click("#memoryPreviewLabel");
  await p.fill("#memoryQuery", "Oranges");
  await p.click("#memoryCheck");
  await p.locator("#memoryMatches", { hasText: "No matching" }).waitFor();
  await p.click("#memoryClose");
  const send = async (text) => {
    const sent = p.waitForRequest("**/api/plan");
    await p.fill("#hubInput", text);
    await p.press("#hubInput", "Enter");
    await sent;
    await p.locator("#hubInput:not([readonly])").waitFor();
    return (await sent).postDataJSON();
  };
  await p.route("**/api/plan", route => route.fulfill({ json: { message: "Done", tasks: [] } }));
  const other = await send("Lemons");
  const checked = await send("Oranges");
  const next = await send("Oranges");
  observed.bound = [other, checked, next].map(x => !!x.memoryDigest);
  await p.unroute("**/api/plan");
}

async function account(p) {
  let stored = false;
  await p.route("**/api/pi.auth", async route => {
    const { action } = route.request().postDataJSON();
    if (action === "key") {
      stored = true;
      return route.fulfill({ json: { state: "saved" } });
    }
    assert.equal(action, "list");
    if (stored) return unavailable(route);
    return route.fulfill({ json: { enabled: true, providers: [{ provider: "faux", apiKey: true }] } });
  });
  await p.click("#piSettings");
  await p.click("#piAccounts");
  await p.fill("#piApiKey", "fake-test-value");
  await p.click("#piStoreKey");
  await p.locator("#piModels:enabled").waitFor();
  const message = await p.innerText("#piNotice");
  observed.account = [/saved.*faux/i.test(message), /refresh/i.test(message),
    await p.isVisible("#piStoreKey")];
  assert.equal(await p.inputValue("#piApiKey"), "");
  assert.ok(!(await p.content()).includes("fake-test-value"));
  await p.click("#piClose");
}

async function history(p) {
  await p.click("#homeHistory");
  await p.route("**/api/overview", unavailable);
  const reset = p.waitForResponse("**/api/home.new");
  p.once("dialog", d => d.accept());
  await p.click("#chatNew");
  assert.ok((await reset).ok());
  await p.waitForFunction(() => !document.querySelector("#chatDialog").open ||
    !document.querySelector("#chatNew").disabled);
  observed.history = [await p.isHidden("#chatDialog"), /new chat.*refresh/i.test(await p.innerText("body"))];
  if (await p.isVisible("#chatDialog")) await p.click("#chatClose");
  await p.unroute("**/api/overview", unavailable);
  await p.evaluate(() => window.refresh());
}

async function scheduling(p) {
  const click = async () => {
    p.once("dialog", d => d.accept());
    await p.click("#motion");
  };
  const wait = Promise.withResolvers();
  let count = 0;
  await p.route("**/api/auto.pause", async route => {
    count++;
    await wait.promise;
    await route.continue();
  });
  // Hold the first configured snapshot on screen while the host finishes
  // preparing worktrees. This intermediate read must never offer Resume.
  let preparing = true;
  const setup = async route => {
    const response = await route.fetch();
    const json = await response.json();
    if (preparing) for (const project of json.projects) for (const task of project.tasks)
      Object.assign(task, { enabled: false, starting: true });
    await route.fulfill({ response, json });
  };
  await p.route("**/api/overview", setup);
  await p.uncheck("#autoFollow");
  await p.fill("#hubInput", "work delayed feedback");
  const started = p.waitForRequest("**/api/plan");
  await p.press("#hubInput", "Enter");
  const input = (await started).postDataJSON();
  observed.boundChoice = typeof input.preferenceVersion === "string" && !!input.preferenceVersion;
  await p.locator("#inboxList").getByRole("button", { name: "Open DAG" }).first().click();
  await p.locator("#motion:disabled").waitFor();
  assert.match(await p.textContent("#scheduleStatus"), /Starting workflow/);
  preparing = false;
  await p.unroute("**/api/overview", setup);
  await p.evaluate(() => window.refresh());
  await p.getByRole("button", { name: "Pause scheduling", exact: true }).waitFor();
  await p.route("**/api/overview", unavailable);
  const sent = p.waitForRequest("**/api/auto.pause");
  try {
    await click();
    await sent;
    observed.locked = await p.isDisabled("#motion");
  } finally {
    wait.resolve();
  }
  await p.waitForFunction(() => document.querySelector("#detail").innerText.includes("Offline")
    || /refresh/i.test(document.querySelector("#scheduleStatus").innerText));
  observed.pause = [/paused.*refresh/i.test(await p.innerText("#scheduleStatus")),
    await p.isDisabled("#motion"), count];
  await p.unroute("**/api/overview", unavailable);
  await p.evaluate(() => window.refresh());
  if (await p.isVisible("#detail")) await p.keyboard.press("Escape");
  await p.locator("#motion:enabled").waitFor();
  observed.resynced = /Resume/.test(await p.getAttribute("#motion", "aria-label"));
}

await run(async ({ p, errors }) => {
  p.setDefaultTimeout(10000);
  await memory(p);
  await account(p);
  await history(p);
  await scheduling(p);
  assert.deepEqual(errors, []);
  console.log("Owner outcomes", observed);
  assert.equal(observed.preserved, true);
  assert.equal(observed.cancelKept, true);
  assert.deepEqual(observed.bound, [false, true, false]);
  assert.deepEqual(observed.account, [true, true, false]);
  assert.deepEqual(observed.history, [true, true]);
  assert.equal(observed.boundChoice, true);
  assert.equal(observed.locked, true);
  assert.deepEqual(observed.pause, [true, true, 1]);
  assert.equal(observed.resynced, true);
}, undefined, "en", { semanticMemory: false });
