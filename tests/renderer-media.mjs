import assert from "node:assert/strict";

// A tenth of a second of silence, 8 kHz mono unsigned PCM.
function wave() {
  const bytes = Buffer.alloc(844, 128);
  bytes.write("RIFF");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(8000, 28);
  bytes.writeUInt16LE(1, 32);
  bytes.writeUInt16LE(8, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(bytes.length - 44, 40);
  return bytes;
}

export async function testMedia(page) {
  const requests = [];
  const track = (request) => {
    if (
      request.url().endsWith("/api/plan") ||
      request.postData()?.includes("PRIVATE-preview") ||
      request.url().startsWith("https://invalid.example/")
    ) {
      requests.push(request.url());
    }
  };
  page.on("request", track);
  const root = page.locator("#previewTray mm-local-preview");
  const input = page.locator("#previewFile");
  const close = async () => {
    await root.getByRole("button").click();
    await root.waitFor({ state: "detached" });
  };
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  const still = {
    name: "PRIVATE-preview-<b>.png",
    mimeType: "image/png",
    buffer: png,
  };
  await input.setInputFiles(still);
  const image = root.locator("img");
  assert.equal(
    await image.evaluate(async (el) => {
      await el.decode();
      return el.naturalWidth;
    }),
    1,
  );
  assert.equal(await root.locator("b").count(), 0);
  assert.equal(await input.inputValue(), "");
  const first = await image.getAttribute("src");
  assert.match(first, /^blob:/);
  await root.evaluate((el) => {
    el.hidden = true;
  });
  await page.waitForFunction(
    () => !document.querySelector("mm-local-preview img").hasAttribute("src"),
  );
  await root.evaluate((el) => {
    el.hidden = false;
  });
  await page.waitForFunction(() =>
    document.querySelector("mm-local-preview img").hasAttribute("src"),
  );
  assert.notEqual(await image.getAttribute("src"), first);
  await close();
  const sound = {
    name: "PRIVATE-preview.wav",
    mimeType: "audio/wav",
    buffer: wave(),
  };
  await input.setInputFiles(sound);
  await page.waitForFunction(
    () => document.querySelector("mm-local-preview audio")?.readyState >= 1,
  );
  assert.equal(
    await root
      .locator("audio")
      .evaluate(
        (el) =>
          el.controls &&
          el.paused &&
          !el.autoplay &&
          el.src.startsWith("blob:"),
      ),
    true,
  );
  const audio = await root.locator("audio").elementHandle();
  await root.evaluate((el) => el.remove());
  assert.equal(await audio.evaluate((el) => el.hasAttribute("src")), false);

  // One black 2x2 VP8 frame. No system codec or FFmpeg needed in CI.
  const clip = {
    name: "PRIVATE-preview.webm",
    mimeType: "video/webm",
    buffer: Buffer.from(
      "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwH/////////EU2bdKtNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIG7TbuMU6uEElTDZ1OsggEI7AEAAAAAAABoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmlSrXsYMPQkBNgIRMYXZmV0GETGF2ZhZUrmvIrgEAAAAAAAA/14EBc8WIAAAAAAAAAAGcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4Q7msoA4JCwgQK6gQKagQJVsIRVuYEBElTDZ6xzc6ljwItjxYgAAAAAAAAAAWfImEWjh0VOQ09ERVJEh4tMYXZjIGxpYnZweB9DtnWn54EAo6KBAACAEAIAnQEqAgACAAvHCIWFiJmEiD+CAAwNYAD+5rUA",
      "base64",
    ),
  };
  await input.setInputFiles(clip);
  await page.waitForFunction(
    () => document.querySelector("mm-local-preview video")?.videoWidth === 2,
  );
  assert.equal(
    await root
      .locator("video")
      .evaluate(
        (el) => el.controls && !el.autoplay && el.paused && el.playsInline,
      ),
    true,
  );
  await close();

  // The clipboard can include a local path or HTML alongside the file data.
  const composer = page.locator("#hubInput");
  await composer.fill("Keep my draft");
  const paste = (files) => composer.evaluate((el, items) => {
    const data = new DataTransfer();
    data.setData("text/plain", "PRIVATE-preview");
    data.setData("text/html", '<img src="https://invalid.example/">');
    for (const { name, mimeType, bytes } of items)
      data.items.add(new File([new Uint8Array(bytes)], name, { type: mimeType }));
    const event = new ClipboardEvent("paste", {
      clipboardData: data, bubbles: true, cancelable: true,
    });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  }, files.map(({ name, mimeType, buffer }) => ({ name, mimeType, bytes: [...buffer] })));
  assert.equal(await paste([]), false);
  assert.equal(await paste([still, sound, clip]), true);
  assert.equal(await composer.inputValue(), "Keep my draft");
  assert.equal(await root.count(), 3);
  await page.waitForFunction(() =>
    document.querySelector("mm-local-preview img")?.naturalWidth === 1 &&
    document.querySelector("mm-local-preview audio")?.readyState >= 1 &&
    document.querySelector("mm-local-preview video")?.videoWidth === 2,
  );
  for (let i = 0; i < 3; i++) await root.first().getByRole("button").click();
  assert.equal(await root.count(), 0);
  await composer.fill("");

  // Invalid bytes must produce a local error, even with a supported MIME type.
  const invalid = Buffer.from(
    "<svg onload=\"fetch('https://invalid.example/')\"></svg>",
  );
  for (const mimeType of ["video/webm", "image/svg+xml", "text/html"]) {
    await input.setInputFiles({
      name: "PRIVATE-preview.mp4",
      mimeType,
      buffer: invalid,
    });
    await root.getByRole("alert").waitFor();
    assert.equal(
      await root.locator("svg,iframe,object,script,img,audio,video").count(),
      0,
    );
    await close();
  }
  page.off("request", track);
  assert.deepEqual(requests, []);
  console.log(
    "PASS browser-only local media, source disposal and format errors",
  );
}
