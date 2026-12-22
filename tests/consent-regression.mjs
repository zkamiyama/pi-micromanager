import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";

await run(async ({ p, errors, restart, newPage }) => {
  const ready = () => p.locator("#hubInput:not([readonly])").waitFor();
  const settings = async (expected) => {
    assert.equal(await p.isChecked("#autoStart"), expected);
    assert.equal(await p.isChecked("#autoFollow"), expected);
  };
  const review = async () => {
    const sent = p.waitForResponse("**/api/plan");
    await p.press("#hubInput", "Enter");
    const response = await sent;
    const { autoStart, follow } = response.request().postDataJSON();
    assert.deepEqual(
      { autoStart, follow },
      { autoStart: false, follow: false },
    );
    const result = await response.json();
    assert.equal(result.launch, undefined);
    assert.equal(result.tasks?.length, 1, JSON.stringify(result));
    await ready();
    const check = p.locator(".homeFollow input").last();
    assert.equal(await check.isChecked(), false);
    return check;
  };

  await settings(true);
  await p.uncheck("#autoFollow");
  await p.uncheck("#autoStart");
  await p.locator("#autoStart:enabled").waitFor();
  await p.reload();
  await ready();
  await settings(false);

  const text = "work on 保存前の依頼";
  await p.fill("#hubInput", text);
  await p.click("#drafts");
  const writes = [];
  p.on("request", (r) => {
    if (r.url().endsWith("/api/drafts.put")) writes.push(r.postDataJSON());
  });
  p.once("dialog", (d) => d.dismiss());
  await p.selectOption("#draftDays", "7");
  assert.equal(await p.inputValue("#draftDays"), "0");
  assert.deepEqual(writes, []);

  const gate = Promise.withResolvers();
  await p.route(
    "**/api/drafts.put",
    async (route) => {
      await gate.promise;
      await route.continue();
    },
    { times: 1 },
  );
  p.once("dialog", (d) => d.accept());
  await p.selectOption("#draftDays", "7");
  await p.locator('#drafts[data-state="saving"]').waitFor();
  assert.equal(await p.innerText("#draftState"), "Saving…");
  gate.resolve();
  await p.locator('#drafts[data-state="saved"]').waitFor();
  assert.equal(await p.innerText("#draftState"), "Saved");
  await p.locator("#draftList").getByText(text).waitFor();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].value.text, text);
  await p.click("#draftClose");
  await p.reload();
  await ready();
  assert.equal(await p.inputValue("#hubInput"), text);

  await p.close();
  await restart();
  p = await newPage();
  await ready();
  await settings(false);
  assert.equal(await p.inputValue("#hubInput"), text);
  const follow = await review();
  await follow.check();
  await settings(false);
  await p.fill("#hubInput", "work on the next plan");
  await review();
  assert.equal(await p.locator(".homeFollow input").first().isChecked(), true);
  await p.route("**/api/launch", (route) => {
    const { batch, tasks } = route.request().postDataJSON();
    const results = tasks.map(({ project }, i) => ({
      project, workflowId: "wk-" + batch + "-" + i, started: true,
    }));
    return route.fulfill({ json: { results } });
  });
  for (const expected of [true, false]) {
    const launch = p.waitForRequest("**/api/launch");
    await p.getByRole("button", { name: "Start", exact: true }).first().click();
    assert.equal((await launch).postDataJSON().follow, expected);
    await p.waitForFunction(
      (count) =>
        document.querySelectorAll(".homeFollow input").length === count,
      expected ? 1 : 0,
    );
  }

  // Even an unavailable preference store must allow manual review.
  await p.route("**/api/launch.preferences", (route) =>
    route.fulfill({ status: 503, json: { error: "Not available" } }),
  );
  await p.reload();
  await ready();
  await settings(false);
  assert.equal(await p.isDisabled("#autoStart"), true);
  assert.match(await p.innerText("#launchStatus"), /Reload/);
  await p.fill("#hubInput", "work with confirmation only");
  await review();
  assert.deepEqual(errors, []);
  console.log(
    "PASS workspace approval and reporting preferences, draft opt-in, manual plan review",
  );
});
