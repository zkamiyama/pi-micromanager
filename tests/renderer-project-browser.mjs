import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { openStudio } from "../studio/server.mjs";

export async function testProjectMedia(browser, dir) {
  const projects = {};
  for (const id of ["alpha", "beta"]) {
    const cwd = (projects[id] = join(dir, id));
    mkdirSync(join(cwd, "artifacts"), { recursive: true });
    const git = (...args) =>
      execFileSync(
        "git",
        [
          "-c",
          "user.name=Test",
          "-c",
          "user.email=fixture@example.invalid",
          ...args,
        ],
        { cwd },
      );
    git("init", "-q");
    // Only the original project has decodable bytes.
    writeFileSync(
      join(cwd, "artifacts", "chart.png"),
      id === "alpha"
        ? Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            "base64",
          )
        : "not a PNG",
    );
    git("add", ".");
    git("commit", "-qm", "chart");
  }
  const app = await openStudio({
    projects,
    state: join(dir, "media-state"),
    models: [{ provider: "faux", model: "faux-1" }],
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 820 } });
  page.setDefaultTimeout(12000);
  const origin = "http://" + app.authority;
  try {
    const endpoint = origin + "/api/project-media";
    const data = { project: "alpha", path: "artifacts/chart.png" };
    assert.equal((await page.request.post(endpoint, { data })).status(), 403);
    for (const invalid of [
      { ...data, project: "other" },
      { ...data, path: "../chart.png" },
    ])
      assert.equal(
        (
          await page.request.post(endpoint, {
            data: invalid,
            headers: { Authorization: "Bearer " + app.secret },
          })
        ).status(),
        404,
      );
    const reads = [];
    page.on("request", (r) => {
      if (r.url() === endpoint) reads.push(r.postDataJSON());
    });
    await page.goto(origin + "/#" + app.secret);
    await page.locator("#hubInput:not([readonly])").waitFor();
    await page.selectOption("#project", "alpha");
    const gate = Promise.withResolvers();
    await page.route("**/api/plan", async (route) => {
      await gate.promise;
      await route.fulfill({
        json: {
          message:
            "![chart](artifacts/chart.png) ![no](../secret.png) ![dup](artifacts/chart.png)",
          tasks: [],
        },
      });
    });
    const sent = page.waitForRequest("**/api/plan");
    await page.fill("#hubInput", "Chart");
    await page.press("#hubInput", "Enter");
    await sent;
    await page.selectOption("#project", "beta");
    gate.resolve();
    const card = page.locator("#hubChat .mm-message").last();
    await card.waitFor({ state: "attached" });
    assert.equal(await card.isVisible(), false);
    await page.selectOption("#project", "alpha");
    await card.getByRole("button", { name: /alpha @ HEAD/ }).waitFor();
    assert.equal(await card.locator("button").count(), 1);
    assert.deepEqual(reads, []);
    await card.getByRole("button").click();
    await card.locator("img").evaluate((img) => img.decode());
    assert.deepEqual(reads, [data]);
    assert.match(
      await card.getByRole("status").innerText(),
      /alpha @ [a-f0-9]{12}/,
    );
    await card.locator("mm-local-preview button").click();
    assert.equal(await card.locator("img").count(), 0);
    assert.ok(await card.getByRole("button").isEnabled());
    console.log(
      "PASS explicit project media, authorization, HEAD and routing across a project switch",
    );
  } finally {
    await page.close();
    await app.close();
  }
}
