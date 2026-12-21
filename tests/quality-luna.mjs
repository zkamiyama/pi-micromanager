// Opt-in paid acceptance. The only permission covers one synthetic commit on a temporary repository.
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  realpathSync,
  statSync,
} from "node:fs";
import { tmpdir, homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { snapshotState } from "../dist/security/offline-backup.js";
import assert from "node:assert/strict";
const [approve, flag, destination, ...extra] = process.argv.slice(2);
if (approve !== "--use-luna") throw Error("Explicit --use-luna required");
if (flag !== undefined) {
  // Reject malformed capture options before starting any billed calls.
  if (
    flag !== "--snapshot" ||
    !destination ||
    extra.length ||
    !isAbsolute(destination) ||
    resolve(destination) !== destination ||
    realpathSync(dirname(destination)) !== dirname(destination) ||
    existsSync(destination) ||
    !statSync(dirname(destination)).isDirectory() ||
    statSync(dirname(destination)).mode & 0o077 ||
    statSync(dirname(destination)).uid !== process.getuid()
  )
    throw Error(
      "Use --snapshot with a fresh absolute target in a private directory",
    );
}
const { workspace } = await import("../studio/workspace.mjs");
const { openStudio } = await import("../studio/server.mjs");
const { chromium } = await import("playwright");
const d = mkdtempSync(join(tmpdir(), "quality-luna-"));
const project = "fixture",
  workflowId = "wk-check-0";
const cfg = {
  projects: { fixture: join(d, "seed") },
  state: d + "/state",
  newProjectRoot: d + "/projects",
  modelAuthFile: join(homedir(), ".pi/agent/auth.json"),
  models: [{ provider: "openai", model: "gpt-6-luna" }],
  defaults: {
    roles: { implementer: { effort: "low" }, qc: { effort: "low" } },
    ...(process.env.MM_LEAN_ROOT
      ? {
          proof: {
            file: "Identity.lean",
            theorem: "inc_strict",
            statement: "∀ n : Nat, n < n + 1",
          },
        }
      : {}),
  },
};
let w;
try {
  const root = cfg.projects.fixture;
  mkdirSync(root);
  const git = (...args) =>
    execFileSync("/usr/bin/git", args, {
      cwd: root,
      stdio: "pipe",
      env: {
        HOME: d,
        PATH: "/usr/bin:/bin",
        GIT_CONFIG_NOSYSTEM: "1",
        // A fresh fixture must start at the same commit in both study arms.
        GIT_AUTHOR_DATE: "2000-01-01T00:00:00Z",
        GIT_COMMITTER_DATE: "2000-01-01T00:00:00Z",
      },
    });
  git("init", "-q", "-b", "main");
  const bug = "export const inc = n => n - 1;\n";
  writeFileSync(join(root, "inc.mjs"), bug);
  git("add", "inc.mjs");
  git(
    "-c",
    "user.name=Studio",
    "-c",
    "user.email=studio@localhost",
    "commit",
    "-qm",
    "Reproduce decrement bug",
  );
  w = await workspace(cfg, () => {});
  const step = {
    title: "Repair increment",
    requirements:
      "Fix inc(n) in inc.mjs so it adds one instead of subtracting one. Preserve the named export. Use the existing function in both failing and passing tests. Supply the Lean theorem if requested by the verification profile.",
    constraints: "No dependencies. Test zero and a negative integer.",
    nonGoals: "No other operations.",
    criteria: ["inc(0) returns 1.", "inc(-2) returns -1."],
    after: [],
  };
  const {
    results: [r],
  } = await w.execute("launch", {
    batch: "check",
    tasks: [
      {
        project,
        create: false,
        goal: "Repair increment for small integers",
        steps: [step],
      },
    ],
  });
  assert.ok(r.started, r.error);
  let prev = "",
    granted = false,
    t;
  for (let n = 0; n < 190; n++) {
    await new Promise((f) => setTimeout(f, 1000));
    t = (await w.execute("overview", {})).projects[0].tasks[0];
    const a = t.approvals.find((a) => a.state === "pending");
    const txt = [
      t.status,
      t.workflow.tasks["step-1"].status,
      t.runs.map((r) => r.phase),
      t.history.filter((h) => h.kind === "tool_started").at(-1)?.text,
      a?.action,
    ].join(" / ");
    if (prev !== txt) console.log(txt.slice(0, 300));
    prev = txt;
    if (a) {
      if (
        granted ||
        a.action !== "git.commit" ||
        a.taskId !== "step-1" ||
        a.headSha !== "pre-commit" ||
        a.workflowId !== workflowId
      )
        break;
      granted = true;
      await w.execute("auto.permission.decide", {
        project,
        workflowId,
        approvalId: a.id,
        decision: "approved",
      });
    }
    if (!t.enabled || t.workflow.tasks["step-1"].status === "passed") break;
  }
  console.log(
    t.history
      .filter((h) => h.kind === "message_completed" || h.kind === "error")
      .map((h) => h.text.slice(-160))
      .slice(-6),
  );
  const view = await w.execute("inspect", {
    project,
    workflowId,
    taskId: "step-1",
  });
  console.log(
    view.runs.map((x) => [
      x.id,
      x.red?.slice(0, 12),
      x.action?.verdict,
      x.evidence?.text.slice(0, 470),
    ]),
  );
  assert.ok(view.runs.some((x) => x.red));
  assert.ok(view.runs.some((x) => x.report?.checks?.length === 3));
  const stats = await w.execute("metrics", {});
  assert.deepEqual(
    stats.rows.map((r) => [r.attempts, r.green, r.reviews, r.passed]),
    [[1, 1, 1, 1]],
  );
  assert.ok(
    view.runs.every(
      (x) => x.verification?.passed && x.contract?.instructions && x.prompt,
    ),
  );
  await w.close();
  w = await workspace(cfg, () => {});
  const restored = await w.execute("inspect", {
    project,
    workflowId,
    taskId: "step-1",
  });
  assert.deepEqual(restored.runs, view.runs);
  assert.equal(t.workflow.tasks["step-1"].status, "passed");
  assert.equal(t.runs.filter((r) => r.phase === "sealed").length, 2);
  assert.equal(readFileSync(join(root, "inc.mjs"), "utf8"), bug);
  await w.close();
  w = undefined;
  const app = await openStudio(cfg);
  let browser;
  try {
    browser = await chromium.launch({ chromiumSandbox: true });
    const p = await browser.newPage({ viewport: { width: 1420, height: 910 } });
    p.setDefaultTimeout(9000);
    await p.goto("http://" + app.authority + "/#" + app.secret);
    await p.getByRole("button", { name: "Open DAG" }).first().click();
    await p.click("#cell0 [aria-label=Quality]");
    await p.selectOption("#auditRun", "qc-step-1-1");
    await p.locator("#auditBody").getByText("Final", { exact: true }).waitFor();
    await p
      .locator("#auditBody")
      .getByText("Instructions", { exact: false })
      .first()
      .click();
    const text = await p.innerText("#auditBody");
    assert.match(text, /READ ONLY/);
    assert.match(text, /3 · pass/);
    if (process.env.MM_LEAN_ROOT) assert.match(text, /lean/i);
    if (process.env.STUDIO_ACCEPTANCE_SHOT)
      await p.screenshot({ path: process.env.STUDIO_ACCEPTANCE_SHOT });
    console.log("PASS restored evidence and browser inspection");
  } finally {
    await browser?.close();
    for (const ws of app.websocketServer.clients) ws.terminate();
    await app.close();
  }
  console.log(
    "PASS real TDD, commit and independent QC",
    process.env.MM_LEAN_ROOT ? "with Lean" : "",
  );
} finally {
  try {
    await w?.close();
    const state = join(cfg.state, "host-" + project);
    if (destination && existsSync(state)) {
      const receipt = await snapshotState(
        state,
        destination,
        "Matched recovery evaluation",
      );
      console.log(JSON.stringify({ workflowId, digest: receipt.digest }));
    }
  } finally {
    rmSync(d, { force: true, recursive: true });
  }
}
