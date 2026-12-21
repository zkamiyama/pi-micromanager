import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { focused, hasFailure } from "../dist/runtime/quality-checks.js";

test("Node focused verification requires complete test results", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "quality-red-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const contract = { tdd: "node", testFile: "repro.test.mjs" };
  const [, ...args] = focused(contract, true);
  const header = `import { test, describe } from "node:test";
import assert from "node:assert/strict";\n`;
  const assertion = 'test("reproduction", () => assert.equal(1, 2));';
  const crash = 'test("setup", () => { throw Error("fixture unavailable"); });';
  for (const [title, body, expected, status = 1] of [
    ["explicit pass", 'test("feature", () => assert.ok(true));', "pass", 0],
    ["no registered tests", "", "", 0],
    ["empty suite", 'describe("feature", () => {});', "", 0],
    [
      "skip alongside pass",
      'test("feature", () => {});test.skip("pending");',
      "",
      0,
    ],
    ["two assertion failures", assertion + assertion, "assertion"],
    [
      "nested assertion",
      `describe("feature", () => { ${assertion} });`,
      "assertion",
    ],
    [
      "error text",
      'test("setup", () => { throw Error("ERR_ASSERTION"); });',
      "",
    ],
    ["mixed failure", assertion + crash, ""],
    ["uncaught assertion outside a test", "assert.equal(1, 2);", ""],
    [
      "cancelled case",
      assertion + 'test("cancel", { signal: AbortSignal.abort() }, () => {});',
      "",
    ],
    ["skipped case", assertion + 'test.skip("pending", () => {});', ""],
    ["todo case", assertion + 'test.todo("pending");', ""],
  ]) {
    await t.test(title, () => {
      writeFileSync(join(cwd, contract.testFile), header + body);
      const run = spawnSync(process.execPath, args, {
        cwd,
        env: { ...process.env, NODE_TEST_CONTEXT: undefined },
        encoding: "utf8",
        timeout: 15_000,
      });
      assert.ifError(run.error);
      assert.equal(run.status, status, run.stderr);
      assert.equal(run.stdout, expected, run.stderr);
      assert.equal(
        hasFailure("node", run.status, run.stdout),
        expected === "assertion",
      );
    });
  }
});
