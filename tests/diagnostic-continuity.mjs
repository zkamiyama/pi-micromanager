import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";

await run(async ({ p, errors }) => {
  const held = Promise.withResolvers();
  let views = 0,
    consultations = 0;
  const answer = {
    diagnosis: "The test stalled",
    evidence: "A test is waiting for input",
    uncertainty: "No process trace",
    repair: "Use a fixture",
    regression: "Check non-interactive execution",
  };
  await p.route("**/api/diagnostics.preview", (route) =>
    route.fulfill({
      json: {
        ticket: "review-" + ++views,
        model: "faux",
        payload: { findings: [], gaps: [], views },
      },
    }),
  );
  await p.route("**/api/diagnostics.ask", async (route) => {
    const i = ++consultations;
    assert.deepEqual(route.request().postDataJSON(), {
      ticket: "review-" + i,
      confirm: true,
    });
    if (i === 1) {
      await held.promise;
      await route.fulfill({ json: answer });
    } else await route.fulfill({ status: 503, json: { error: "Unavailable" } });
  });
  await p.click("#diagnostics");
  const sent = p.waitForRequest("**/api/diagnostics.ask");
  await p.click("#diagnosticAsk");
  await sent;
  await p.keyboard.press("Escape");
  await p.click("#diagnostics");
  try {
    assert.match(await p.innerText("#diagnosticAnswer"), /Consulting/);
    assert.ok(await p.isDisabled("#diagnosticAsk"));
    await p.click("#diagnosticClose");
  } finally {
    held.resolve();
  }
  await p.waitForFunction(() =>
    document
      .getElementById("diagnosticAnswer")
      .textContent.includes("test stalled"),
  );
  await p.fill("#hubInput", "keep this draft");
  await p.click("#diagnostics");
  assert.match(await p.innerText("#diagnosticAnswer"), /test stalled/);
  await p.click("#diagnosticDraft");
  assert.equal(await p.inputValue("#hubInput"), "keep this draft");
  await p.click("#diagnosticClose");
  await p.fill("#hubInput", "");
  await p.click("#diagnostics");
  await p.click("#diagnosticDraft");
  assert.match(await p.inputValue("#hubInput"), /Use a fixture/);
  assert.equal(views, 1);
  assert.equal(consultations, 1);
  await p.click("#diagnostics");
  await p.click("#diagnosticRefresh");
  await p.click("#diagnosticAsk");
  await p.locator("#diagnosticAnswer", { hasText: "Unavailable" }).waitFor();
  assert.ok(await p.isDisabled("#diagnosticAsk"));
  assert.ok(await p.isHidden("#diagnosticDraft"));
  await p.click("#diagnosticRefresh");
  await p.locator("#diagnosticAsk:enabled").waitFor();
  assert.equal(consultations, 2);
  assert.deepEqual(errors, []);
});
