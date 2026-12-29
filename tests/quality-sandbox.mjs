/** Run only on an owner host with working Bubblewrap and a trusted Lean distribution. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { productionTools } from "../dist/runtime/production-tools.js";
import {digest} from "../dist/automation/quality.js";
import { checkLean, verifyQuality, checkFrozenTest } from "../dist/runtime/quality-checks.js";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { makeContract } from "../dist/automation/quality.js";
import { projectProfile } from "../studio/profiles.mjs";
const dir = mkdtempSync(join(tmpdir(), "sandbox-quality-"));
const limits = { maxCommandMs: 30000, maxWorkspaceBytes: 1e6 },
  signal = AbortSignal.timeout(110000);
let ledger = new AutopilotLedger(join(dir, "state.sqlite"));
try {
  const models = [{ provider: "faux", model: "faux-1" }];
  const git = (...args) =>
    execFileSync("/usr/bin/git", args, {
      cwd: dir,
      env: { PATH: "/usr/bin:/bin", HOME: dir, GIT_CONFIG_NOSYSTEM: "1" },
      stdio: "pipe",
    });
  git("init", "-q", "-b", "main");
  git(
    "-c",
    "user.name=Studio",
    "-c",
    "user.email=studio@localhost",
    "commit",
    "-qm",
    "init",
    "--allow-empty",
  );
  for (const tdd of ["node", "python"]) {
    const root = join(dir, tdd);
    git("worktree", "add", "-q", "-b", "task-" + tdd, root);
    const { quality } = projectProfile({ models, defaults: { tdd } }, tdd);
    const contract = makeContract(
      quality,
      "wf",
      { id: "step", acceptanceCriteria: ["zero", "one"] },
      1,
      "implementation",
    );
    const binding = {
      projectId: tdd,
      orchestraWorkspaceId: "main",
      workflowId: "wf",
      taskId: "step",
      runId: "impl-step-1",
    };
    const e = { root, ledger, limits, contract, binding };
    const tools = productionTools(root, true, [], limits, () => {}, e);
    const call = (name, args = {}) =>
      tools
        .find((t) => t.name === name)
        .execute(args, {}, { abortSignal: signal });
    const write = (path, content) => call("write", { path, content });
    const file = contract.testFile;
    await assert.rejects(write("source", "pass"), /mm_red/);
    await assert.rejects(call("mm_git_commit", { message: "early" }), /RED/);
    assert.equal(
      (await call("bash", { command: "touch source" })).isError,
      true,
    );
    await write(file, "garbage");
    await assert.rejects(call("mm_red"), /assertion/);
    const behavior =
      tdd === "node"
        ? 'import test from "node:test";import fs from "node:fs";import assert from "node:assert/strict";test("source",()=>assert.equal(fs.existsSync("source"),true));'
        : 'import unittest, os\nclass Test(unittest.TestCase):\n def test_source(self): self.assertTrue(os.path.exists("source"))\n';
    const separate = tdd === "node" ? `\nconst example = 'tests/extra-check.json';` : `\nexample = 'tests/extra-check.json'\n`;
    const body = behavior + separate;
    if (tdd === "node") {
      await write(
        file,
        body + 'test("setup", () => { throw Error("missing fixture"); });',
      );
      await assert.rejects(call("mm_red"), /assertion/);
      await assert.rejects(write("source", "pass"), /mm_red/);
    }
    // The actual entry point is the reproduction gate. A bad reference
    // must not consume its one immutable RED, even if an earlier check fails.
    e.protectedInputs = ["fixtures/expected.json", "tests/driver.mjs", "config/verification.txt"];
    for (const input of e.protectedInputs) {
      const name = input.split("/").at(-1);
      const ref = tdd === "node" ? `\nconst fixture = new URL('../tests/${name}',import.meta.url);` : `\nfixture = 'tests/${name}'\n`;
      await write(file, body + ref);
      await assert.rejects(call("mm_red"), /protected verification input/);
      assert.equal(ledger.qualityReceipt(binding,"red"),undefined);
      assert.equal(ledger.qualityReceipt(binding,"coverage"),undefined);
      await assert.rejects(write("source", "pass"), /mm_red/);
    }
    await write(file, body);
    await call("mm_red");
    await write("source", "pass");
    ledger.close();
    ledger = new AutopilotLedger(join(dir, "state.sqlite"));
    e.ledger = ledger;
    assert.equal((await verifyQuality(e, true, signal)).passed, true);
    assert.equal((await verifyQuality(e, false, signal)).passed, false);
    await write(file, body + "\n");
    assert.equal((await verifyQuality(e, true, signal)).passed, false);
    await assert.rejects(call("mm_git_commit", { message: "changed RED" }), /Restore the exact RED/);
    assert.throws(() => ledger.recordQuality(binding, "red", "altered"));
    await write(file, body);
    await call("mm_git_commit", { message: "initial" });
    const base = git("-C", root, "rev-parse", "HEAD").toString().trim();
    const retry = {
      ...e,
      binding: { ...binding, runId: "impl-step-2" },
      contract: {
        ...makeContract(
          quality,
          "wf",
          { id: "step", acceptanceCriteria: ["zero", "one"] },
          2,
          "implementation",
        ),
        coverageBase: base,
      },
    };
    const again = productionTools(root, true, [], limits, () => {}, retry);
    const run = (name, args = {}) =>
      again
        .find((t) => t.name === name)
        .execute(args, {}, { abortSignal: signal });
    const protectedFile = body + (tdd === "node" ? "\nconst fixture = 'tests/EXPECTED.JSON';" :
      "\nfixture = 'tests/EXPECTED.JSON'\n");
    await run("write", { path: retry.contract.testFile, content: protectedFile });
    await assert.rejects(run("mm_red"), /protected verification input/);
    assert.equal(ledger.qualityReceipt(retry.binding,"coverage"),undefined);
    await run("write", { path: retry.contract.testFile, content: body });
    await run("mm_red");
    await assert.rejects(
      run("write", { path: "source", content: "change" }),
      /mm_red/,
    );
    await run("mm_git_commit", { message: "coverage only" });
    assert.equal((await verifyQuality(retry, true, signal)).passed, true);
    assert.equal((await verifyQuality(retry, false, signal)).passed, false);
    const headSha=git("-C",root,"rev-parse","HEAD").toString().trim();
    rmSync(join(root,"source"));
    const failure=await verifyQuality({...retry,headSha},false,signal);
    assert.equal(failure.passed,false);
    assert.deepEqual(JSON.parse(failure.details).priorFailure,{attempt:1,kind:"assertion",executed:digest(body),headSha});
    writeFileSync(join(root,"source"),"pass");
    writeFileSync(join(root,file),body+"\n");
    await assert.rejects(verifyQuality(retry,true,signal),/Prior regression/);
    // Even a single read-only path literal is part of the original RED.
    const moved = body.replace("extra-check.json", "other-check.json");
    writeFileSync(join(root, file), moved);
    const nextWriter = { ...retry, ledger: { qualityReceipt: (b, stage) => b.runId === retry.binding.runId
      ? stage === "red" ? digest(body) : undefined : ledger.qualityReceipt(b,stage) } };
    await assert.rejects(checkFrozenTest(nextWriter,signal), /prior frozen/);
    await assert.rejects(verifyQuality(nextWriter,true,signal), /Prior regression/);
    await assert.rejects(verifyQuality({ ...retry, binding: { ...binding, runId: "qc-step-2" } },true,signal), /Prior regression/);
    assert.equal(ledger.qualityReceipt(binding,"red"), digest(body));
    rmSync(join(root,file));
    await assert.rejects(verifyQuality(retry,true,signal),/regression/);
    writeFileSync(join(root,file),body);
    await assert.rejects(
      verifyQuality(
        {
          ...retry,
          contract: { ...retry.contract, coverageBase: "a".repeat(40) },
        },
        true,
        signal,
      ),
    );
    // An unrelated project can still name such files, and already frozen
    // bytes must remain verifiable even if the adapter gains a new protected input.
    const other = { ...e, protectedInputs: [], binding: { ...binding, projectId: "other-" + tdd },
      contract: { ...contract, testFile: "other" + (tdd === "node" ? ".test.mjs" : ".py") } };
    const otherTools = productionTools(root, true, [], limits, () => {}, other);
    const invoke = (name, args) => otherTools.find(t => t.name === name).execute(args, {}, { abortSignal: signal });
    await invoke("write", { path: other.contract.testFile, content: protectedFile.replaceAll('"source"','"next"') });
    await invoke("mm_red", {});
    await invoke("write", { path: "next", content: "pass" });
    assert.equal((await verifyQuality({...other,protectedInputs:e.protectedInputs},true,signal)).passed,true);
    console.log(tdd, "Protected input preflight, coverage, unrelated and legacy receipts passed");
    console.log(
      tdd,
      "RED, lock, crash, green, restart and tamper checks passed",
    );
  }
  const proof = {
    file: "Test.lean",
    theorem: "bound",
    statement: "∀ n : Nat, n < n + 1",
  };
  const root = join(dir, "node");
  for (const [src, expected] of [
    [
      "theorem bound : ∀ n : Nat, n < n + 1 := by intro n; exact Nat.lt_succ_self n",
      true,
    ],
    ["theorem bound : True := by trivial", false],
    ["theorem bound : ∀ n : Nat, n < n + 1 := by sorry", false],
    ["axiom bound : ∀ n : Nat, n < n + 1", false],
  ]) {
    writeFileSync(join(root, proof.file), src);
    assert.equal(await checkLean(root, proof, limits, signal), expected);
  }
  console.log("Lean accepts target, rejects wrong type, hole and axiom");
} finally {
  ledger.close();
  rmSync(dir, { recursive: true, force: true });
}
