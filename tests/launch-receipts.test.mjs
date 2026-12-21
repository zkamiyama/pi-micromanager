import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { workspace } from "../studio/workspace.mjs";

test("Home claims an automatic request before planning and replays across restart", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "launch-receipt-"));
  const state = join(root, "state");
  const gate = Promise.withResolvers();
  let calls = 0;
  const open = () =>
    workspace(
      {
        state,
        projects: {},
        newProjectRoot: join(root, "projects"),
        models: [{ provider: "faux", model: "faux-1" }],
        semanticMemory: false,
      },
      () => {},
      async (_, input) => {
        calls++;
        if (input.request === "interrupt") throw Error("Disconnected");
        if (input.request === "question")
          return { message: "Private answer", tasks: [] };
        await gate.promise;
        return {
          message: "Private answer",
          tasks: [
            {
              project: "alpha",
              goal: "Read the file",
              steps: [
                {
                  title: "Review",
                  requirements: "Read",
                  constraints: "Local",
                  nonGoals: "No publishing",
                  criteria: ["Read", "No writes"],
                  after: [],
                },
              ],
            },
          ],
        };
      },
    );
  let w = await open();
  t.after(async () => {
    await w.close();
    rmSync(root, { recursive: true, force: true });
  });
  const requestId = crypto.randomUUID();
  const request = {
    requestId,
    autoStart: true,
    text: "Private request",
    follow: false,
  };
  const ask = (changes) => w.execute("plan", { ...request, ...changes });
  const status = () => w.execute("plan.receipt", { requestId });
  for (const id of [undefined, "", 123, "invalid"])
    await assert.rejects(ask({ requestId: id }), /request ID/);
  assert.deepEqual(await status(), { received: false });
  const first = ask();
  const second = ask();
  const lookup = status();
  for (const change of [
    { text: "other" },
    { autoStart: false },
    { follow: true },
    { current: "other" },
    { context: ["other"] },
    { query: "other" },
    { images: ["other"] },
  ])
    await assert.rejects(ask(change), /different input/);
  gate.resolve();
  const result = await first;
  assert.ok(result.launch.results[0].started);
  assert.deepEqual((await second).launch, result.launch);
  assert.deepEqual((await lookup).launch, result.launch);
  assert.equal(calls, 1);

  const interrupted = { requestId: crypto.randomUUID(), text: "interrupt" };
  const question = { requestId: crypto.randomUUID(), text: "question" };
  await assert.rejects(ask(interrupted), /Disconnected/);
  assert.deepEqual((await ask(question)).tasks, []);
  await w.close();
  const stored = readFileSync(join(state, "batches.sqlite")).toString();
  assert.doesNotMatch(stored, /Private request|Private answer|Disconnected/);
  w = await open();
  const receipt = await ask();
  assert.equal(receipt.replayed, true);
  assert.deepEqual(receipt.launch, result.launch);
  assert.deepEqual(await status(), receipt);
  assert.equal((await ask(question)).replayed, true);
  await assert.rejects(ask(interrupted), /interrupted/);
  await assert.rejects(ask({ routing: "changed" }), /different input/);
  assert.equal((await w.execute("overview", {})).projects[0].tasks.length, 1);
  assert.equal(calls, 3);
});
