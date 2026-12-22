import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";
import { graph, compare, original, other, review, held, snapshot } from "./helpers/owner-dag.mjs";
import { questions } from "../dist/automation/report-projection.js";
const g = held(review(compare(graph("completed")), other, "pass"), original, "fail");
const [post] = questions(snapshot(g));
const task = {
  workflow: g,
  generation: 1,
  status: "Paused",
  enabled: false,
  approvals: [],
  runs: [],
  history: [],
  config: { maxAttempts: 1 },
  home: {
    goal: "Edit",
    history: [],
    posts: [{ ...post, id: "confirm", revision: g.revision, generation: 1 }],
  },
};
await run(
  async ({ p, errors }) => {
    // Seed a held comparison. The host and durable reply paths run in owner-dag.test.mjs.
    const sent = [];
    await p.route("**/api/overview", async (r) => {
      const json = await (await r.fetch()).json();
      json.projects.find((x) => x.id === "alpha").tasks = [task];
      await r.fulfill({ json });
    });
    await p.route("**/api/home.decide", async (r) => {
      sent.push(r.request().postDataJSON());
      await r.fulfill({ json: { recorded: true, choice: "close_failed" } });
    });
    await p.evaluate(() => window.refresh());
    const card = p.locator("#hubChat [data-kind=intervention]").first();
    const ja = "再試行せずにこの案の診断を終了";
    await card.getByRole("button", { name: ja }).click();
    assert.match(await p.innerText("#detail"), /別の案を選んでください/);
    await p.keyboard.press("Escape");
    assert.equal(sent.length, 0);
    await p.selectOption("#lang", "en");
    await card.getByRole("button", { name: post.options[0].label }).click();
    assert.match(await p.innerText("#detail"), /verified alternative/);
    const submitted = p.waitForResponse("**/api/home.decide");
    await p.locator("#actions button").click();
    await submitted;
    assert.deepEqual(sent, [
      { project: "alpha", workflowId: "publish", id: "confirm", choice: "close_failed" },
    ]);
    assert.deepEqual(errors, []);
    await p.unrouteAll({ behavior: "wait" });
    console.log("PASS bilingual confirmation, escape, target");
  },
  undefined,
  "ja",
);
