import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";
import { definition } from "../studio/workspace.mjs";
import { newWorkflow } from "../dist/core/workflow.js";

export const observed = { projects: [], keyboard: [], replies: [], resets: [] };

// Count real submit/click events at the UI boundary. Intercept these probes
// before network dispatch, then exercise the normal send paths below.
async function keyboard(input) {
  const results = await input.evaluate((el) => {
    const target = el.form ?? el.closest(".reply").querySelector(".primary");
    const event = el.form ? "submit" : "click";
    let calls = 0;
    const intercept = (e) => {
      calls++;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    target.addEventListener(event, intercept, true);
    try {
      return Array.from({ length: 16 }, (_, i) => {
        const press = new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
          shiftKey: !!(i & 8),
          isComposing: !!(i & 4),
          keyCode: i & 2 ? 229 : 13,
          repeat: !!(i & 1),
        });
        calls = 0;
        el.dispatchEvent(press);
        if (calls > 1) throw Error("Repeated activation");
        return calls === 1;
      });
    } finally {
      target.removeEventListener(event, intercept, true);
    }
  });
  observed.keyboard.push(results);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(results[0], true);
}

async function history(p) {
  const lag = Promise.withResolvers();
  let count = 0;
  await p.route("**/api/home.history", async (route) => {
    const first = ++count === 1;
    if (first) await lag.promise;
    await route.fulfill({ json: {
      turns: [{ role: "user", text: first ? "obsolete" : "current" }],
    } });
  });
  // Keep the first click's promise so the test can wait for the stale handler.
  const asked = p.waitForRequest("**/api/home.history");
  await p.evaluate(() => { window.oldHistory = document.getElementById("homeHistory").onclick(); });
  await asked;
  await p.click("#chatClose");
  await p.click("#homeHistory");
  await p.getByText("current", { exact: true }).waitFor();
  lag.resolve();
  await p.evaluate(() => window.oldHistory);
  observed.history = await p.locator("#chatTurns p").allInnerTexts();
  assert.deepEqual(observed.history, ["current"]);

  await p.route("**/api/home.new", (route) =>
    route.fulfill({ status: 503, json: { error: "Try again" } }), { times: 1 });
  const start = async () => {
    p.once("dialog", d => d.accept());
    await p.click("#chatNew");
  };
  await start();
  await p.getByText("Try again", { exact: true }).waitFor();
  assert.ok(await p.isEnabled("#chatNew"));
  await start();
  await p.locator("#chatDialog").waitFor({ state: "hidden" });
}

async function resetAcrossVisits(p) {
  const input = p.locator("#hubInput");
  const fresh = p.locator("#chatNew");
  const close = () => p.click("#chatClose");
  const capture = async () => {
    const open = await p.isVisible("#chatDialog");
    observed.resets.push({
      project: await p.inputValue("#project"),
      draft: await input.inputValue(),
      editable: await input.isEditable(),
      sendEnabled: await p.isEnabled("#hubForm .primary"),
      resetEnabled: open && await fresh.isEnabled(),
      preferencesEnabled: await p.isEnabled("#autoStart"),
    });
  };
  const text = "Private follow-up for the new conversation";
  await input.fill(text);
  for (const fail of [true, false]) {
    const gate = Promise.withResolvers();
    await p.route("**/api/home.new", async (route) => {
      await gate.promise;
      if (fail) await route.fulfill({ status: 503, json: { error: "Reset offline" } });
      else await route.continue();
    }, { times: 1 });
    await p.click("#homeHistory");
    const asked = p.waitForRequest("**/api/home.new");
    p.once("dialog", d => d.accept());
    await fresh.click();
    await asked;
    try {
      await close();
      await capture();
      await p.selectOption("#project", "bravo");
      await capture();
      await p.selectOption("#project", "alpha");
      await p.click("#homeHistory");
      await capture();
      assert.ok(await fresh.isDisabled(), "Reopening history unlocked another reset");
      assert.ok(await p.isDisabled("#hubForm .primary"), "A send could reach the old thread");
      assert.match(await p.innerText("#chatError"), /Starting a new chat/);
    } finally {
      gate.resolve();
    }
    if (fail) {
      await p.getByText("Reset offline", { exact: true }).waitFor();
      await capture();
      await close();
    } else {
      await p.locator("#chatDialog").waitFor({ state: "hidden" });
      await p.locator("#hubInput:not([readonly])").waitFor();
      await capture();
    }
    assert.equal(await input.inputValue(), text);
    assert.ok(await input.isEditable());
  }
}

