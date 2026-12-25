import assert from "node:assert/strict";

export async function testMarkdown(page) {
  const calls = [];
  const observe = (request) => calls.push(request.url());
  page.on("request", observe);
  const reply = [
    "**Answer**",
    "",
    "| Name | Count |",
    "| --- | ---: |",
    "| Complete | 3 |",
    "",
    "[Docs](https://example.org/) [bad](javascript:alert(1))",
    '<button data-action="toggleRun()">Fake</button>',
    "![ignored](https://example.org/tracker.png)",
    "",
    "```mermaid",
    "graph LR",
    " A-->B",
    "```",
    "```mermaid",
    "graph TD",
    " A-->C",
  ].join("\n");
  await page.route(
    "**/api/plan",
    (route) => route.fulfill({ json: { message: reply, tasks: [] } }),
    { times: 1 },
  );
  await page.fill("#hubInput", "Read the report");
  await page.press("#hubInput", "Enter");
  const root = page.locator("#hubChat .mm-message").last();
  await root.locator("strong").waitFor();
  assert.equal(await root.locator("table td").last().innerText(), "3");
  assert.equal(await root.locator("a[href]").count(), 1);
  assert.equal(
    await root.locator("a[href]").getAttribute("rel"),
    "noopener noreferrer",
  );
  assert.equal(
    await root.locator("img,iframe,script,[data-action]").count(),
    0,
  );
  assert.equal(await root.locator("button").count(), 1);
  assert.equal(
    calls.some((url) => url.endsWith("/diagram.js")),
    false,
  );
  await root.locator("button").click();
  const frame = root.locator("iframe");
  await frame.contentFrame().locator("svg").first().waitFor({ timeout: 15000 });
  assert.equal(await frame.getAttribute("sandbox"), "allow-scripts");
  await root.locator("button").click();
  assert.equal(await root.locator("iframe").count(), 0);
  assert.equal(await root.locator("pre:visible").count(), 2);
  page.off("request", observe);
  assert(!calls.some((url) => url.startsWith("https://example.org/")));
  await page.reload();
  await page.getByText("planner-test", { exact: true }).waitFor();
  console.log(
    "PASS Home Markdown, table, inert markup, sandboxed diagram and raw fallback",
  );
}
