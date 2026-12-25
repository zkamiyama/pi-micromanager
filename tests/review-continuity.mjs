import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";
import { definition } from "../studio/workspace.mjs";
import { newWorkflow } from "../dist/core/workflow.js";

export const observed = [];
const button = (box, name) => box.getByRole("button", { name, exact: true });
const focused = el => el.evaluate(node => document.activeElement === node);

async function sharedAnswers({ p, errors }) {
  p.setDefaultTimeout(18000);
  const submissions = [];
  const gate = Promise.withResolvers();
  const questions = ["alpha", "bravo"].map((project, i) => ({
    id: project, kind: "clarification", inputId: project,
    taskId: "step-1", title: "Check " + project, blockedCount: 2 - i,
    question: "Which time zone?", previousAnswer: "UTC",
    options: [{ id: "clarify", label: "Answer this step" }],
  }));
  const workflow = newWorkflow(definition("Time zone", [{
    title: "Check", requirements: "Read date", constraints: "Local",
    nonGoals: "Publish", criteria: ["Hours", "Minutes"], after: [],
  }], "wk-date"), "now");
  await p.route("**/api/overview", async route => {
    const json = await (await route.fetch()).json();
    for (const post of questions) {
      json.projects.find(project => project.id === post.inputId).tasks = [{
        workflow, history: [], approvals: [], runs: [],
        home: { goal: "Time zone", history: [], posts: [post] },
      }];
    }
    await route.fulfill({ json });
  });
  const refresh = () => p.evaluate(() => window.refresh());
  await refresh();
  const [a, b] = ["alpha", "bravo"].map(id => p.locator('[data-workflow="' + id + '/wk-date"]'));
  const share = button(a, "Review shared answer (2 steps)");
  const confirm = p.locator("#actions button");
  const input = row => row.getByLabel(/^Clarify /);
  async function observe() {
    const rows = [];
    for (const row of [a, b]) rows.push([
      await input(row).isEditable(),
      await button(row, "Answer this step").isEnabled(),
      await button(row, "Review previous answer").isEnabled(),
    ]);
    observed.push({ rows, requests: submissions.length });
  }
  await p.route("**/api/home.decide", async route => {
    const data = route.request().postDataJSON();
    submissions.push([data.project, data.answer]);
    if (submissions.length === 1)
      return route.fulfill({ status: 409, json: { error: "Question expired" } });
    if (data.project === "alpha") await gate.promise;
    await route.fulfill({ json: { recorded: true, choice: "clarify" } });
  });
  try {
    // A shared response cannot silently consume a different unsent answer.
    await input(a).fill("Tokyo");
    await input(b).fill("Berlin");
    await share.click();
    assert.match(await p.innerText("#detail"), /Berlin/);
    assert.match(await confirm.innerText(), /Replace/);
    await p.keyboard.press("Escape");
    assert.equal(await input(b).inputValue(), "Berlin");
    assert.ok(await focused(share));
    // Lose one question after opening the confirmation. No partial send is
    // necessary when the mismatch was already visible before dispatch.
    await input(b).fill("");
    await share.click();
    questions[1].id = "reissued";
    await refresh();
    await confirm.click();
    await p.getByText(/question changed/i).waitFor();
    assert.deepEqual(submissions, []);
    await p.keyboard.press("Escape");
    await observe();
    // A rejection releases all later recipients with their edits intact.
    await input(b).fill("Berlin");
    await share.click();
    await confirm.click();
    await p.getByText("Confirmed 0 of 2 answers", { exact: true }).waitFor();
    assert.match(await p.innerText("#detail"), /Not sent · bravo/);
    await p.keyboard.press("Escape");
    assert.equal(await input(a).inputValue(), "Tokyo");
    assert.equal(await input(b).inputValue(), "Berlin");
    await observe();
    // Hold a retry. The owner cannot race the confirmed group by using
    // the individual reply editor on either of the two cards.
    await share.click();
    const sent = p.waitForRequest("**/api/home.decide");
    await confirm.click();
    await sent;
    for (const row of [a, b]) {
      assert.ok(await button(row, "Answer this step").isDisabled());
      assert.ok(await button(row, "Review previous answer").isDisabled());
      assert.equal(await input(row).isEditable(), false);
    }
    await observe();
    questions[1].id = "replacement";
    await refresh();
    gate.resolve();
    await p.getByText("Confirmed 1 of 2 answers", { exact: true }).waitFor();
    assert.match(await p.innerText("#detail"), /Check before retrying · bravo/);
    await p.keyboard.press("Escape");
    assert.equal(await input(b).isEditable(), true);
    assert.ok(await button(b, "Answer this step").isEnabled());
    assert.deepEqual(submissions, [["alpha", "Tokyo"], ["alpha", "Tokyo"]]);
    assert.equal(await input(b).inputValue(), "Berlin");
    await observe();
    await button(b, "Answer this step").click();
    await confirm.click();
    await b.getByText("Decision recorded.", { exact: true }).waitFor();
    assert.deepEqual(submissions, [["alpha", "Tokyo"], ["alpha", "Tokyo"], ["bravo", "Berlin"]]);
    await observe();
    // If the host still projects the old cards after both acknowledgements,
    // retained text must show the accepted shared answer on both cards.
    for (const question of questions) question.id += "-fresh";
    await refresh();
    await input(a).fill("Tokyo");
    await input(b).fill("Berlin");
    await share.click();
    await confirm.click();
    await b.getByText("Decision recorded.", { exact: true }).waitFor();
    assert.deepEqual(submissions.slice(3), [["alpha", "Tokyo"], ["bravo", "Tokyo"]]);
    assert.equal(await input(b).inputValue(), "Tokyo");
    assert.deepEqual(errors, []);
  } finally {
    gate.resolve();
  }
}

