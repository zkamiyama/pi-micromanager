import assert from "node:assert/strict";
import { run } from "./helpers/review-browser.mjs";

await run(
  async ({ p, browser, calls, errors }) => {
    const input = p.locator("#hubInput");
    await p.uncheck("#autoStart");
    await browser.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: new URL(p.url()).origin,
    });
    const requests = [];
    p.on("request", (r) => {
      if (r.url().endsWith("/api/plan")) requests.push(r.postDataJSON());
    });
    const paste = async (text) => {
      await input.fill("");
      await p.evaluate((t) => navigator.clipboard.writeText(t), text);
      await p.keyboard.press("Control+v");
      await p.waitForFunction(
        () => document.getElementById("hubInput").value.length,
      );
      assert.equal(await input.inputValue(), text);
    };
    const send = async () => {
      const response = p.waitForResponse("**/api/plan");
      await input.press("Enter");
      const r = await response;
      assert.equal(r.status(), 200, await r.text());
      await p.waitForSelector("#hubInput:not([readonly])");
      return r.request().postDataJSON();
    };

    // The former maxlength silently dropped the entire final instruction.
    const original =
      "テストを追加して。" +
      "あ".repeat(991) +
      "ただし、私の確認まで実行しないで。";
    assert.equal(original.length, 1017);
    await paste(original);
    assert.equal((await send()).text, original);
    assert.equal(calls.at(-1).input.request, original);

    const limit = "  " + "あ".repeat(2996) + "🍣";
    await paste(limit + "。");
    assert.match(await p.innerText("#requestLength"), /3001\/3000/);
    assert.equal(await input.getAttribute("aria-invalid"), "true");
    assert.equal(await p.isDisabled("#hubForm .primary"), true);
    assert.equal(await p.isDisabled("#manual"), true);
    await input.press("Enter");
    assert.equal(await input.inputValue(), limit + "。");
    await input.press("Backspace");
    assert.equal(await p.isEnabled("#hubForm .primary"), true);
    assert.equal((await send()).text, limit);
    assert.equal(calls.at(-1).input.request, limit);
    assert.equal(calls.at(-1).input.conversation[0], original);
    assert.equal(requests.length, 2);
    assert.equal(await p.isEnabled("#manual"), true);
    // A real clipboard image starts outside the conversation and stays local
    // until the owner chooses exactly which file to share with Home.
    const bodies = [];
    p.on("request", (r) => {
      if (r.method() === "POST") bodies.push(r.postData() ?? "");
    });
    await input.focus();
    await p.evaluate(async () => {
      // Exceed the normal JSON body limit with a genuine encoded image.
      const canvas = document.createElement("canvas");
      canvas.width = 400;
      canvas.height = 240;
      const ctx = canvas.getContext("2d");
      const pixels = ctx.createImageData(canvas.width, canvas.height);
      for (let i = 0; i < pixels.data.length; i += 65536)
        crypto.getRandomValues(pixels.data.subarray(i, i + 65536));
      ctx.putImageData(pixels, 0, 0);
      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": blob }),
      ]);
    });
    await p.keyboard.press("Control+v");
    const attach = p.locator("#previewTray .attachImage");
    await attach.waitFor();
    assert.match(await attach.innerText(), /faux\/faux-1/);
    assert.match(await p.innerText("#imageSummary"), /モデルには見えません/);
    assert.equal(await p.locator("#hubChat mm-local-preview").count(), 0);
    await input.fill("今の画像を説明して");
    assert.equal((await send()).images, undefined);
    assert.equal(calls.at(-1).images, undefined);

    await attach.click();
    assert.match(await p.innerText("#imageSummary"), /image.png.*faux\/faux-1/);
    assert.equal(await p.isDisabled("#manual"), true);
    await p.press("#detachImage", "Enter");
    assert.equal(await input.evaluate(el => el === document.activeElement), true);
    assert.match(await p.innerText("#imageSummary"), /モデルには見えません/);
    await attach.click();
    await input.fill("添付画像を説明して");
    assert.ok(!bodies.some((body) => body.includes("iVBORw0KGgo")));
    const sent = await send();
    assert.equal(sent.images.length, 1);
    assert.deepEqual(Object.keys(sent.images[0]).sort(), [
      "data",
      "mimeType",
      "type",
    ]);
    assert.equal(sent.images[0].mimeType, "image/png");
    assert.ok(sent.images[0].data.length > 256000);
    assert.match(sent.images[0].data, /^iVBORw0KGgo/);
    assert.deepEqual(calls.at(-1).images, sent.images);
    assert.equal(await p.isVisible("#imageStatus"), false);
    await input.fill("続けて");
    assert.equal((await send()).images, undefined);
    assert.equal(calls.at(-1).images, undefined);
    assert.equal(
      bodies.filter((s) => s.includes(sent.images[0].data)).length,
      1,
    );
    assert.ok(!bodies.some((s) => s.includes("image.png")));

    const file = {
      name: "local-only.png",
      mimeType: "image/png",
      buffer: Buffer.from(sent.images[0].data, "base64"),
    };
    await p.setInputFiles("#previewFile", file);
    const preview = p.locator("#previewTray mm-local-preview");
    await preview.getByRole("button").press("Enter");
    assert.equal(await input.evaluate(el => el === document.activeElement), true);
    await p.setInputFiles("#previewFile", file);
    await attach.click();
    assert.match(await p.innerText("#imageSummary"), /local-only.png/);
    await p.selectOption("#project", "bravo");
    await p.waitForSelector("#imageStatus", { state: "hidden" });
    await input.fill("別のプロジェクト");
    assert.equal((await send()).images, undefined);
    assert.equal(calls.at(-1).images, undefined);
    assert.deepEqual(errors, []);
  },
  undefined,
  "ja",
);
console.log(
  "PASS Home clipboard, request limits and explicit image attachments",
);
