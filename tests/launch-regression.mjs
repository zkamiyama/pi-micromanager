import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";

await run(async ({ p, calls, errors }) => {
  const input = p.locator("#hubInput");
  const ready = () => p.waitForSelector("#hubInput:not([readonly])");
  const text = "work: check readme";
  await p.check("#autoStart");
  await p.uncheck("#autoFollow");

  // A restored tab has different local context, even with unchanged text.
  await input.fill("What files should I check?");
  const question = p.waitForResponse("**/api/plan");
  await input.press("Enter");
  await question;
  await ready();

  const submissions = [],
    replies = [],
    lookups = [];
  await p.route("**/api/plan", async (route) => {
    submissions.push(route.request().postDataJSON());
    const result = await route.fetch({ timeout: 60000 });
    replies.push(await result.json());
    // Drop the return path only, after the real workspace started its DAG.
    await route.abort("connectionreset");
  });
  await p.route("**/api/plan.receipt", async (route) => {
    lookups.push(route.request().postDataJSON());
    if (lookups.length === 1) await route.abort("connectionreset");
    else await route.continue();
  });

  await input.fill(text);
  await input.press("Enter");
  await p.waitForFunction(() =>
    document.querySelector("#hubChat").textContent.includes("Status unknown"),
  );
  await ready();
  assert.equal(await input.inputValue(), text);
  assert.ok(replies[0].launch?.results[0].started, JSON.stringify(replies));
  assert.ok(submissions[0].requestId);
  assert.deepEqual(lookups, [{ requestId: submissions[0].requestId }]);
  assert.equal(
    await p.evaluate((s) => JSON.stringify(sessionStorage).includes(s), text),
    false,
  );

  // Retry after a reload while the browser still has an unresolved receipt.
  await p.reload();
  await ready();
  await p.check("#autoStart");
  await p.uncheck("#autoFollow");
  await input.fill(text);
  const retry = p.waitForResponse("**/api/plan.receipt");
  await input.press("Enter");
  const prior = await (await retry).json();
  await ready();
  assert.equal(submissions[0].context.length, 2);
  assert.equal(submissions.length, 1);
  assert.deepEqual(lookups[1], lookups[0]);
  assert.equal(prior.replayed, true);
  assert.deepEqual(prior.launch, replies[0].launch);
  assert.equal(calls.filter((c) => c.input.request === text).length, 1);
  await p.waitForFunction(() =>
    snapshot.projects
      .flatMap((project) => project.tasks)
      .some((task) => task.approvals.some((a) => a.state === "pending")),
  );
  const jobs = await p.evaluate(() =>
    snapshot.projects.flatMap((project) =>
      project.tasks.map((task) => [
        task.workflow.definition.id,
        task.approvals.filter((a) => a.state === "pending").length,
      ]),
    ),
  );
  assert.deepEqual(jobs, [[replies[0].launch.results[0].workflowId, 1]]);
  assert.equal(await input.inputValue(), "");

  // A deliberate new submission can use identical words. This time the
  // read-only status query succeeds and recovers the receipt automatically.
  await input.fill(text);
  const receipt = p.waitForResponse("**/api/plan.receipt");
  await input.press("Enter");
  const recovered = await (await receipt).json();
  await ready();
  assert.equal(submissions.length, 2);
  assert.notEqual(submissions[1].requestId, submissions[0].requestId);
  assert.deepEqual(lookups[2], { requestId: submissions[1].requestId });
  assert.deepEqual(recovered.launch, replies[1].launch);
  assert.notEqual(recovered.batch, replies[0].batch);
  assert.equal(calls.filter((c) => c.input.request === text).length, 2);
  assert.equal(await input.inputValue(), "");
  assert.deepEqual(errors, []);
  console.log(
    "PASS lost Home launch responses reuse one planner call, DAG and approval",
  );
});

