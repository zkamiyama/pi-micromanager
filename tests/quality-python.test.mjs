import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { focused, hasFailure } from "../dist/runtime/quality-checks.js";

test("Python focused verification uses actual unittest results", async (t) => {
  const probe = spawnSync("python3", ["--version"], {
    encoding: "utf8",
    timeout: 15000,
  });
  if (probe.error?.code === "ENOENT") return t.skip("Python 3 is unavailable");
  assert.ifError(probe.error);
  assert.equal(probe.status, 0, probe.stderr);
  const cwd = mkdtempSync(join(tmpdir(), "quality-python-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const contract = { tdd: "python", testFile: "test_mm_repro.py" };
  assert.deepEqual(focused(contract), [
    "python3",
    "-m",
    "unittest",
    contract.testFile,
  ]);
  const [python, ...args] = focused(contract, true);
  writeFileSync(join(cwd, "subject.py"), "value = 42\n");
  const header = `import unittest
import subject
class CustomFailure(AssertionError): pass
class Repro(unittest.TestCase):
`;
  const failure = "    def test_repro(self): self.assertEqual(1, 2)\n";
  const skip = '    def test_ignore(self): self.skipTest("not ready")\n';
  const crash =
    '    def test_setup(self): raise RuntimeError("Saved report: AssertionError FAILED (failures=1)")\n';
  for (const [name, body, expected, status] of [
    ["assertion", failure, "assertion", 1],
    [
      "assertion subclass",
      "    failureException = CustomFailure\n" + failure,
      "assertion",
      1,
    ],
    [
      "subtest",
      "    def test_many(self):\n        with self.subTest(i=1): self.fail()\n",
      "assertion",
      1,
    ],
    ["report in error message", crash, "", 1],
    ["mixed failure", failure + crash, "", 1],
    ["skip and failure", skip + failure, "", 1],
    [
      "non-assertion failure",
      "    failureException = ValueError\n" + failure,
      "",
      1,
    ],
    [
      "pass with test output",
      '    def test_pass(self): print("assertion")\n',
      "pass",
      0,
    ],
    ["no registered tests", "    pass\n", "", 1],
    ["skipped test", skip, "", 1],
    [
      "unexpected success",
      "    @unittest.expectedFailure\n    def test_pass(self): self.assertEqual(subject.value, 42)\n",
      "",
      1,
    ],
    ["expected failure", "    @unittest.expectedFailure\n" + failure, "", 1],
  ]) {
    await t.test(name, () => {
      writeFileSync(join(cwd, contract.testFile), header + body);
      const run = spawnSync(python, args, {
        cwd,
        encoding: "utf8",
        timeout: 15000,
      });
      assert.ifError(run.error);
      assert.equal(run.status, status, run.stderr);
      assert.equal(run.stdout, expected, run.stderr);
      assert.match(run.stderr, /Ran \d+ tests?/);
      assert.equal(
        hasFailure("python", run.status, run.stdout),
        expected === "assertion",
      );
    });
  }
});
