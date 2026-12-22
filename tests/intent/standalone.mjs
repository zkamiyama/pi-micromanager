import { chromium } from "playwright";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStudio } from "../../studio/server.mjs";

// Real local-owner server in a disposable checkout with no credentials.
export async function standalone(options, observe) {
  const tmp = mkdtempSync(join(tmpdir(), "studio-owner-"));
  const project = join(tmp, "project");
  execFileSync("git", ["init", "-q", "-b", "main", project]);
  writeFileSync(join(project, "initial"), "hello");
  execFileSync("git", ["-C", project, "add", "initial"]);
  execFileSync("git", [
    "-C",
    project,
    "-c",
    "user.email=fixture@example.org",
    "-c",
    "user.name=Fixture",
    "commit",
    "-qm",
    "test",
  ]);

  let b, app;
  try {
    const config = {
      project,
      state: join(tmp, "state"),
      models: [{ provider: "faux", model: "faux-1" }],
      ...options,
    };
    app = await openStudio(config);
    b = await chromium.launch({ chromiumSandbox: true });

    const p = await b.newPage(),
      q = await b.newPage();
    const open = async (tab) => {
      tab.setDefaultTimeout(25000);
      tab.on("dialog", (d) => d.accept());
      await tab.addInitScript(() => localStorage.setItem("studio-tip-language", "ja"));
      await tab.goto("http://" + app.authority + "/#" + app.secret);
    };
    const click = (page, name) =>
      page.getByRole("button", { name, exact: true }).first().click();

    // No session storage, saved browser state or surviving application code.
    // Install any HTTP fixtures on the returned page before calling open.
    const restart = async ({ host = false } = {}) => {
      await b.close();
      if (host) {
        await app.close();
        app = await openStudio(config);
      }
      b = await chromium.launch({ chromiumSandbox: true });
      return b.newPage();
    };
    await observe({ app, p, q, open, click, restart });
  } finally {
    await b?.close();
    await app?.close();
    rmSync(tmp, { recursive: true, force: true });
  }
}
