import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";

const button = (box, name) => box.getByRole("button", { name, exact: true });
const compare = {
  kind: "compare", target: "step-1",
  approaches: ["Read sequentially", "Read in chunks"], reason: "Compare methods",
};

await run(async ({ p, errors, calls }) => {
  p.setDefaultTimeout(20000);
  const panel = p.locator("#auditBody");
  const chat = p.locator("#hubChat");
  await p.uncheck("#autoFollow");
  await p.fill("#hubInput", "work read local files");
  await p.press("#hubInput", "Enter");
  const card = chat.locator('[data-kind="permission"]').first();
  await button(card, "Allow attempt").waitFor();
  const scope = await card.getAttribute("data-workflow");

  // The integration target and both commits must agree on every surface.
  const integration = async route => {
    const json = await (await route.fetch()).json();
    const task = json.projects.find(x => x.id === "alpha").tasks[0];
    const post = task.home.posts.find(x => x.approval);
    post.id = "branch-review";
    const target = JSON.stringify(["next-step", "destination", "a".repeat(40), "results/review"]);
    for (const approval of [post.approval, task.approvals.find(a => a.id === post.approval.id)])
      Object.assign(approval, { action: "git.integrate", headSha: "b".repeat(40), target });
    post.question = "May I fast-forward next-step to this reviewed commit?";
    post.options.find(x => x.id === "approved").label = "Allow integration";
    await route.fulfill({ json });
  };
  await p.route("**/api/overview", integration);
  await p.evaluate(() => window.refresh());
  await button(card, "Allow integration").click();
  for (const surface of [card, p.locator('#inboxList [data-question="branch-review"]'), p.locator("#detail")]) {
    const text = await surface.innerText();
    assert.ok(text.includes("Destination branch · results/review"));
    assert.ok(text.includes("Current commit · " + "a".repeat(40)));
    assert.ok(text.includes("Reviewed commit · " + "b".repeat(40)));
  }
  await p.keyboard.press("Escape");
  await p.selectOption("#lang", "ja");
  await button(card, "このコミットの統合を許可").click();
  assert.match(await p.innerText("#detail"), /統合先のブランチ · results\/review/);
  await p.keyboard.press("Escape");
  await p.selectOption("#lang", "en");
  await p.unroute("**/api/overview", integration);
  await p.evaluate(() => window.refresh());
  await button(card, "Allow attempt").waitFor();

  // Inspect an earlier attempt. Refreshing the view must leave the selected
  // run intact, even when the host has since added a newer attempt.
  let runs = ["two", "one"];
  await p.route("**/api/inspect", async route => {
    const json = await (await route.fetch()).json();
    json.runs = runs.map(id => ({
      id, seat: "qc", phase: "sealed", prompt: "Input for " + id,
    }));
    await route.fulfill({ json });
  });
  await button(card, "Inspect step").click();
  await p.selectOption("#auditRun", "one");
  runs.unshift("three");
  await p.click("#auditRefresh");
  await panel.getByText("Criteria · 3").waitFor();
  assert.equal(await p.inputValue("#auditRun"), "one");
  assert.match(await panel.textContent(), /Input for one/);
  runs.pop();
  await p.click("#auditRefresh");
  await panel.getByText(/no longer available/).waitFor();
  assert.doesNotMatch(await panel.textContent(), /Input for/);
  await p.click("#auditClose");

  // Reopening the same workflow does not authorize a second charged call.
  const release = Promise.withResolvers();
  const asked = p.waitForRequest("**/api/dag.home");
  await p.route("**/api/dag.home", async route => {
    await release.promise;
    await route.continue();
  });
  await p.click("#manageDag");
  const request = panel.getByLabel("Request", { exact: true });
  await request.fill("Compare methods");
  const ask = button(panel, "Ask Planner");
  const count = calls.length;
  await ask.click();
  await asked;
  try {
    await p.click("#auditClose");
    await p.click("#manageDag");
    await request.fill("Compare methods");
    assert.ok(await ask.isDisabled());
    // This second edit is unsent, even though the text is identical.
    p.once("dialog", d => d.accept());
    await p.click("#auditClose");
    await p.selectOption("#project", "bravo");
    await p.fill("#hubInput", "Other project");
  } finally {
    release.resolve();
  }
  const preview = chat.locator(".msg").filter({ has: p.locator(".reviewBar") });
  await button(preview, "Apply changes").waitFor();
  assert.equal(calls.length, count + 1);
  assert.ok((await preview.innerText()).includes(scope));
  assert.equal(await p.inputValue("#project"), "bravo");
  assert.equal(await p.inputValue("#hubInput"), "Other project");
  await button(preview, "Discard preview").click();
  await p.selectOption("#project", "alpha");

  // A user can leave the modal after Apply. The confirmed receipt must
  // survive even when another inspector is open when it arrives.
  await p.click("#manageDag");
  await panel.getByText("Start parallel alternatives").click();
  const methods = panel.getByLabel("Approaches · one per line");
  const previewButton = button(panel, "Preview alternatives");
  await panel.getByLabel("Comparison reason").fill(compare.reason);
  for (const [text, valid] of [
    ["", false], ["only", false], ["slow\n slow ", false],
    ["A\nB", true], ["A\nB\nC", true], ["A\nB\nC\nD", false],
    ["fast\n" + "x".repeat(500), true], ["fast\n" + "x".repeat(501), false],
  ]) {
    await methods.fill(text);
    assert.equal(await previewButton.isEnabled(), valid);
    assert.equal(await methods.inputValue(), text);
  }
  await methods.fill(compare.approaches.join("\n"));
  await previewButton.click();
  await p.route("**/api/dag.apply", route => route.fulfill({
    json: { revision: -1, enabled: true },
  }), { times: 1 });
  await button(panel, "Apply changes").click();
  await p.locator("#detail").getByText(/Check the DAG revision/).waitFor();
  await p.keyboard.press("Escape");
  assert.match(await panel.innerText(), /Save not confirmed/);
  assert.equal(await panel.getByText("Saved", { exact: true }).count(), 0);
  const save = Promise.withResolvers();
  await p.route("**/api/dag.apply", async route => {
    await save.promise;
    await route.continue();
  });
  const saving = p.waitForRequest("**/api/dag.apply");
  await button(panel, "Apply changes").click();
  await saving;
  try {
    await p.click("#auditClose");
    await p.click("#findEvidence");
    await panel.getByLabel("Search terms").fill("other work");
  } finally {
    save.resolve();
  }
  const receipt = chat.locator(".msg").filter({ has: p.getByText("Saved", { exact: true }) });
  await receipt.waitFor({ state: "attached" });
  assert.ok((await receipt.textContent()).includes(scope));
  assert.equal(await panel.getByLabel("Search terms").inputValue(), "other work");
  await p.click("#auditClose");
  await button(card, "Decline").waitFor();

  // An invalid receipt leaves the question open for correction. A valid
  // receipt followed by a failed overview must never invite a second answer.
  await p.route("**/api/home.decide", route => route.fulfill({
    json: { recorded: true, choice: "approved" },
  }), { times: 1 });
  const decline = async () => {
    await button(card, "Decline").click();
    await p.click("#actions button");
  };
  await decline();
  await p.getByText("Decision not confirmed", { exact: true }).waitFor();
  await p.keyboard.press("Escape");
  assert.ok(await button(card, "Decline").isEnabled());

  const confirm = Promise.withResolvers();
  const sends = [];
  const sent = p.waitForRequest("**/api/home.decide");
  await p.route("**/api/home.decide", async route => {
    sends.push(route.request().postDataJSON());
    await confirm.promise;
    await route.continue();
  });
  const offline = route => route.fulfill({ status: 503, json: { error: "Offline" } });
  await p.route("**/api/overview", offline);
  await decline();
  const decision = (await sent).postDataJSON();
  const inbox = p.locator('#inboxList [data-question="' + decision.id + '"]');
  try {
    assert.ok(await button(card, "Allow attempt").isDisabled());
    assert.ok(await button(inbox, "Approve").isDisabled());
    // An in-flight decision locks only its controls, not discussion.
    await p.route("**/api/plan", route => route.fulfill({
      json: { message: "Discussion received", tasks: [] },
    }), { times: 1 });
    await p.fill("#hubInput", "approve");
    await p.press("#hubInput", "Enter");
    await chat.getByText("Discussion received", { exact: true }).waitFor();
    assert.ok(await p.isHidden("#title"));
    assert.ok(await button(card, "Allow attempt").isDisabled());
    await p.fill("#hubInput", "approve");
  } finally {
    confirm.resolve();
  }
  await card.getByText(/Decision recorded.*refresh/i).waitFor();
  assert.equal(await p.locator("#title").isVisible(), false);
  assert.ok(await button(card, "Decline").isDisabled());
  assert.ok(await button(inbox, "Reject").isDisabled());
  assert.match(await inbox.innerText(), /Decision recorded.*refresh/i);
  assert.equal(await p.inputValue("#hubInput"), "approve");
  assert.deepEqual(sends, [decision]);
  const retry = await button(card, "Refresh status").elementHandle();
  await p.unroute("**/api/overview", offline);
  // A websocket update may already have retired this question.
  await retry.evaluate(el => { if (el.isConnected) el.click(); });
  await chat.locator(".homeReceipt").first().waitFor();
  const [task] = await p.evaluate(async () => (await window.api("overview")).projects[0].tasks);
  assert.equal(task.enabled, false);
  assert.equal(task.approvals.filter(a => a.state === "rejected").length, 1);
  assert.deepEqual(errors, []);
  console.log("PASS attempt selection, integration target, concurrent proposals and decision receipts");
}, (input, step, tool) => tool === "propose_dag_change"
  ? { change: compare }
  : { message: "Ready", tasks: [{ project: input.current, goal: input.request, steps: [step] }] });
