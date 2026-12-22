import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";
import { buildJobPrompt } from "../dist/automation/engine.js";

const approaches = [
  "線形探索で一致を確認する",
  "ハッシュマップで一致を確認する",
];
await run(async ({ p, errors, restart, newPage }) => {
  p.setDefaultTimeout(14000);
  await p.uncheck("#autoFollow");
  await p.fill("#hubInput", "work ファイル内の一致を調べる");
  await p.press("#hubInput", "Enter");
  const permit = p
    .getByRole("button", { name: "Allow attempt", exact: true })
    .first();
  await permit.waitFor();
  const read = () =>
    p.evaluate(async () => (await window.api("overview")).projects[0].tasks[0]);
  const initial = await read();
  const wf = initial.workflow;
  const scope = { project: "alpha", workflowId: wf.definition.id };
  const call = (op, body = {}) =>
    p.evaluate(
      ([op, body]) => window.api(op, body),
      [op, { ...scope, ...body }],
    );
  await call("auto.pause");
  const info = await call("dag.info");
  const { ticket } = await call("dag.preview", {
    ...info,
    change: {
      kind: "compare",
      target: "step-1",
      reason: "Compare two options",
      approaches,
    },
  });
  await call("dag.apply", { ticket });
  await call("auto.start");
  await p.waitForFunction(async () => {
    const t = (await window.api("overview")).projects[0].tasks[0];
    return (
      t.enabled && t.home.posts[0]?.approval && t.workflow.contests?.length
    );
  });
  await p.evaluate(() => window.refresh());
  await permit.click();
  const details = await p.innerText("#detail");
  const after = await read();
  const target = after.home.posts[0].taskId;
  const approach = after.workflow.contests[0].candidates.find(
    (c) => c.id === target,
  ).approach;
  const prompt = buildJobPrompt(
    after.workflow,
    after.workflow.tasks[target],
    "implementation",
  );
  assert(prompt.includes(approach));
  assert(details.includes(approach));
  await p.keyboard.press("Escape");
  await p
    .locator("#hubChat")
    .getByRole("button", { name: "Decline", exact: true })
    .first()
    .click();
  await p
    .locator("#actions")
    .getByRole("button", { name: "Decline", exact: true })
    .click();
  await p
    .locator("#hubChat")
    .getByRole("button", { name: "Review plan", exact: true })
    .waitFor();
  await restart();
  p = await newPage();
  await p
    .locator("#hubChat")
    .getByRole("button", { name: "Review plan", exact: true })
    .click();
  await p
    .locator("#auditBody")
    .getByText("Protected comparison candidate", { exact: false })
    .first()
    .waitFor();
  const t = await read(),
    locked = await call("dag.info");
  assert.equal(t.declinedStep, target);
  assert(locked.tasks.every((x) => x.blocked));
  assert(!t.enabled && !t.runs.length);
  await assert.rejects(
    call("dag.preview", {
      ...locked,
      change: {
        kind: "revise",
        reason: "Remove a declined option",
        add: [],
        remove: [target],
        rewire: [],
      },
    }),
    /protected/,
  );
  await assert.rejects(
    call("dag.preview", {
      ...locked,
      change: {
        kind: "adopt",
        reason: "Choose the other option",
        target: "step-1",
        winner: locked.tasks.find((t) => t.id !== target).id,
      },
    }),
    /Wait for all reviews/,
  );
  const button = (name) =>
    p.locator("#auditBody").getByRole("button", { name, exact: true });
  await button("Preview cancellation of step-1").click();
  await p
    .locator("#auditBody .reviewBar")
    .getByText(/will remain paused/)
    .waitFor();
  await button("Apply changes").click();
  await button("Review DAG").waitFor();
  const restored = await read();
  assert.equal(restored.enabled, false);
  assert.equal(restored.runs.length, 0);
  assert(!restored.declinedStep);
  assert.deepEqual(Object.keys(restored.workflow.tasks), ["step-1"]);
  assert.deepEqual(restored.workflow.contests, []);
  assert.equal(restored.workflow.tasks["step-1"].attempts, 0);
  assert.equal(
    restored.workflow.tasks["step-1"].spec.description,
    wf.tasks["step-1"].spec.description,
  );
  await call("auto.start", { expectedGeneration: restored.generation });
  await p.waitForFunction(async () => {
    const t = (await window.api("overview")).projects[0].tasks[0];
    return t.enabled && t.home.posts.some((p) => p.approval);
  });
  const resumed = await read();
  const permission = resumed.home.posts.find((p) => p.approval);
  assert.equal(resumed.runs.length, 0);
  assert.notEqual(permission.approval.id, after.home.posts[0].approval.id);
  assert.deepEqual(errors, []);
});
