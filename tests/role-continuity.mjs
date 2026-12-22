import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";

const models = ["one", "two", "three"].map((model) => ({
  provider: "faux",
  model,
}));
const config = {
  models,
  defaults: { roles: { qc: { model: 1 } } },
  profiles: {
    alpha: { requireDistinctQc: true },
    bravo: { roles: { architect: { effort: "high" } } },
  },
};

await run(
  async ({ p, errors }) => {
    await p.click("#piSettings");
    await p.selectOption("#pi-implementer", "1");
    assert.ok(
      await p.isDisabled("#piSave"),
      "Cannot save the same implementer and QC in alpha",
    );
    assert.match(await p.innerText("#piRecovery"), /Implementer.*QC/);
    await p.selectOption("#pi-implementer", "2");
    assert.ok(await p.isEnabled("#piSave"));
    await p.selectOption("#pi-implementer", "0");

    // Changes to workspace defaults can invalidate a project which inherits them.
    await p.selectOption("#piScope", "");
    await p.selectOption("#pi-qc", "0");
    assert.ok(await p.isDisabled("#piSave"));
    assert.match(await p.innerText("#piRecovery"), /alpha/);
    await p.selectOption("#pi-qc", "1");
    await p.selectOption("#pi-architect", "2");
    assert.equal(await p.inputValue("#pi-supervisor"), "2");
    assert.ok(await p.isDisabled("#piSave"));
    assert.match(await p.innerText("#piRecovery"), /bravo.*Architect/);
    await p.selectOption("#pi-architect", "0");
    await p.selectOption("#pi-supervisor", "off");
    await p.selectOption("#piScope", "bravo");
    await p.selectOption("#pi-qc", "0");
    assert.ok(await p.isEnabled("#piSave"), "bravo has no separation policy");

    const wait = Promise.withResolvers();
    const started = Promise.withResolvers();
    await p.route("**/api/pi.select", async (route) => {
      const response = await route.fetch();
      assert.ok(response.ok());
      started.resolve();
      await wait.promise;
      await route.fulfill({ response });
    });
    await p.click("#piSave");
    await started.promise;
    let warning;
    p.once("dialog", (dialog) => {
      warning = dialog.message();
      return dialog.dismiss();
    });
    await p.keyboard.press("Escape");
    wait.resolve();
    assert.match(warning, /won't cancel/);
    await p
      .locator("#piNotice", { hasText: "Saved for future work." })
      .waitFor();
    await p.click("#piClose");
    assert.deepEqual(errors, []);
  },
  undefined,
  "en",
  config,
);
