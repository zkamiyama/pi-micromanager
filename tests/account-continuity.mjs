import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";

const models = ["one", "two", "three"].map((model) => ({
  provider: "faux",
  model,
}));
const config = {
  models,
  defaults: { roles: { qc: { model: 1 } } },
  profiles: { alpha: { requireDistinctQc: true } },
};

await run(
  async ({ p, errors }) => {
    const calls = [];
    let stored = null;
    let hold, settle, outcome;
    await p.route("**/api/pi.auth", async (route) => {
      const { action, id } = route.request().postDataJSON();
      calls.push(action);
      const send = (json) => route.fulfill({ json });
      if (action === "list")
        return send({
          enabled: true,
          providers: [{ provider: "faux", oauth: true, apiKey: true, stored }],
        });
      if (action === "start") {
        await hold.promise;
        return send({
          state: "pending",
          id: "current",
          url: "https://example.org/device",
          code: "temporary-code",
          prompt: {
            type: "select",
            message: "Choose",
            options: [{ id: "local", label: "Local" }],
          },
        });
      }
      if (action === "poll" && outcome === "saved") {
        stored = "oauth";
        return send({ state: "saved", id });
      }
      assert.equal(action, "cancel");
      assert.equal(id, "current");
      await settle.promise;
      if (outcome === "unknown") return route.abort();
      if (outcome === "saved") return send({ state: "pending", id, cancelling: true });
      return send({ state: outcome, id });
    });
    await p.click("#piSettings");
    await p.click("#piAccounts");
    for (const result of ["cancelled", "unknown", "saved"]) {
      outcome = result;
      hold = Promise.withResolvers();
      settle = Promise.withResolvers();
      const begin = p.waitForRequest(
        (r) =>
          r.url().endsWith("/api/pi.auth") &&
          r.postDataJSON().action === "start",
      );
      await p.click("#piOAuth");
      await begin;
      if (result !== "cancelled") {
        hold.resolve();
        await p.locator("#piAnswer").waitFor();
      }
      const cancelled = p.waitForRequest(
        (r) =>
          r.url().endsWith("/api/pi.auth") &&
          r.postDataJSON().action === "cancel",
      );
      await p.click("#piCancel");
      const premature = await p.innerText("#piNotice");
      const locked = await p.isDisabled("#piProvider");
      const link = await p.getAttribute("#piLink", "href");
      const code = await p.textContent("#piCode");
      hold.resolve();
      await cancelled;
      settle.resolve();
      await p.locator("#piProvider:enabled").waitFor();
      assert.equal(link, null);
      assert.equal(code, "");
      assert.doesNotMatch(premature, /cancelled/i);
      assert.ok(locked, "No second login until the first one settles");
      const notice = await p.innerText("#piNotice");
      if (result === "saved") {
        assert.match(notice, /saved.*faux/i);
        assert.match(await p.innerText("#piStored"), /OAuth login saved/);
      } else if (result === "unknown") {
        assert.doesNotMatch(notice, /cancelled/i);
        assert.match(notice, /could not confirm/i);
        await p.click("#piClose");
        await p.click("#piSettings");
        await p.click("#piAccounts");
      } else assert.match(notice, /cancelled/i);
    }
    assert.equal(calls.filter((a) => a === "cancel").length, 3);
    await p.fill("#piApiKey", "temporary-example");
    p.once("dialog", (d) => d.dismiss());
    await p.click("#piStoreKey");
    assert.equal(await p.inputValue("#piApiKey"), "temporary-example");
    await p.click("#piClose");
    assert.equal(await p.inputValue("#piApiKey"), "");
    assert.deepEqual(errors, []);
  },
  undefined,
  "en",
  config,
);
