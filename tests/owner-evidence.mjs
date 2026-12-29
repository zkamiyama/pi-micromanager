import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";
import { definition } from "../studio/workspace.mjs";
import { newWorkflow } from "../dist/core/workflow.js";

// Search and submission are intercepted to vary response order. The host's
// matching-excerpt and provider checks run in workspace-supervision.test.mjs.
export const observed = [];
const excerpt = [{
  project: "bravo", workflowId: "wk-other", taskId: "parse", runId: "qc-1",
  kind: "qc", outcome: "fail", attempt: 1, headSha: "b".repeat(40),
  summary: "CRLF failure",
}];
const query = "CRLF";
const evidenceDigest = "a".repeat(64);
const text = "Explain the failure";
const models = ["home", "planner", "replacement"].map(model => ({ provider: "faux", model }));

await run(async ({ p, errors }) => {
  p.setDefaultTimeout(10000);
  await p.uncheck("#autoStart");
  await p.locator("#autoStart:enabled").waitFor();
  const input = p.locator("#hubInput");
  const chip = p.locator("#attachedQuery");
  const panel = p.locator("#auditBody");
  const attach = panel.getByRole("button", { name: "Attach search to Planner" });
  await p.route("**/api/evidence.search", r => r.fulfill({
    json: { rows: excerpt, excerpt, evidenceDigest },
  }));
  const search = async () => {
    await p.click("#findEvidence");
    const terms = panel.getByLabel("Search terms");
    await terms.fill(query);
    await terms.press("Enter");
    await attach.waitFor();
  };
  const select = async () => {
    await search();
    await attach.click();
    await chip.waitFor();
  };
  const capture = async (shared = false) => {
    observed.push({
      attached: await chip.isVisible(),
      manual: await p.isEnabled("#manual"),
      draft: (await input.inputValue()) === text,
      shared,
    });
  };
  // The second model can be called after a handoff. Both recipients must
  // be visible at review, even if the current question needs only one.
  await input.fill(text);
  await search();
  const review = await panel.innerText();
  await attach.click();
  await capture();
  await p.click("#homeHistory");
  p.once("dialog", d => d.accept());
  await p.click("#chatNew");
  await p.locator("#chatDialog").waitFor({ state: "hidden" });
  await p.locator("#hubInput:not([readonly])").waitFor();
  await capture();
  assert.equal(await chip.isVisible(), false, "A new conversation inherited the old evidence");
  assert.doesNotMatch(review, /faux\/home/);
  assert.match(review, /faux\/planner/);
  assert.ok(!observed[0].manual, "Manual silently ignores evidence");

  // A separate tab can change the recipient while the attachment or
  // its local review is still on screen.
  const changeModel = async (role, index) => p.evaluate(async ({ role, index }) => {
    const project = "alpha";
    const { roles, revision } = await window.api("pi.models", { project });
    await window.api("pi.select", { project, revision, roles: { ...roles, [role]: index } });
    await window.refresh();
  }, { role, index });
  await select();
  await changeModel("planner", 2);
  await capture();
  assert.ok(await chip.isHidden());
  await search();
  await changeModel("planner", 1);
  await attach.click();
  await panel.getByText(/Search again/).waitFor();
  await p.click("#auditClose");
  await capture();
  assert.ok(await chip.isHidden());
  await select();
  await p.selectOption("#project", "bravo");
  await p.selectOption("#project", "alpha");
  await capture();
  assert.ok(await chip.isHidden());

  let lost = false;
  const requests = [];
  await p.route("**/api/plan", async route => {
    requests.push(route.request().postDataJSON());
    if (lost) await route.abort("connectionreset");
    else await route.fulfill({ json: { message: "Answer", tasks: [] } });
  });
  const send = async (loseReply, expectEvidence) => {
    lost = loseReply;
    const sent = p.waitForRequest("**/api/plan");
    await input.press("Enter");
    const request = (await sent).postDataJSON();
    await p.locator("#hubInput:not([readonly])").waitFor();
    assert.equal(request.text, text);
    assert.equal(request.query, expectEvidence ? query : "");
    assert.equal(request.evidenceDigest, expectEvidence ? evidenceDigest : undefined);
    await capture(!!request.query);
    assert.equal(await chip.isVisible(), false, "The grant survived its submission");
    assert.equal(await input.inputValue(), lost ? text : "");
  };
  await select();
  await send(true, true);
  await p.locator("#hubChat").getByText(/^Evidence detached/).waitFor();
  await send(false, false);
  await input.fill(text);
  await p.getByRole("button", { name: "Review evidence", exact: true }).click();
  await attach.click();
  await chip.press("Enter");
  await capture();
  assert.ok(await input.evaluate(el => el === document.activeElement));
  await send(false, false);
  await input.fill(text);
  await select();
  await send(false, true);

  // A failed draft save has not sent anything. Retain both the selection
  // and the text. A later destination change while saving revokes the grant.
  await p.check("#autoStart");
  await p.locator("#autoStart:enabled").waitFor();
  await p.click("#drafts");
  await p.selectOption("#draftDays", "7");
  await p.locator("#draftDays:enabled").waitFor();
  await p.click("#draftClose");
  await select();
  await p.route("**/api/drafts.put", r => r.fulfill({
    status: 400, json: { error: "Save failed" },
  }), { times: 1 });
  await input.fill(text);
  await input.press("Enter");
  await p.locator("#hubChat").getByText("Save failed", { exact: true }).waitFor();
  await capture();
  assert.ok(await chip.isVisible());
  assert.equal(requests.length, 4);

  const release = Promise.withResolvers();
  await p.route("**/api/drafts.put", async r => {
    await release.promise;
    await r.continue();
  }, { times: 1 });
  const saving = p.waitForRequest("**/api/drafts.put");
  await input.fill(text + "!");
  await input.fill(text);
  await input.press("Enter");
  await saving;
  try {
    assert.ok(await chip.isDisabled());
    await p.selectOption("#project", "bravo");
    await select();
  } finally {
    release.resolve();
  }
  await p.locator("#autoStart:enabled").waitFor();
  assert.ok(await chip.isVisible(), "Alpha cleared Bravo’s evidence");
  await p.selectOption("#project", "alpha");
  await p.locator("#hubChat").getByText(/Evidence changed/).waitFor();
  await capture();
  assert.ok(await chip.isHidden());
  assert.equal(await input.inputValue(), text);
  assert.ok(await p.evaluate(() =>
    !Object.keys(sessionStorage).some(key => key.startsWith("home-request/"))));

  // A card decision never borrows the draft or its evidence grant, even
  // if the owner has typed the same action into the main composer.
  const workflow = newWorkflow(definition("Check export", [{
    title: "Export", requirements: "CSV", constraints: "Local",
    nonGoals: "Release", criteria: ["Dates", "UTF-8"], after: [],
  }], "wk-export"), "now");
  await p.route("**/api/overview", async route => {
    const json = await (await route.fetch()).json();
    json.projects.find(x => x.id === "alpha").tasks = [{
      workflow, history: [], approvals: [], runs: [],
      home: { posts: [{
        id: "paused", kind: "paused", taskId: "step-1", title: "Export",
        question: "Resume this workflow?",
        options: [{ id: "resume", label: "Resume scheduling" }],
      }], history: [], goal: "Check export" },
    }];
    await route.fulfill({ json });
  });
  await p.evaluate(() => window.refresh());
  const decisions = [];
  await p.route("**/api/home.decide", route => {
    decisions.push(route.request().postDataJSON());
    return route.fulfill({ json: { recorded: true, choice: "resume" } });
  });
  await input.fill("resume");
  await select();
  const card = p.locator('[data-workflow="alpha/wk-export"]');
  await card.getByRole("button", { name: "Resume scheduling" }).click();
  assert.deepEqual(decisions, []);
  await p.click("#actions button");
  await card.getByText("Decision recorded.", { exact: true }).waitFor();
  assert.deepEqual(decisions, [{
    project: "alpha", workflowId: "wk-export", id: "paused", choice: "resume",
  }]);
  assert.ok(await chip.isVisible());
  assert.equal(await input.inputValue(), "resume");
  assert.equal(requests.length, 4);

  // Only a separate Send shares the reviewed excerpt with Planner.
  const discussion = p.waitForRequest("**/api/plan");
  await input.press("Enter");
  const payload = (await discussion).postDataJSON();
  assert.equal(payload.text, "resume");
  assert.equal(payload.query, query);
  assert.equal(payload.evidenceDigest, evidenceDigest);
  await p.locator("#hubInput:not([readonly])").waitFor();
  assert.ok(await chip.isHidden());
  assert.equal(decisions.length, 1);
  assert.deepEqual(errors, []);
}, undefined, "en", {
  models,
  defaults: { roles: { home: { model: 0 }, planner: { model: 1 } } },
  semanticMemory: false,
});
console.log("PASS Home evidence across chat reset, provider changes, explicit removal and retry");
