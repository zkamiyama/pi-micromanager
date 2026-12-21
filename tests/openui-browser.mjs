import assert from "node:assert/strict";
import { join } from "node:path";
import { openStudio } from "../studio/server.mjs";

const views = [
  "ProjectOverview",
  "DAGProgress",
  "QCComparison",
  "AgentActivity",
  "CostSummary",
  "ArtifactGallery",
];
const fence = (code) => ["```openui", code, "```"].join("\n");

function overviewProjects() {
  const spec = { id: "step-1", title: "Review parser", kind: "implementation" };
  const task = {
    workflow: {
      definition: { id: "wk-parser", title: "Parser rollout", tasks: [spec] },
      tasks: { [spec.id]: { spec, status: "running", attempts: 1 } },
    },
    runs: [{ taskId: spec.id, seat: "implementer", phase: "running" }],
    status: "Running",
    approvals: [],
  };
  return [
    { id: "alpha", tasks: [task] },
    { id: "beta", tasks: [] },
  ];
}

export async function testOpenUI(browser, dir) {
  const app = await openStudio({
    projects: {},
    newProjectRoot: join(dir, "openui-projects"),
    state: join(dir, "openui-state"),
    models: [{ provider: "faux", model: "faux-1" }],
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 820 } });
  const origin = "http://" + app.authority;
  const gate = Promise.withResolvers();
  const plans = [],
    usage = [],
    media = [],
    unexpected = [];
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.setDefaultTimeout(12000);
  let message =
    "**Status update**\n\n" +
    fence(
      'root = Home([ProjectOverview(), DAGProgress(), QCComparison(), AgentActivity(), CostSummary(), ArtifactGallery(["artifacts/clip.webm"])])',
    );
  try {
    await page.route("**/*", async (route) => {
      const request = route.request(),
        { origin: target, pathname } = new URL(request.url());
      if (target !== origin) {
        unexpected.push(target);
        return route.abort();
      }
      if (pathname === "/api/overview") {
        const json = await (await route.fetch()).json();
        json.projects = overviewProjects();
        return route.fulfill({ json });
      }
      if (pathname === "/api/plan") {
        plans.push(request.postDataJSON().current);
        await gate.promise;
        return route.fulfill({ json: { message, tasks: [] } });
      }
      if (pathname === "/api/home.usage") {
        usage.push(request.postDataJSON());
        return route.fulfill({
          json: {
            rows: [
              {
                provider: "fixture",
                model: "unpriced-model",
                requests: 1,
                measured: 1,
                priced: 0,
                input: 32,
                output: 7,
                cacheRead: 0,
                cacheWrite: 0,
                estimatedUsd: null,
              },
            ],
          },
        });
      }
      if (pathname === "/api/project-media") {
        media.push(request.postDataJSON());
        return route.fulfill({ status: 404 });
      }
      if (
        pathname.startsWith("/api/") &&
        ![
          "/api/drafts.list",
          "/api/launch.preferences",
          "/api/drafts.put",
          "/api/diagnostics.event",
        ].includes(pathname)
      ) {
        unexpected.push(pathname);
        return route.abort();
      }
      return route.continue();
    });
    await page.goto(origin + "/#" + app.secret);
    const composer = page.locator("#hubInput:not([readonly])");
    await composer.waitFor();
    const toggle = page.locator("#homeOverview");
    await toggle.click();
    const overview = page.locator('[data-openui="ProjectOverview"]');
    await overview.waitFor();
    assert.match(await overview.innerText(), /alpha/);
    assert.match(await overview.innerText(), /beta/);
    await toggle.click();
    await overview.waitFor({ state: "hidden" });
    assert.deepEqual(plans, []);

    // Hold a response across a switch. Every project-specific control must
    // continue to use the original request's project.
    assert.equal(await page.inputValue("#project"), "alpha");
    const sent = page.waitForRequest("**/api/plan");
    await composer.fill("What is running?");
    await composer.press("Enter");
    await sent;
    await page.selectOption("#project", "beta");
    gate.resolve();
    const card = page
      .locator("#hubChat .mm-message")
      .filter({ hasText: "Status update" });
    await card.waitFor({ state: "attached" });
    assert.equal(await card.isVisible(), false);
    await page.selectOption("#project", "alpha");
    assert.ok(await composer.isVisible(), "Changing the chat scope must keep Home open");
    await card.getByText("Status update", { exact: true }).waitFor();
    const view = (name) => card.locator('[data-openui="' + name + '"]');
    for (const name of views) await view(name).waitFor({ state: "attached" });
    assert.match(await view("ProjectOverview").textContent(), /beta/);
    assert.match(
      await view("DAGProgress").textContent(),
      /Parser rollout|wk-parser/,
    );
    assert.doesNotMatch(await view("DAGProgress").textContent(), /beta/);
    assert.deepEqual(plans, ["alpha"]);
    assert.deepEqual(usage, []);
    assert.deepEqual(media, []);
    const switches = card.locator(".mm-switch button");
    assert.equal(await switches.count(), 6);
    assert.equal(await card.locator("[data-openui]:visible").count(), 1);
    for (const [index, name] of views.entries()) {
      await switches.nth(index).click();
      assert.ok(await view(name).isVisible());
      assert.equal(await switches.nth(index).getAttribute("aria-pressed"), "true");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await switches.nth(views.indexOf("CostSummary")).click();
    const cost = view("CostSummary");
    await cost.locator("button[data-usage]").click();
    await cost
      .getByText(/unpriced-model/)
      .first()
      .waitFor();
    assert.deepEqual(usage, [{ project: "alpha" }]);
    assert.doesNotMatch(await cost.innerText(), /\$0\.00/);
    await switches.nth(views.indexOf("ArtifactGallery")).click();
    const read = page.waitForResponse("**/api/project-media");
    await view("ArtifactGallery")
      .getByRole("button", { name: /alpha @ HEAD/ })
      .click();
    assert.equal((await read).status(), 404);
    await view("ArtifactGallery").locator("button:enabled").first().waitFor();
    assert.deepEqual(media, [
      { project: "alpha", path: "artifacts/clip.webm" },
    ]);

    const invalid = [
      fence("root = Home([ProjectOverview(99999)])"),
      fence('root = Home([Button("Allow", @Run("home.decide"))])'),
      fence(
        'root = Home([ArtifactGallery(["https://invalid.example/track.png"])])',
      ),
      "```openui\nroot = Home([ProjectOverview()])",
    ];
    for (const [i, code] of invalid.entries()) {
      const label = "Fallback " + i;
      message = label + "\n\n" + code;
      await composer.fill("Explain " + i);
      await composer.press("Enter");
      const fallback = page
        .locator("#hubChat .mm-message")
        .filter({ hasText: label });
      await fallback.locator("pre").waitFor();
      assert.match(await fallback.textContent(), /root = Home/);
      assert.equal(
        await fallback.locator("[data-openui],button,img,iframe,a").count(),
        0,
      );
    }
    assert.equal(plans.length, invalid.length + 1);
    assert.equal(usage.length, 1);
    assert.equal(media.length, 1);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    console.log(
      "PASS local OpenUI overview, scoped Home panels, explicit reads and inert fallback",
    );
  } finally {
    gate.resolve();
    await page.close();
    await app.close();
  }
}