async function inspectAndEdit({ p, errors }) {
  p.setDefaultTimeout(18000);
  await p.uncheck("#autoFollow");
  for (const project of ["bravo", "alpha"]) {
    await p.selectOption("#project", project);
    await p.fill("#hubInput", "work check " + project);
    await p.press("#hubInput", "Enter");
    await p.locator('[data-kind="permission"][data-workflow^="' + project + '/"]').waitFor();
  }
  const card = p.locator('[data-kind="permission"][data-workflow^="alpha/"]');
  const panel = p.locator("#auditBody");
  const launch = button(card, "Inspect step");
  let runs = ["initial"];
  await p.route("**/api/inspect", async route => {
    const json = await (await route.fetch()).json();
    json.runs = runs.map(id => ({ id, seat: "qc", phase: "sealed", prompt: id }));
    await route.fulfill({ json });
  });
  await launch.click();
  await panel.getByText("Criteria · 3").waitFor();
  runs = ["new", "initial"];
  await p.click("#auditRefresh");
  await panel.getByText("Criteria · 3").waitFor();
  assert.equal(await p.inputValue("#auditRun"), "initial");
  await p.keyboard.press("Escape");
  assert.ok(await focused(launch));
  await p.click("#manageDag");
  await p.getByRole("dialog", { name: "Manage DAG" }).waitFor();
  const picker = panel.getByLabel("Workflow");
  const initial = await picker.inputValue();
  const other = await picker.locator('option[value^="bravo/"]').getAttribute("value");
  await panel.getByText("Edit steps manually").click();
  await button(panel, "Add step").click();
  const title = panel.getByLabel("Title", { exact: true });
  await title.fill("Verify the results");
  const exit = async (action, discard) => {
    const shown = p.waitForEvent("dialog");
    const attempt = action();
    const dialog = await shown;
    assert.match(dialog.message(), /Discard.*alpha/);
    await (discard ? dialog.accept() : dialog.dismiss());
    await attempt;
  };
  for (const tryExit of [
    () => picker.selectOption(other),
    () => p.click("#auditRefresh"),
    () => p.click("#auditClose"),
    () => p.keyboard.press("Escape"),
  ]) {
    await exit(tryExit, false);
    assert.equal(await picker.inputValue(), initial);
    assert.equal(await title.inputValue(), "Verify the results");
  }
  const request = panel.getByLabel("Request", { exact: true });
  await request.fill("Another approach");
  const writes = [];
  const observe = req => {
    if (/\/api\/dag\.(home|apply)$/.test(req.url())) writes.push(req.url());
  };
  p.on("request", observe);
  await exit(() => button(panel, "Ask Planner").click(), false);
  assert.equal(await title.inputValue(), "Verify the results");
  await panel.getByText("Start parallel alternatives").click();
  await panel.getByLabel("Approaches · one per line").fill("First\nSecond");
  await panel.getByLabel("Comparison reason").fill("Verify independent implementations");
  const preview = button(panel, "Preview alternatives");
  await preview.click();
  const heading = panel.getByRole("heading", { name: /Review changes/ });
  await heading.waitFor();
  assert.ok(await focused(heading));
  await exit(() => button(panel, "Apply changes").click(), false);
  await button(panel, "Back to edit").click();
  assert.ok(await focused(preview));
  assert.equal(await title.inputValue(), "Verify the results");
  assert.equal(await request.inputValue(), "Another approach");
  assert.deepEqual(writes, []);
  p.off("request", observe);
  await exit(() => picker.selectOption(other), true);
  await panel.getByLabel("Request", { exact: true }).waitFor();
  assert.equal(await picker.inputValue(), other);
  assert.equal(await title.count(), 0);
  await p.keyboard.press("Escape");
  assert.ok(await focused(p.locator("#manageDag")));
  assert.deepEqual(errors, []);
}

await run(sharedAnswers);
await run(inspectAndEdit);
console.log("PASS shared answer reservations, inspector identity and unsaved DAG edits");
