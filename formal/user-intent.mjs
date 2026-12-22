// Record observations in independent browser processes. The Lean checker
// computes the expected outcomes. A missing observation is a harness error.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const cwd = new URL(".", import.meta.url);
const temp = mkdtempSync(join(tmpdir(), "mm-ux-"));
function collect(probe, value = "") {
  const stdout = execFileSync(
    process.execPath,
    [...process.execArgv, "tests/intent/" + probe + ".mjs", value],
    {
      cwd: new URL("../", cwd),
      timeout: 120000,
      encoding: "utf8",
      env: {
        ...process.env,
        PLAYWRIGHT_BROWSERS_PATH:
          process.env.PLAYWRIGHT_BROWSERS_PATH ??
          join(homedir(), ".cache", "ms-playwright"),
        HOME: temp,
        GIT_CONFIG_NOSYSTEM: "1",
      },
    },
  );
  const rows = stdout.split("\n").filter((x) => x.startsWith("FACT "));
  assert.equal(rows.length, 1, "Expected one observation: " + probe);
  return JSON.parse(rows[0].slice(5));
}
try {
  const examples = {
    stable: collect("permissions", "same"),
    changed: collect("permissions", "change"),
    fresh: collect("resume", "0"),
    old: collect("resume", "1"),
    older: collect("resume", "2"),
    workspace: collect("workspace"),
    shortText: collect("scope", "2"),
    longText: collect("scope", "41"),
  };
  const file = join(temp, "observations.json");
  writeFileSync(file, JSON.stringify(examples), { mode: 0o600 });
  execFileSync(
    "lean",
    ["-DwarningAsError=true", "--run", "Intent.lean", file],
    { cwd, stdio: "inherit" },
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
