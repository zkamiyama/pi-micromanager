import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { openStudio } from "../../studio/server.mjs";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const step = {
  title: "Read file",
  requirements: "Read only and identify the issue",
  constraints: "Local",
  nonGoals: "No publishing",
  criteria: ["Read the local file", "Do not publish"],
  after: [],
};
export async function run(f, custom, language = "en", overrides = {}) {
  const calls = [],
    errors = [],
    dir = mkdtempSync(join(tmpdir(), "studioaudit-")),
    projects = {},
    original = ModelRuntime.create;
  const old = process.env.HOME;
  process.env.HOME = dir;
  for (const name of ["alpha", "bravo"]) {
    const d = dir + "/" + name;
    projects[name] = d;
    execFileSync("git", ["init", "-q", "-b", "main", d]);
    writeFileSync(d + "/readme.md", "Example\n");
    execFileSync("git", ["-C", d, "add", "readme.md"]);
    execFileSync("git", [
      "-C",
      d,
      "-c",
      "user.name=Example",
      "-c",
      "user.email=example@example.org",
      "commit",
      "-qm",
      "Seed",
    ]);
  }
  ModelRuntime.create = async () => ({
    getModel(provider, id) {
      return { provider, id, input: ["text", "image"] };
    },
    async completeSimple(model, context) {
      const tool = context.tools[0].name,
        content = context.messages[0].content,
        input = JSON.parse(
          typeof content === "string" ? content : content[0].text,
        );
      calls.push({
        tool,
        input,
        ...(Array.isArray(content) ? { images: content.slice(1) } : {}),
      });
      const result = custom
        ? await custom(input, step, tool)
        : input.request.startsWith("work")
          ? {
              message: "Ready",
              tasks: [
                { project: input.current, goal: input.request, steps: [step] },
              ],
            }
          : { message: "Reply for " + input.current, tasks: [] };
      return {
        role: "assistant",
        provider: model.provider,
        model: model.id,
        stopReason: "stop",
        content: [{ type: "text", text: JSON.stringify(result) }],
      };
    },
  });
  let app, b;
  try {
    const open = () =>
      openStudio({
        projects,
        state: dir + "/state",
        models: [{ provider: "faux", model: "faux-1" }],
        ...overrides,
      });
    app = await open();
    const restart = async () => {
      const previous = app.authority;
      for (const socket of app.websocketServer.clients) socket.terminate();
      await app.close();
      app = await open();
      if (app.authority === previous) throw Error("Test requires a new port");
      return app;
    };
    b = await chromium.launch({
      chromiumSandbox: true,
      headless: true,
      timeout: 120000,
    });
    const browser = await b.newContext({
      viewport: { width: 1350, height: 830 },
      locale: "ja-JP",
      timezoneId: "Asia/Tokyo",
    });
    await browser.addInitScript((lang) => {
      if (!localStorage.getItem("studio-tip-language"))
        localStorage.setItem("studio-tip-language", lang);
    }, language);
    const newPage = async () => {
      const p = await browser.newPage();
      p.setDefaultTimeout(65000);
      p.on("pageerror", (e) => {
        errors.push(e.message);
        console.log("pageerror", e.message);
      });
      await p.goto("http://" + app.authority + "/#" + app.secret);
      await p.waitForSelector("#hubInput:not([readonly])");
      return p;
    };
    const p = await newPage();
    await f({ p, browser, app, dir, errors, calls, newPage, restart });
  } finally {
    await b?.close();
    await app?.close();
    ModelRuntime.create = original;
    if (old === undefined) delete process.env.HOME;
    else process.env.HOME = old;
    rmSync(dir, { recursive: true, force: true });
  }
}
