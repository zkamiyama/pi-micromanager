import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";
import { definition } from "../studio/workspace.mjs";
import { newWorkflow, applyAction } from "../dist/core/workflow.js";

const taskId = "step-1",
  runId = "impl-step-1-1";
const workflow = applyAction(
  newWorkflow(
    definition(
      "Format the calendar",
      [
        {
          title: "Calendar",
          requirements: "Format dates",
          constraints: "Local",
          nonGoals: "No publishing",
          criteria: ["Timezone", "Month"],
          after: [],
        },
      ],
      "wk-calendar",
    ),
    "now",
  ),
  { type: "start", taskId },
  "now",
);
const task = {
  workflow,
  approvals: [],
  enabled: true,
  generation: 2,
  status: "Working",
  config: { maxAttempts: 3 },
  history: [],
  runs: [
    {
      phase: "running",
      taskId,
      runId,
      seat: "implementer",
      sessionId: "fixture",
    },
  ],
};
const event = (id) => ({
  id,
  kind: "message_completed",
  seat: "implementer",
  taskId,
  runId,
  text: "Needle " + id,
  at: id * 1000,
});
await run(async ({ p, errors }) => {
  p.setDefaultTimeout(10000);
  const messages = [];
  let outcome,
    hold,
    failRead = false;
  await p.route("**/api/overview", async (r) => {
    if (failRead)
      return r.fulfill({ status: 503, json: { error: "Unavailable" } });
    const json = await (await r.fetch()).json();
    json.projects.find((x) => x.id === "alpha").tasks = [task];
    await r.fulfill({ json });
  });
  await p.route("**/api/agents.command", async (r) => {
    const data = r.request().postDataJSON();
    messages.push(data);
    if (hold) await hold.promise;
    const requestId = outcome === "foreign" ? "unrelated" : data.requestId;
    const status = outcome === "foreign" ? "ok" : outcome;
    await r.fulfill({ json: outcome === "empty" ? {} : { requestId, status } });
  });
  const refresh = () => p.evaluate(() => window.refresh());
  const maximize = p.locator("#cell0 .fullButton");
  const compact = p.locator("#cell0 textarea"),
    input = p.locator("#focusInput");
  await refresh();
  await p.click("#drafts");
  await p.selectOption("#draftDays", "7");
  await p.locator("#draftDays:enabled").waitFor();
  await p.click("#draftClose");
  await p.click("#backDAG");
  await maximize.click();
  const draft = "  Keep this indentation\n  UTC only  ";
  await input.fill(draft);
  await p.selectOption("#focusTiming", "Next");
  await p.locator("#drafts[data-state=saved]").waitFor({ state: "attached" });
  await p.reload();
  await p.click("#backDAG");
  assert.equal(await compact.inputValue(), draft);
  assert.equal(await p.inputValue("#cell0 select"), "Next", "restored timing");
  await maximize.click();
  await input.fill("あ".repeat(15999) + "🙂");
  assert.equal((await input.inputValue()).length, 16001);
  assert.equal(await input.getAttribute("aria-invalid"), "true");
  assert.equal(await p.isDisabled("#focusSend"), true);
  await input.press("Enter");
  await input.fill(draft);
  await input.dispatchEvent("keydown", { key: "Enter", repeat: true });
  assert.equal(messages.length, 0);

  for (outcome of ["failed", "uncertain", "foreign", "empty", "ok"]) {
    const count = messages.length;
    hold = Promise.withResolvers();
    const sent = p.waitForRequest("**/api/agents.command");
    await input.press("Enter");
    await sent;
    assert.equal(await input.evaluate((e) => e.readOnly), true);
    assert.equal(await p.isDisabled("#focusSend"), true);
    assert.equal(await p.isDisabled("#focusTiming"), true);
    await input.press("Enter");
    assert.equal(messages.at(-1).text, draft);
    assert.equal(messages.at(-1).action, "followUp");
    if (outcome === "ok") failRead = true;
    hold.resolve();
    await p.locator("#focusInput:not([readonly])").waitFor();
    assert.equal(messages.length, count + 1);
    if (outcome !== "ok") {
      await p.locator("#detail:visible").waitFor();
      assert.match(
        await p.innerText("#title"),
        outcome === "failed" ? /failed/i : /unconfirmed/i,
      );
      await p.keyboard.press("Escape");
      if (outcome === "uncertain") {
        await p.reload();
        await p.click("#backDAG");
        await maximize.click();
        assert.equal(messages.length, count + 1, "Reopening must not deliver a message");
      }
      assert.equal(await input.inputValue(), draft);
      assert.equal(await compact.inputValue(), draft);
    }
  }
  assert.equal(new Set(messages.map(m => m.requestId)).size, 1,
    "Retrying the same edit must address one Durable submission");
  assert.ok(messages.every(m => m.draftVersion && m.draftVersion === m.requestId));
  // The command was accepted. An unrelated refresh error cannot undo it.
  await p.locator("#detail:visible").waitFor();
  assert.match(await p.innerText("#title"), /accepted/i);
  await p.keyboard.press("Escape");
  assert.equal(await input.inputValue(), "");
  assert.equal(await compact.inputValue(), "");
  failRead = false;
  task.history = [event(1), event(2)];
  await refresh();
  await input.press("Control+f");
  await p.fill("#focusSearch", "needle");
  await p.click("#nextResult");
  assert.equal(await p.innerText("#focusCount"), "2 / 2");
  task.history.push(event(3));
  await refresh();
  assert.equal(await p.innerText("#focusCount"), "2 / 3");
  assert.match(await p.innerText("#focusLog .marked"), /Needle 2/);
  await p.keyboard.press("Escape");
  assert.equal(await p.isHidden("#focusSearchBar"), true);
  assert.ok(await p.isVisible("#focusView"));
  assert.ok(await input.evaluate((e) => e.matches(":focus")));
  await p.keyboard.press("Escape");
  await p.locator("#focusView").waitFor({ state: "hidden" });
  await maximize.evaluate(
    (e) => e.matches(":focus") || Promise.reject(Error("lost focus")),
  );
  // Escape can arrive between the final frame and its queued finish event.
  // Force that ordering without relying on the machine's frame rate.
  await p.emulateMedia({ reducedMotion: "no-preference" });
  await maximize.evaluate((button) => {
    button.click();
    const dialog = document.querySelector("#focusView");
    dialog.getAnimations()[0].finish();
    dialog.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  await p.locator("#focusView").waitFor({ state: "hidden", timeout: 3000 });
  assert.ok(await maximize.evaluate((e) => e.matches(":focus")));
  // A layout refresh can close a dialog before its exit animation ends.
  // Neither a queued close event nor that animation owns the next visit.
  await maximize.evaluate((button) => {
    button.click();
    const dialog = document.querySelector("#focusView");
    dialog.querySelector("#focusExit").click();
    dialog.close();
    button.click();
  });
  await p.locator("#focusView").evaluate(async (dialog) => {
    await Promise.all(dialog.getAnimations().map((a) => a.finished));
  });
  task.history.push(event(4));
  await refresh();
  await p.locator("#focusLog").getByText("Needle 4").waitFor();
  await p.locator("#focusView").evaluate((dialog) => {
    dialog.querySelector("#focusExit").click();
    dialog.getAnimations()[0].cancel();
  });
  await p.locator("#focusView").waitFor({ state: "hidden" });
  assert.ok(await maximize.evaluate((e) => e.matches(":focus")));
  await p.emulateMedia({ reducedMotion: "reduce" });
  await maximize.click();
  assert.equal(await p.locator("#focusView").evaluate((d) => d.getAnimations().length), 0);
  await p.keyboard.press("Escape");
  await p.locator("#focusView").waitFor({ state: "hidden" });
  assert.ok(await maximize.evaluate((e) => e.matches(":focus")));
  assert.deepEqual(errors, []);
});
// Opt-in can follow an uncertain send. Reopening must retain the request ID.
// A rejected stale draft instead leads to comparing both delivery modes.
await run(async ({ p, newPage, errors }) => {
  p.setDefaultTimeout(15000);
  const commands = [];
  await p.context().route("**/api/overview", async r => {
    const json = await (await r.fetch()).json();
    json.projects.find(x => x.id === "alpha").tasks = [task];
    await r.fulfill({ json });
  });
  await p.route("**/api/agents.command", async route => {
    const input = route.request().postDataJSON();
    commands.push(input);
    await route.fulfill({ json: {
      requestId: input.requestId, status: commands.length === 1 ? "uncertain" : "failed",
      ...(commands.length === 1 ? {} : { reason: "draft_changed" }),
    } });
  });
  await p.evaluate(() => window.refresh());
  await p.click("#backDAG");
  const input = p.locator("#cell0 textarea");
  await input.fill("One instruction");
  await input.press("Enter");
  await p.locator("#detail:visible").waitFor();
  await p.keyboard.press("Escape");
  await p.click("#home");
  await p.click("#drafts");
  p.once("dialog", d => d.accept());
  await p.selectOption("#draftDays", "7");
  await p.locator("#drafts[data-state=saved]").waitFor({ state: "attached" });
  await p.reload();
  await p.click("#backDAG");
  const other = await newPage();
  await other.click("#backDAG");
  await other.selectOption("#cell0 select", "Next");
  await other.locator("#drafts[data-state=saved]").waitFor({ state: "attached" });
  await input.press("Enter");
  await p.locator("#detail:visible").waitFor();
  assert.equal(commands.length, 2);
  assert.equal(commands[0].requestId, commands[1].requestId);
  assert.equal(commands[0].draftVersion, undefined);
  assert.ok(commands[1].draftVersion);
  assert.match(await p.innerText("#title"), /not sent/);
  await p.keyboard.press("Escape");
  await p.click("#home");
  await p.click("#drafts");
  const list = p.locator("#draftList");
  assert.match(await list.innerText(), /This tab.*Now/s);
  assert.match(await list.innerText(), /Saved on host.*Next/s);
  p.once("dialog", d => d.accept());
  await list.getByRole("button", { name: "Use saved copy" }).click();
  await p.locator("#drafts[data-state=saved]").waitFor({ state: "attached" });
  await p.click("#draftClose");
  await p.click("#backDAG");
  assert.equal(await input.inputValue(), "One instruction");
  assert.equal(await p.inputValue("#cell0 select"), "Next");
  assert.equal(commands.length, 2);
  assert.deepEqual(errors, []);
  await p.context().unrouteAll({ behavior: "wait" });
});
console.log(
  "PASS saved timing, message admission, duplicate prevention, acknowledgement and live search",
);