// The initial submission succeeds, but its response and two receipt lookups
// are lost. Rechecking a durable receipt does not submit a new attachment.
// If cleanup of a retyped copy fails too, reload must still find the old ID.
await run(
  async ({ p, calls, errors }) => {
    const text = "work: review timezone handling";
    const input = p.locator("#hubInput");
    const ready = () => p.locator("#hubInput:not([readonly])").waitFor();
    await p.uncheck("#autoFollow");
    await p.locator("#autoStart:enabled").waitFor();
    await p.click("#drafts");
    await p.selectOption("#draftDays", "7");
    await p.locator("#draftDays:enabled").waitFor();
    await p.click("#draftClose");
    let submits = 0,
      lookups = 0,
      retire = 0;
    await p.route("**/api/plan", async (r) => {
      submits++;
      const result = await (await r.fetch()).json();
      assert.ok(result.launch.results[0].started);
      await r.abort("connectionreset");
    });
    await p.route("**/api/plan.receipt", (r) =>
      ++lookups <= 2 ? r.abort("connectionreset") : r.continue(),
    );
    await input.fill(text);
    await input.press("Enter");
    await ready();
    assert.equal(lookups, 1);
    await p.reload();
    await ready();
    await p.setInputFiles("#previewFile", {
      name: "later.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    });
    await p.click("#previewTray .attachImage");
    await p.route("**/api/drafts.put", (r) =>
      r.request().postDataJSON().value === null && !retire++
        ? r.abort("connectionreset")
        : r.continue(),
    );
    await input.fill(text);
    await input.press("Enter");
    await ready();
    assert.equal(lookups, 3);
    assert.equal(submits, 1);
    assert.doesNotMatch(await p.innerText("#hubChat"), /1 image sent/);
    assert.equal(await p.locator("#previewTray mm-local-preview").count(), 1);
    assert.equal(await p.locator("#detachImage").isVisible(), false);
    assert.equal(retire, 1);
    await p.reload();
    await ready();
    assert.equal(await input.inputValue(), text);
    await input.press("Enter");
    await ready();
    assert.equal(submits, 1);
    assert.equal(lookups, 4);
    assert.equal(calls.length, 1);
    await p.reload();
    await ready();
    assert.equal(await input.inputValue(), "");
    assert.deepEqual(errors, []);
  },
  undefined,
  "en",
  { semanticMemory: false },
);

// A receipt is a host status. It is never the model's answer, even if it
// belongs to the same project and the owner retyped the same question.
await run(async ({ p, calls, errors }) => {
  const input = p.locator("#hubInput");
  const ready = () => p.locator("#hubInput:not([readonly])").waitFor();
  const text = "Explain the earlier notes";
  const send = async (message) => {
    await input.fill(message);
    await input.press("Enter");
    await ready();
  };
  await p.route("**/api/plan", async route => {
    assert.ok((await route.fetch()).ok());
    await route.abort("connectionreset");
  }, { times: 1 });
  await p.route("**/api/plan.receipt", route => route.abort("connectionreset"), { times: 1 });
  await send(text);
  assert.equal(await input.inputValue(), text);
  await p.click("#homeHistory");
  p.once("dialog", d => d.accept());
  await p.click("#chatNew");
  await p.locator("#chatDialog").waitFor({ state: "hidden" });
  await ready();
  const receipt = p.waitForResponse("**/api/plan.receipt");
  await send(text);
  assert.ok((await receipt).ok());
  assert.equal(calls.length, 1);
  assert.match(await p.innerText("#hubChat"), /original request completed/i);
  assert.doesNotMatch(await p.innerText("#hubChat"), /Checking the original request/);
  await send("Only the new conversation");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].input.conversation, []);

  // An incomplete success response can follow actual provider intake.
  // Another request's receipt cannot settle this one or authorize a retry.
  const later = "What were the checks?";
  let id;
  await p.route("**/api/plan", async route => {
    id = route.request().postDataJSON().requestId;
    assert.ok((await route.fetch()).ok());
    await route.fulfill({ json: {} });
  }, { times: 1 });
  await p.route("**/api/plan.receipt", route => route.fulfill({
    json: { requestId: crypto.randomUUID(), replayed: true, tasks: [], message: "Unrelated reply" },
  }), { times: 1 });
  await send(later);
  assert.equal(await input.inputValue(), later);
  assert.doesNotMatch(await p.innerText("#hubChat"), /Unrelated reply|TypeError|undefined/);
  const retry = p.waitForRequest("**/api/plan.receipt");
  await send(later);
  assert.equal((await retry).postDataJSON().requestId, id);
  assert.equal(calls.length, 3);
  assert.equal(await input.inputValue(), "");
  assert.deepEqual(errors, []);
}, undefined, "en", { semanticMemory: false });