async function projects(p) {
  const input = p.locator("#hubInput");
  const calls = [];
  const gates = Array.from({ length: 3 }, () => Promise.withResolvers());
  await p.route("**/api/plan", async (route) => {
    const { current, text } = route.request().postDataJSON();
    const index = calls.length;
    calls.push([current, text]);
    await gates[index]?.promise;
    if (!index)
      return route.fulfill({ status: 503, json: { error: "Offline in alpha" } });
    await route.fulfill({ json: { message: "Answer in " + current, tasks: [] } });
  });
  const capture = async () => {
    const project = await p.inputValue("#project");
    const preferencesEnabled = await p.isEnabled("#autoStart");
    assert.equal(await p.isEnabled("#autoFollow"), preferencesEnabled);
    observed.projects.push({
      project,
      draft: await input.inputValue(),
      editable: await input.isEditable(),
      sendEnabled: await p.isEnabled("#hubForm .primary"),
      preferencesEnabled,
      requests: calls.filter(([key]) => key === project).length,
    });
  };
  const send = async () => {
    const request = p.waitForRequest("**/api/plan");
    if (!calls.length) {
      const button = p.locator("#hubForm .primary");
      await button.focus();
      await button.press("Enter");
      assert.ok(await input.evaluate(el => el === document.activeElement),
        "Disabling Send left the user without keyboard focus");
    } else await input.press("Enter");
    await request;
    await capture();
  };
  await p.uncheck("#autoStart");
  await p.locator("#autoStart:enabled").waitFor();
  await input.fill("変換");
  await keyboard(input);
  await input.press("Shift+Enter");
  assert.equal(await input.inputValue(), "変換\n");
  try {
    await send();
    await p.selectOption("#project", "bravo");
    assert.ok(await input.isEditable());
    await input.fill("Second");
    await capture();
    await send();
    await p.selectOption("#project", "alpha");
    assert.ok(await p.isDisabled("#hubForm .primary"));
    await input.press("Enter");
    await capture();
    await p.selectOption("#project", "bravo");
    gates[0].resolve();
    await p.getByText("Offline in alpha", { exact: true }).waitFor({ state: "attached" });
    assert.doesNotMatch(await p.innerText("#hubChat"), /Offline in alpha/);
    await capture();
    await p.selectOption("#project", "alpha");
    await p.getByText("Offline in alpha", { exact: true }).waitFor();
    await capture();
    await send();
    await p.selectOption("#project", "bravo");
    gates[1].resolve();
    await p.getByText("Answer in bravo", { exact: true }).waitFor();
    await input.fill("Follow up");
    await capture();
    gates[2].resolve();
    await p.locator("#autoStart:enabled").waitFor();
    await capture();
    assert.equal(await input.inputValue(), "Follow up");
    assert.ok(await input.evaluate(el => el === document.activeElement));
    assert.doesNotMatch(await p.innerText("#hubChat"), /Answer in alpha/);
    await p.selectOption("#project", "alpha");
    await p.getByText("Answer in alpha", { exact: true }).waitFor();
    await capture();
    assert.deepEqual(calls, [["alpha", "変換\n"], ["bravo", "Second"], ["alpha", "変換\n"]]);
  } finally {
    for (const gate of gates) gate.resolve();
  }
}

