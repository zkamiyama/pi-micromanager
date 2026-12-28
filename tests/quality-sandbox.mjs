/** Run only on an owner host with working Bubblewrap and a trusted Lean distribution. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { productionTools } from "../dist/runtime/production-tools.js";
import {moveScope} from "../dist/runtime/reference-move.js";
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
    const separate = tdd === "node" ? `\nconst example = 'tests/additional_gate.cpp';` : `\nexample = 'tests/additional_gate.cpp'\n`;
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
    e.stageCWriter = true;
    for (const name of ["stage_c_pixel_layout_contract.cpp", "engine_lifecycle_test_adapter.cpp", "engine_lifecycle_fake_backend.cpp"]) {
      const ref = tdd === "node" ? `\nconst fixture = new URL('../tests/${name}',import.meta.url);` : `\nfixture = 'tests/${name}'\n`;
      await write(file, body + ref);
      await assert.rejects(call("mm_red"), /pinned Stage C test/);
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
    const protectedFile = body + (tdd === "node" ? "\nconst fixture = 'tests/STAGE_C_PIXEL_LAYOUT_CONTRACT.CPP';" :
      "\nfixture = 'tests/STAGE_C_PIXEL_LAYOUT_CONTRACT.CPP'\n");
    await run("write", { path: retry.contract.testFile, content: protectedFile });
    await assert.rejects(run("mm_red"), /pinned Stage C test/);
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
    if(tdd==="node"){
      // The pin validator is injected; the actual runner still verifies
      // both files and runs the focused assertion and all later gates.
      const target="source";
      const scope=moveScope(binding,1), reference=async change=>({...change,target,targetHash:digest("pass"),review:digest("review")});
      const allow={...retry,reference,referenceScope:scope,contract:{...retry.contract,coverageBase:undefined}};
      await assert.rejects(verifyQuality({...allow,referenceScope:moveScope(binding,2)},true,signal),/Prior regression/);
      await assert.rejects(verifyQuality({...allow,ledger:{qualityReceipt:()=>undefined}},true,signal),/Prior regression/);
      await assert.rejects(verifyQuality({...allow,reference:async c=>({...await reference(c),original:digest("other")})},true,signal),/Prior regression/);
      writeFileSync(join(root,"source"),"different");
      await assert.rejects(verifyQuality(allow,true,signal),/Prior regression/);
      writeFileSync(join(root,"source"),"pass");
      const mockWriter={...allow,ledger:{qualityReceipt:(b,stage)=>b.runId===retry.binding.runId?
        stage==="red"?digest(body):undefined:ledger.qualityReceipt(b,stage)}};
      const bad=body.replace('existsSync("source")','existsSync("gone")');
      writeFileSync(join(root,file),bad);
      const movedFailure=JSON.parse((await verifyQuality({...mockWriter,headSha},false,signal)).details);
      assert.equal(movedFailure.passed,false);assert.equal(movedFailure.reference.moved,digest(bad));
      assert.equal(movedFailure.priorFailure.executed,digest(bad));assert.equal(movedFailure.priorFailure.kind,"assertion");
      writeFileSync(join(root,file),body+"\n");
      const observed=await verifyQuality(mockWriter,true,signal);
      assert.equal(observed.passed,true);
      assert.equal(JSON.parse(observed.details).reference.original,ledger.qualityReceipt(binding,"red"));
      assert.equal((await verifyQuality(mockWriter,false,signal)).passed,false);
      await assert.rejects(checkFrozenTest(mockWriter,signal),/prior frozen/);
    }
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
    // bytes must remain verifiable even if a CPU tool becomes available later.
    const other = { ...e, stageCWriter: false, binding: { ...binding, projectId: "other-" + tdd },
      contract: { ...contract, testFile: "other" + (tdd === "node" ? ".test.mjs" : ".py") } };
    const otherTools = productionTools(root, true, [], limits, () => {}, other);
    const invoke = (name, args) => otherTools.find(t => t.name === name).execute(args, {}, { abortSignal: signal });
    await invoke("write", { path: other.contract.testFile, content: protectedFile.replaceAll('"source"','"next"') });
    await invoke("mm_red", {});
    await invoke("write", { path: "next", content: "pass" });
    assert.equal((await verifyQuality({...other,stageCWriter:true},true,signal)).passed,true);
    console.log(tdd, "Stage C pre-freeze, coverage, unrelated and legacy receipts passed");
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
