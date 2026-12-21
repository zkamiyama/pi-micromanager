import test from "node:test";
import assert from "node:assert/strict";
import { publicTurn, attach } from "../dist/runtime/dialogue.js";

test("Only public dialogue can enter a subsequent Run", () => {
  const content = [
    { type: "text", text: "Public" },
    { type: "thinking", thinking: "Private" },
    { type: "toolCall", arguments: { secret: "private" } },
  ];
  assert.equal(publicTurn({ role: "assistant", content }), "assistant: Public");
  for (const role of ["system", "toolResult"])
    assert.equal(publicTurn({ role, content }), "");
});
test("Context pressure retains recent summaries first and never mutates the live request", () => {
  const context = {
    messages: [
      { role: "system", content: "Current policy" },
      { role: "user", content: "Live" },
    ],
  };
  const history = attach(
    [
      { text: "x".repeat(20000), summary: "latest" },
      { text: "older", summary: "earlier" },
    ],
    8192,
  );
  const result = history(context);
  assert.deepEqual(
    context.messages.map((m) => m.content),
    ["Current policy", "Live"],
  );
  assert.match(result.messages[1].content, /older.*earlier.*latest/s);
  assert.doesNotMatch(result.messages[1].content, /xxx/);
  assert.match(result.messages.at(-1).content, /Live$/);
  const full = { messages: [{ role: "user", content: "x".repeat(8192) }] };
  assert.equal(history(full), full);
});

test("Stable task prefix precedes history, variable SHA and current attempt", () => {
  const goal = "Task: parser\nAcceptance criteria:\n1. parses tab";
  const latest = "\nAttempt: 2\nSHA: current";
  const input = {messages:[{role:"user",content:[{type:"text",text:goal+latest}]}]};
  const history = attach([{text:"reviewed old SHA",summary:"check tabs"}],32768);
  const text = history(input).messages[0].content[0].text;
  assert.ok(text.startsWith(goal));
  assert.match(text,/reviewed old SHA/);
  assert.ok(text.endsWith(latest));
  assert.equal(input.messages[0].content[0].text, goal+latest);
});