// Preparation, review and launch are separate transitions. A slow draft
// write cannot open two panels or let Enter delegate work to a paid planner.
await run(async ({ p, calls, errors }) => {
  await p.click("#drafts");
  await p.selectOption("#draftDays", "7");
  await p.locator("#draftDays:enabled").waitFor();
  await p.click("#draftClose");
  const input = p.locator("#hubInput");
  const target = p.getByLabel("Target project", { exact: true });
  const start = p.getByRole("button", { name: "Start", exact: true });
  const text = "work: prepare one manual review";
  const release = Promise.withResolvers();
  await p.route("**/api/drafts.put", async route => {
    await release.promise;
    await route.continue();
  }, { times: 1 });
  const saving = p.waitForRequest("**/api/drafts.put");
  await input.fill(text);
  await p.press("#manual", "Enter");
  await saving;
  try {
    assert.ok(await p.isDisabled("#manual"));
    assert.ok(await p.isDisabled("#hubForm .primary"));
    assert.match(await p.innerText("#requestLength"), /Preparing manual/);
    await p.evaluate(() => {
      document.querySelector("#manual").click();
      document.querySelector("#hubForm").requestSubmit();
    });
    await p.selectOption("#project", "bravo");
    assert.ok(await p.isEnabled("#manual"));
    await p.selectOption("#project", "alpha");
    await p.focus("#drafts");
    assert.ok(await p.isDisabled("#manual"));
  } finally {
    release.resolve();
  }
  await target.waitFor();
  assert.ok(await p.evaluate(() => document.activeElement.id === "drafts"));
  await p.press("#manual", "Enter");
  assert.equal(await start.count(), 1);
  assert.ok(await target.evaluate(el => el === document.activeElement));
  for (const [label, invalid, reason] of [
    ["Target project", "123", /lowercase/],
    ["Target project", "new", /reserved/],
    ["Target project", "typo", /existing project/],
    ["Goal", "   ", /Required/],
    ["Constraints", "", /Required/],
  ]) {
    const field = p.getByLabel(label, { exact: true });
    const original = await field.inputValue();
    await field.fill(invalid);
    assert.equal(await field.getAttribute("aria-invalid"), "true");
    assert.ok(await start.isDisabled());
    assert.match(await field.evaluate(el =>
      document.getElementById(el.getAttribute("aria-describedby")).textContent), reason);
    await field.fill(original);
    assert.ok(await start.isEnabled());
  }

  // The real host accepts the launch, but the tab receives an unrelated
  // acknowledgement. Keep the source and retry with the original batch.
  let batch;
  await p.route("**/api/launch", async route => {
    batch = route.request().postDataJSON().batch;
    const result = await (await route.fetch()).json();
    assert.equal(result.results[0].started, true);
    result.results[0].project = "bravo";
    await route.fulfill({ json: result });
  }, { times: 1 });
  await start.click();
  await p.locator("#detail", { hasText: "mismatched" }).waitFor();
  assert.equal(await input.inputValue(), text);
  assert.doesNotMatch(await p.innerText("#hubChat"), /bravo · wk-/);
  await p.keyboard.press("Escape");
  const retry = p.waitForResponse("**/api/launch");
  await start.click();
  const response = await retry;
  assert.equal(response.request().postDataJSON().batch, batch);
  assert.equal((await response.json()).results[0].existing, true);
  await p.getByText(/alpha · wk-.* · Existing/).waitFor();
  assert.equal(await start.count(), 0);
  assert.equal(await input.inputValue(), "");
  assert.equal(await p.locator("#task option").count(), 1);
  await input.fill(text);
  await p.press("#manual", "Enter");
  await target.waitFor();
  assert.ok(await target.evaluate(el => el === document.activeElement));
  assert.equal(calls.length, 0);
  assert.deepEqual(errors, []);
}, undefined, "en", { semanticMemory: false });

// An automatic reply with a different workflow cannot settle this request.
// The same tab can recover the original receipt without paying for a retry.
await run(async ({ p, calls, errors }) => {
  await p.uncheck("#autoFollow");
  await p.locator("#autoStart:enabled").waitFor();
  const lookup = p.waitForRequest("**/api/plan.receipt");
  await p.route("**/api/plan", async route => {
    const result = await (await route.fetch()).json();
    result.launch.results[0].workflowId = "wk-unrelated-0";
    await route.fulfill({ json: result });
  }, { times: 1 });
  const sent = p.waitForRequest("**/api/plan");
  await p.fill("#hubInput", "work: start automatically");
  await p.press("#hubInput", "Enter");
  const { requestId } = (await sent).postDataJSON();
  await p.locator("#hubInput:not([readonly])").waitFor();
  const chat = await p.innerText("#hubChat");
  assert.doesNotMatch(chat, /wk-unrelated/);
  assert.ok(chat.includes("wk-b" + requestId + "-0 · Started"));
  assert.equal((await lookup).postDataJSON().requestId, requestId);
  assert.equal(calls.length, 1);
  assert.deepEqual(errors, []);
}, undefined, "en", { semanticMemory: false });
console.log("PASS manual admission, required fields and batch receipt recovery");
