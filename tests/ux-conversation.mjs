import { run } from "./helpers/review-browser.mjs";
import assert from "node:assert/strict";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxProvider,
  fauxAssistantMessage,
} from "@earendil-works/pi-ai/providers/faux";
await run(
  async ({ p, errors }) => {
    const models = createModels(),
      faux = fauxProvider({ tokensPerSecond: 100000 });
    models.setProvider(faux.provider);
    ModelRuntime.create = async () => models;
    const seen = [];
    faux.setResponses(
      ["answer-A", "answer-B", "answer-C", "answer-D"].map(
        (message) => (ctx) => {
          seen.push(ctx.messages);
          return fauxAssistantMessage(JSON.stringify({ message, tasks: [] }));
        },
      ),
    );
    const ready = () => p.locator("#hubInput:not([readonly])").waitFor();
    const send = async (text) => {
      await p.fill("#hubInput", text);
      const r = p.waitForResponse("**/api/plan");
      await p.press("#hubInput", "Enter");
      const response = await r;
      const data = await response.json();
      assert.ok(response.ok(), JSON.stringify(data));
      await ready();
      return data;
    };
    await p.uncheck("#autoStart");
    await p.locator("#autoStart:enabled").waitFor();
    await p.click("#findEvidence");
    const search = p.getByLabel("Search terms");
    await search.fill("w".repeat(121));
    await search.press("Enter");
    assert.equal((await search.inputValue()).length, 121);
    assert.equal(await search.getAttribute("aria-invalid"), "true");
    assert.match(await p.innerText("#auditBody"), /120 characters/);
    await p.click("#auditClose");
    const note = "北極星の位置は右上";
    const text =
      "説明用の文章です。".repeat(115) + "\n北極星の表示を確認してください";
    await p.fill("#hubInput", text);
    await p.click("#memory");
    await p.fill("#memoryText", note);
    await p.click("#memorySave");
    await p.locator("#memoryList article", { hasText: note }).waitFor();
    await p.click("#memoryPreviewLabel");
    await p.click("#previewHome");
    assert.equal(await p.inputValue("#memoryQuery"), text);
    await p.click("#memoryCheck");
    await p.locator("#memoryMatches", { hasText: note }).waitFor();
    await p.fill("#memoryQuery", "a".repeat(3001));
    assert.equal((await p.inputValue("#memoryQuery")).length, 3001);
    assert(await p.isDisabled("#memoryCheck"));
    await p.click("#memoryClose");
    assert.equal(await p.inputValue("#hubInput"), text);
    const marker = text;
    await send(marker);
    assert.ok(JSON.stringify(seen[0]).includes(note));
    assert.ok((await p.innerText("#hubChat")).includes("北極星の表示"));
    await p.reload();
    await ready();
    assert.equal(await p.innerText("#homeHistory"), "Using chat history");
    const prior = await p.evaluate(
      async () => (await window.api("overview")).profiles.alpha.routing,
    );
    await p.click("#homeHistory");
    await p.locator("#chatTurns").getByText(marker, { exact: true }).waitFor();
    await p
      .locator("#chatTurns")
      .getByText("answer-A", { exact: true })
      .waitFor();
    assert.doesNotMatch(
      await p.innerText("#chatTurns"),
      /instructions|scheduling|provider|capabilities/,
    );
    await p.click("#chatClose");
    await send("Next task");
    assert.ok(JSON.stringify(seen.at(-1)).includes("北極星の表示"));
    await p.selectOption("#project", "bravo");
    await send("Another project");
    assert.ok(!JSON.stringify(seen.at(-1)).includes("北極星の表示"));
    await p.selectOption("#project", "alpha");
    await p.click("#homeHistory");
    p.once("dialog", (d) => d.accept());
    await p.click("#chatNew");
    await p.locator("#chatDialog").waitFor({ state: "hidden" });
    await p.reload();
    await ready();
    assert.equal(await p.innerText("#homeHistory"), "Chat history");
    const stale = await p.evaluate(async (routing) => {
      try {
        await window.api("plan", { current: "alpha", text: "old", routing });
      } catch (e) {
        return e.message;
      }
    }, prior);
    assert.match(stale, /changed/);
    await send("New thread");
    assert.ok(!JSON.stringify(seen.at(-1)).includes("北極星の表示"));
    assert.equal(seen.length, 4);
    assert.deepEqual(errors, []);
  },
  undefined,
  "en",
  { semanticMemory: false },
);
console.log("PASS Home history across reloads, reset isolation, complete memory previews and evidence length");
