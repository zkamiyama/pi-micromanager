import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";

const button = (box, name) => box.getByRole("button", { name, exact: true });
const compare = {
  kind: "compare",
  target: "step-1",
  approaches: ["Read sequentially", "Read in chunks"],
  reason: "Check two approaches",
};
const previousResult = {
  evidenceDigest: "older",
  excerpt: [{
    project: "bravo", workflowId: "other", taskId: "parse", runId: "qc-1",
    kind: "qc", outcome: "fail", attempt: 1, headSha: "b".repeat(40),
    summary: "Unrelated test", counterexample: "CRLF failure",
  }],
};

await run(async ({ p, errors, calls }) => {
  p.setDefaultTimeout(15000);
  const panel = p.locator("#auditBody");
  const hold = Promise.withResolvers();
  const first = p.waitForRequest("**/api/plan");
  await p.route("**/api/plan", async route => {
    await hold.promise;
    await route.continue();
  });
  await p.route("**/api/evidence.search", route => route.fulfill({ json: {
    ...previousResult, rows: previousResult.excerpt,
  } }), { times: 2 });
  await p.uncheck("#autoFollow");
  await p.fill("#hubInput", "work check reading files");
  await p.press("#hubInput", "Enter");
  await first;
  // A late response clears the submitted draft, so it must not be possible
  // to add another attachment to that draft in the meantime.
  await p.click("#findEvidence");
  const terms = panel.getByLabel("Search terms");
  await terms.fill("failure");
  await terms.press("Enter");
  const attach = button(panel, "Attach search to Planner");
  await attach.click();
  const busy = await panel.innerText();
  hold.resolve();
  await p.locator("#hubInput:not([readonly])").waitFor();
  assert.match(busy, /Wait for Planner/);
  assert.equal(await p.locator("#attachedQuery").evaluate(el => el.value), "");
  await attach.click();
  assert.equal(await p.locator("#attachedQuery").evaluate(el => el.value), "failure");
  await p.click("#attachedQuery");
  await button(p.locator("#hubChat"), "Allow attempt").waitFor();
  await p.click("#manageDag");
  // Line breaks in constraints can separate two distinct instructions.
  await panel.getByText("Edit steps manually").click();
  await button(panel, "Add step").click();
  const preview = button(panel, "Preview edits");
  const field = name => panel.getByLabel(name, { exact: true });
  await field("New ID").fill("verify");
  await field("Title").fill("Verify output");
  await field("Requirements").fill("Check both inputs");
  const limits = "Do not publish\nKeep inputs local";
  await field("Constraints").fill(limits);
  assert.equal(await field("Constraints").inputValue(), limits);
  await field("Out of scope").fill("No release");
  await field("Reason for change").fill("Compare the output before publishing");
  const criteria = field("Criteria · 2–6 lines");
  await criteria.fill("Correct counts\n" + "a".repeat(351));
  assert.ok(await preview.isDisabled());
  assert.equal(await criteria.getAttribute("aria-invalid"), "true");
  await criteria.fill("Correct counts\nCorrect counts");
  assert.ok(await preview.isDisabled());
  await criteria.fill("Correct counts\nKeep input bytes");
  for (const label of ["New ID", "Title", "Requirements", "Constraints", "Out of scope", "Reason for change"]) {
    const input = field(label), previous = await input.inputValue();
    await input.fill("   ");
    assert.ok(await preview.isDisabled(), label);
    assert.equal(await input.getAttribute("aria-invalid"), "true");
    await input.fill(previous);
  }
  for (const id of ["step-1", "mm-special", "Verify", "constructor", "prototype"]) {
    await field("New ID").fill(id);
    assert.ok(await preview.isDisabled(), id);
  }
  await field("New ID").fill("verify");
  await preview.click();
  assert.ok((await panel.locator(".edited pre").textContent()).includes(limits));
  await button(panel, "Back to edit").click();
  p.once("dialog", d => d.dismiss());
  await button(panel, "Discard step").click();
  assert.equal(await field("Constraints").inputValue(), limits);
  p.once("dialog", d => d.accept());
  await button(panel, "Discard step").click();
  assert.ok(await preview.isDisabled());
  assert.ok(await button(panel, "Add step").evaluate(b => b.matches(":focus")));
  await field("Reason for change").fill("");
  const query = panel.getByLabel("Search across projects (optional)");
  const request = panel.getByLabel("Request", { exact: true });
  const ask = button(panel, "Ask Planner");
  const review = button(panel, "Preview evidence");
  const before = calls.length;
  await request.fill("あ".repeat(2001));
  assert.ok(await ask.isDisabled());
  assert.equal(await request.getAttribute("aria-invalid"), "true");
  await request.fill("Compare methods");
  assert.ok(await ask.isEnabled());
  await query.fill("x".repeat(121));
  assert.ok(await ask.isDisabled());
  assert.equal(await query.inputValue(), "x".repeat(121));
  assert.equal(await query.getAttribute("aria-invalid"), "true");
  await query.fill("failure");
  assert.ok(await ask.isDisabled());
  // Simulate a previously visible cross-project finding. No such result
  // exists in the disposable host by the time the owner sends the request.
  await review.click();
  await panel.getByText("Challenge · CRLF failure").waitFor();
  assert.match(await panel.innerText(), /bravo \/ other \/ parse \/ qc-1/);
  assert.equal(calls.length, before);
  await ask.click();
  await p.locator("#detail").getByText(/Evidence changed/).waitFor();
  await p.keyboard.press("Escape");
  assert.equal(await request.inputValue(), "Compare methods");
  assert.equal(calls.length, before);
  await query.fill("no matches");
  assert.ok(await ask.isDisabled());
  assert.doesNotMatch(await panel.innerText(), /CRLF failure/);
  const search = p.waitForResponse("**/api/evidence.search");
  await query.press("Enter");
  const empty = await (await search).json();
  assert.deepEqual(empty.excerpt, []);
  const send = p.waitForRequest("**/api/dag.home");
  await ask.click();
  assert.equal((await send).postDataJSON().evidenceDigest, empty.evidenceDigest);
  const bar = p.locator("#hubChat .reviewBar");
  await bar.waitFor();
  assert.equal(calls.length, before + 1);
  assert.deepEqual(calls.at(-1).input.evidence, []);

  // The graph write is confirmed. A separate refresh can still fail.
  const release = Promise.withResolvers();
  const saving = p.waitForRequest("**/api/dag.apply");
  await p.route("**/api/dag.apply", async route => {
    await release.promise;
    await route.continue();
  });
  await button(bar, "Apply changes").click();
  await saving;
  const locked = await button(bar, "Discard preview").isDisabled();
  await p.route("**/api/overview", route => route.fulfill({
    status: 503, json: { error: "Offline" },
  }));
  const result = p.waitForResponse("**/api/dag.apply");
  release.resolve();
  assert.ok((await result).ok());
  assert.ok(locked);
  await p.locator("#hubChat .planWork").getByText("Saved", { exact: true }).waitFor();
  await p.locator("#hubChat .planWork").getByText(/refresh/i).waitFor();
  assert.equal(await button(bar, "Apply changes").count(), 0);
  await p.unroute("**/api/overview");
  const graph = await p.evaluate(async () => (await window.api("overview")).projects[0].tasks[0].workflow);
  assert.equal(graph.contests.length, 1);
  assert.deepEqual(errors, []);
}, (input, step, tool) => tool === "propose_dag_change"
  ? { change: compare }
  : { message: "Review", tasks: [{ project: input.current, goal: input.request, steps: [step] }] });
