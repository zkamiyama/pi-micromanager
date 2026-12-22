import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";

// Pause either the host read or the acknowledgement of an edited draft.
// Observe actual launch requests and their receipts in disposable projects.
export async function observeLaunch(actions) {
  const rows = [];
  await run(
    async ({ p, errors }) => {
      const button = (name) => p.getByRole("button", { name, exact: true });
      const start = button("Start");
      const target = p.getByLabel("Target project", { exact: true });
      const goal = p.getByLabel("Goal", { exact: true });
      const launches = [];
      p.on("response", (r) => {
        if (r.url().endsWith("/api/launch")) launches.push(r);
      });
      await p.uncheck("#autoStart");
      await p.waitForSelector("#autoFollow:enabled");
      let saving = false;
      for (const action of actions) {
        const save = ["rewrite", "cancel", "failedSave"].includes(action);
        if (save !== saving) {
          await p.click("#drafts");
          const allow = dialog => dialog.accept();
          p.on("dialog", allow);
          await p.selectOption("#draftDays", save ? "7" : "0");
          await p.waitForSelector("#draftDays:enabled");
          p.off("dialog", allow);
          await p.click("#draftClose");
          saving = save;
        }
        const before = launches.length;
        const text = "work on " + action;
        await p.fill("#hubInput", text);
        if (action === "reports") await p.press("#hubInput", "Enter");
        else await p.click("#manual");
        await start.waitFor();
        assert.equal(await target.inputValue(), "alpha");
        if (action === "unchanged") {
          // The final review may show only the collapsed step heading.
          await p
            .getByLabel("Step", { exact: true })
            .fill("Check the examples");
          const heading = p.locator("#hubChat details summary");
          await heading.click();
          assert.equal(await heading.innerText(), "1. Check the examples");
        }
        const held = await start.elementHandle();
        const release = Promise.withResolvers();
        const route = save ? "**/api/drafts.put" : "**/api/overview";
        const planned = (r) =>
          !save || r.postDataJSON().key.startsWith("plan/");
        const delay = async (r) => {
          if (!planned(r.request())) return r.continue();
          await release.promise;
          if (action === "failedSave")
            return r.fulfill({
              status: 400,
              json: { error: "Draft limit reached." },
            });
          return r.continue();
        };
        if (save) await p.waitForSelector("#drafts[data-state=saved]");
        await p.route(route, delay);
        try {
          const wait = p.waitForRequest(
            (r) => r.url().endsWith(route.slice(2)) && planned(r),
          );
          if (save) await goal.fill(text + " now");
          await start.click();
          await wait;
          switch (action) {
            case "retarget":
              await target.fill("bravo");
              break;
            case "revert":
              await target.fill("bravo");
              await target.fill("alpha");
              break;
            case "reports":
              await p.uncheck(".homeFollow input");
              break;
            case "rewrite":
              await goal.fill("Check the readme first");
              break;
            case "cancel":
              p.once("dialog", d => d.accept());
              await button("Cancel").click();
              break;
            case "failedSave":
            case "unchanged":
              break;
            default:
              throw Error(action);
          }
          assert.ok(await held.evaluate((b) => b.disabled), action);
        } finally {
          release.resolve();
        }
        // The button can leave the document on cancel or success. Wait for
        // completion of its handler instead of sleeping through a network race.
        await p.waitForFunction((b) => !b.disabled, held);
        await p.unroute(route, delay);
        const first = launches.length - before;
        if (action === "failedSave") {
          assert.match(await p.innerText("#detail"), /Draft limit/);
          assert.doesNotMatch(await p.innerText("#detail"), /may have started/);
          await p.keyboard.press("Escape");
          await goal.fill("Shorter request");
        } else if (action !== "cancel" && !first) {
          await p.getByText(/Plan changed.*Start again/).waitFor();
        }
        if (await start.isVisible()) {
          await start.click();
          await p.waitForFunction((b) => !b.disabled, held);
          assert.equal(await start.count(), 0, action);
        }
        const total = launches.length - before;
        rows.push({ action, first, retry: total - first });
        for (const response of launches.slice(before)) {
          const payload = response.request().postDataJSON();
          const task = payload.tasks[0];
          if (action === "unchanged")
            assert.equal(task.steps[0].title, "Check the examples");
          assert.equal(
            task.project,
            action === "retarget" ? "bravo" : "alpha",
            action,
          );
          assert.equal(
            task.goal,
            action === "rewrite"
              ? "Check the readme first"
              : action === "failedSave"
                ? "Shorter request"
                : text,
          );
          if (save) assert.ok(payload.planVersion);
          if (action === "reports") assert.equal(payload.follow, false);
          const result = await response.json();
          assert.ok(result.results?.[0].started, JSON.stringify(result));
          assert.equal(result.results[0].project, task.project);
        }
      }
      assert.deepEqual(errors, []);
    },
    undefined,
    "en",
    { semanticMemory: false },
  );
  return rows;
}
