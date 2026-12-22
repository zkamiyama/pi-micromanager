import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { run } from "../tests/helpers/review-browser.mjs";

const cases = JSON.parse(execFileSync(
  "lean", ["-DwarningAsError=true", "--run", "LaunchReceipts.lean"],
  { cwd: new URL(".", import.meta.url), encoding: "utf8" },
));
assert.equal(cases.length, 112);
assert.equal(cases.filter(c => c.settled).length, 9);

// Exercise the production launch handler in Chromium. Substitute the wire
// response only. A bad receipt keeps the same panel and batch available.
await run(async ({ p, errors }) => {
  await p.uncheck("#autoStart");
  await p.locator("#autoFollow:enabled").waitFor();
  let reply, sent;
  await p.route("**/api/launch", async route => {
    sent = route.request().postDataJSON();
    const results = reply.map(row => ({
      ...row,
      workflowId: row.workflowId.replace("wk-B-", "wk-" + sent.batch + "-"),
    }));
    await route.fulfill({ json: { results } });
  });
  const start = p.getByRole("button", { name: "Start", exact: true });
  let pending;
  for (const { results, settled } of cases) {
    if (!pending) {
      await p.fill("#hubInput", "work on both projects");
      await p.press("#hubInput", "Enter");
      await start.waitFor();
      await p.locator("#hubInput:not([readonly])").waitFor();
    }
    const button = await start.elementHandle();
    reply = results;
    sent = null;
    await button.evaluate(b => b.click());
    await p.waitForFunction(b => !b.disabled, button);
    assert.deepEqual(sent.tasks.map(t => t.project), ["alpha", "bravo"]);
    if (pending) assert.equal(sent.batch, pending);
    pending = settled ? null : sent.batch;
    assert.equal(await start.count(), Number(!settled), JSON.stringify(results));
    assert.equal(await p.isVisible("#detail"), !settled);
    if (!settled) await p.keyboard.press("Escape");
  }
  assert.deepEqual(errors, []);
}, (input, step) => ({
  message: "Check both",
  tasks: ["alpha", "bravo"].map(project => ({ project, goal: input.request, steps: [step] })),
}), "en", { semanticMemory: false });
console.log("PASS", cases.length, "Lean / Chromium two-project launch receipts");
