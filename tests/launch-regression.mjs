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