async function replies(p) {
  const workflow = newWorkflow(definition("Formatting", [{
    title: "Date format", requirements: "Check timestamps", constraints: "Local",
    nonGoals: "Release", criteria: ["Dates", "Hours"], after: [],
  }], "wk-format"), "now");
  const post = {
    id: "first", inputId: "request-1", kind: "clarification", taskId: "step-1",
    planner: "faux", title: "Date format", previousAnswer: "UTC", question: "Which time zone?",
    options: [{ id: "clarify", label: "Answer this step" }],
  };
  let reconciling = false;
  const history = [];
  await p.route("**/api/overview", async (route) => {
    const json = await (await route.fetch()).json();
    json.projects.find(x => x.id === "alpha").tasks = [{
      workflow, history: [], approvals: [], runs: [],
      home: { posts: reconciling ? [] : [post], reconciling, history, goal: "Formatting" },
    }];
    await route.fulfill({ json });
  });
  const refresh = () => p.evaluate(() => window.refresh());
  await refresh();
  const clarify = p.getByLabel(/^Clarify /);
  await clarify.fill("Japan time");
  const previous = p.getByRole("button", { name: "Review previous answer", exact: true });
  await previous.click();
  assert.equal(await clarify.inputValue(), "Japan time");
  assert.match(await p.innerText("#detail"), /UTC/);
  await p.keyboard.press("Escape");
  assert.equal(await clarify.inputValue(), "Japan time");
  await previous.click();
  await p.click("#actions button");
  assert.equal(await clarify.inputValue(), "UTC");

  const mock = async (message, whileWaiting) => {
    const gate = Promise.withResolvers();
    await p.route("**/api/home.ask", async (route) => {
      await gate.promise;
      await route.fulfill({ json: { message, recommend: "none" } });
    }, { times: 1 });
    const sent = p.waitForRequest("**/api/home.ask");
    const button = await p.locator(".reply .primary").elementHandle();
    await reply.press("Enter");
    try {
      const request = (await sent).postDataJSON();
      assert.equal(request.id, post.id);
      assert.equal(request.text, await reply.inputValue());
      assert.equal(request.choice, undefined);
      await whileWaiting();
    } finally {
      gate.resolve();
    }
    await p.waitForFunction(b => !b.disabled, button);
  };
  await p.getByRole("button", { name: "Ask Planner", exact: true }).click();
  const reply = p.locator(".reply textarea");
  const text = "What are the tradeoffs?";
  await reply.fill(text);
  await keyboard(reply);
  await mock("First answer", async () => {
    await reply.fill("");
    await reply.fill(text);
  });
  observed.replies.push(await reply.inputValue());

  // During report reconciliation the same editor can be detached briefly.
  await mock("Second answer", async () => {
    reconciling = true;
    await refresh();
    assert.equal(await reply.count(), 0);
  });
  reconciling = false;
  post.id = "rotated";
  await refresh();
  assert.match(await p.innerText(".reply"), /Second answer/);
  observed.replies.push(await reply.inputValue());
  assert.deepEqual(observed.replies, [text, ""]);
  // Naming an option in discussion must not submit the separate clarification.
  await reply.fill("Answer this step");
  await mock("Discussion only", async () => {
    assert.ok(await p.isHidden("#title"));
    assert.equal(await clarify.inputValue(), "UTC");
  });
  await p.getByRole("button", { name: "Close reply", exact: true }).press("Enter");
  const opener = p.getByRole("button", { name: "Ask Planner", exact: true });
  assert.ok(await opener.evaluate(el => el === document.activeElement));

  // Confirming a card never consumes the main composer, even if the draft
  // matches the action, changes during delivery or belongs to another project.
  Object.assign(post, {
    id: "paused", kind: "paused", question: "Resume this workflow?",
    options: [{ id: "resume", label: "Resume scheduling" }],
  });
  await refresh();
  for (const edited of [false, true]) {
    const gate = Promise.withResolvers();
    const subject = "Confirmed " + post.id;
    await p.route("**/api/home.decide", async (route) => {
      await gate.promise;
      history.push({ id: post.id, at: 1, subject });
      post.id += "-later";
      await route.fulfill({ json: { recorded: true } });
    }, { times: 1 });
    await p.fill("#hubInput", "resume");
    await p.locator("#hubChat").getByRole("button", { name: "Resume scheduling", exact: true }).click();
    const sent = p.waitForRequest("**/api/home.decide");
    await p.click("#actions button");
    try {
      assert.deepEqual((await sent).postDataJSON(), {
        project: "alpha", workflowId: "wk-format", id: post.id, choice: "resume",
      });
      if (edited) await p.fill("#hubInput", "Another thought");
      else await p.selectOption("#project", "bravo");
    } finally {
      gate.resolve();
    }
    await p.getByText(subject, { exact: true }).waitFor();
    if (!edited) {
      assert.equal(await p.inputValue("#hubInput"), "Follow up");
      await p.selectOption("#project", "alpha");
    }
    assert.equal(await p.inputValue("#hubInput"), edited ? "Another thought" : "resume");
  }

  // Discuss a candidate by ID with a selection reason already drafted.
  // Only clicking its option can request a preview, still subject to host review.
  const candidate = "step-1-alt-2", reason = "Uses the project time zone";
  Object.assign(post, {
    id: "comparison", kind: "compare", question: "Which implementation?",
    candidates: [{ id: candidate, status: "passed", approach: "Project default" }],
    options: [{ id: "select/" + candidate, label: "Choose " + candidate }],
  });
  await refresh();
  const previews = [];
  await p.route("**/api/home.preview", route => {
    previews.push(route.request().postDataJSON());
    return route.fulfill({ status: 409, json: { error: "Stale comparison" } });
  });
  const selection = p.getByLabel("Why choose this implementation?");
  await selection.fill(reason);
  await opener.click();
  await reply.fill(candidate);
  await mock("Compare time zones", async () => {
    assert.deepEqual(previews, []);
    assert.equal(await selection.inputValue(), reason);
  });
  await p.getByRole("button", { name: "Choose " + candidate }).click();
  await p.locator("#detail").getByText("Stale comparison").waitFor();
  assert.deepEqual(previews, [{
    project: "alpha", workflowId: "wk-format", id: post.id, choice: "select/" + candidate, reason,
  }]);
  await p.keyboard.press("Escape");
}

await run(async ({ p, errors }) => {
  p.setDefaultTimeout(15000);
  await history(p);
  await resetAcrossVisits(p);
  await projects(p);
  await replies(p);
  assert.equal(await p.getByRole("log", { name: "Home conversation" }).count(), 1);
  assert.deepEqual(errors, []);
});
console.log("PASS scoped Home turns, history, composition and late replies");
