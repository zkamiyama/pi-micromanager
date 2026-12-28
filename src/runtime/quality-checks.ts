/** Host-controlled reproduction, regression and proof checks. No model-provided executable or mount. */
import { Type } from "@earendil-works/pi-ai";
import { defineTool } from "@earendil-works/pi-durable";
import {moveScope,type Change,type ReferenceProof} from "./reference-move.js";
import {PriorRegressionChange} from "../automation/verification-issue.js";
import { stageCTestPins } from "../security/stage-c.js";
import { internalRunId } from "../core/identifiers.js";
import {
  qualityGate, regressionPath,
  type Contract,
  type Proof,
} from "../automation/quality.js";
import type { AutopilotLedger } from "../automation/ledger.js";
import { sandboxExec, type SandboxLimits } from "../security/sandbox.js";
import { assertBrokerCheckout, brokerGit, localGit } from "../security/git-broker.js";
import type { AgentBinding } from "./registry.js";

export type Environment = {
  root: string;
  limits: SandboxLimits;
  ledger: AutopilotLedger;
  binding: AgentBinding;
  contract: Contract;
  stageCWriter?: boolean;
  headSha?:string;
  referenceScope?:string;
  reference?: (change:Change)=>Promise<ReferenceProof|undefined>;
};
const checksumCode = String.raw`
const fs=require("node:fs"),name=process.argv[1];
if(fs.realpathSync(name)!=="/workspace/"+name||fs.statSync(name).size>1000000)process.exit(1);
const bytes=fs.readFileSync(name);
const names=process.argv.slice(2);
const words=names.length ? new Set(bytes.toString("utf8").toLowerCase().split(/[^a-z0-9_.-]+/)) : undefined;
const hit=names.find(n=>words.has(n));
if(hit){
  process.stdout.write("fixed:"+hit);
  process.exitCode=2;
}else{
  process.stdout.write(require('node:crypto').createHash('sha256').update(bytes).digest('hex'));
}
`;
async function fingerprint(e: Environment, signal?: AbortSignal, preflight = false) {
  // This conservative lexical check runs only while the proposed test can
  // still be edited. Never reinterpret a frozen receipt, including in QC.
  const fixed = preflight ? Object.keys(stageCTestPins).map(p => p.slice("tests/".length)) : [];
  const r = await sandboxExec(
    e.root,
    ["/runtime/node", "-e", checksumCode, e.contract.testFile, ...fixed],
    true,
    e.limits,
    signal,
  );
  if (r.exitCode === 2 && fixed.some(name => r.stdout === "fixed:" + name))
    throw Error("No test frozen. The proposed reproduction names a pinned Stage C test: tests/" +
      r.stdout.slice(6) + ". Test the implementation or a separate regression, not this fixed harness. " +
      "Keep any read-only checks of the harness in additional tests after RED. Revise only " +
      e.contract.testFile + " and call mm_red again.");
  if (r.exitCode !== 0 || !/^[a-f0-9]{64}$/.test(r.stdout))
    throw Error("Missing or invalid regression test");
  return r.stdout;
}
/** Reject edits before Git records them. Never infer an exception from an
 * answer or from a passing suite. Later checks still verify committed bytes. */
export async function checkFrozenTest(e:Environment,signal?:AbortSignal){
  const {contract:c,ledger,binding:b}=e;
  const pinned=ledger.qualityReceipt(b,"red");
  if(!c.testFile||!pinned)return;
  if(await fingerprint(e,signal)!==pinned)
    throw Error("No commit. Restore the exact RED reproduction "+c.testFile+". Fix the implementation, not its test.");
  const protectedFiles:string[]=[];
  for(let n=1;n<c.attempt;n++){
    const prior={...b,runId:internalRunId("impl",b.taskId,n)};
    if(ledger.qualityReceipt(prior,"red")||ledger.qualityReceipt(prior,"coverage"))
      protectedFiles.push(regressionPath(c.tdd,b.workflowId,b.taskId,n));
  }
  if(protectedFiles.length){
    await assertBrokerCheckout(e.root,e.limits,signal);
    const diff=await localGit(e.root,["diff","--no-ext-diff","--no-textconv","--quiet","HEAD","--",...protectedFiles],signal);
    if(diff.exitCode!==0||diff.truncated||diff.stderr)
      throw Error("No commit. Inspect mm_git_diff; preserve prior frozen reproductions unchanged.");
  }
}
// Load the host reporter from argv inside the sandbox. Only the aggregate
// runner summary can emit the receipt. Child logs stay in the TAP diagnostic.
const nodeReporter = String.raw`
export default async function* (source) {
  let assertions = 0, otherFailure = false, ranTests = false;
  for await (const {type, data} of source) {
    if (type === 'test:fail') {
      const error = data.details.error;
      // A nested test also reports the failure on each enclosing group.
      if (error?.failureType === 'subtestsFailed') continue;
      if (error?.failureType === 'testCodeFailure' &&
          error.cause?.name === 'AssertionError' && error.cause.code === 'ERR_ASSERTION') {
        assertions++;
      } else {
        otherFailure = true;
      }
    }
    if (type !== 'test:summary') continue;
    const {tests, passed, failed, skipped, todo, cancelled} = data.counts;
    // Node can count a file that registered no tests as a passing test.
    // Require an actual per-file test summary before the aggregate summary.
    if (data.file) {
      ranTests = tests > 0;
      continue;
    }
    if (!ranTests || otherFailure || skipped !== 0 || todo !== 0 || cancelled !== 0) continue;
    if (data.success === false && assertions > 0 && failed >= assertions) yield 'assertion';
    if (data.success === true && failed === 0 && passed === tests && tests > 0) yield 'pass';
  }
}
`;
// Keep unittest diagnostics and ordinary test output off the receipt channel.
// TestCase.failureException may classify a non-assertion as a failure.
const pythonReporter = String.raw`
import contextlib, os, sys, unittest

class Result(unittest.TextTestResult):
    assertions = 0

    def addFailure(self, test, err):
        if issubclass(err[0], AssertionError):
            self.assertions += 1
        super().addFailure(test, err)

    def addSubTest(self, test, subtest, err):
        if err and issubclass(err[0], AssertionError):
            self.assertions += 1
        super().addSubTest(test, subtest, err)

# Import the runner in isolation, then make the project available to the test.
sys.path.insert(0, os.getcwd())
with contextlib.redirect_stdout(sys.stderr):
    runner = unittest.TextTestRunner(resultclass=Result)
    result = unittest.main(module=None, testRunner=runner, exit=False).result
if (not result.testsRun or result.shouldStop or result.errors or result.skipped
        or result.expectedFailures or result.unexpectedSuccesses):
    sys.exit(1)
if result.failures:
    if result.assertions == len(result.failures):
        sys.stdout.write("assertion")
    sys.exit(1)
if not result.wasSuccessful():
    sys.exit(1)
sys.stdout.write("pass")
`;
export function focused(c: Contract, evidence = false) {
  if (c.tdd === "python")
    return evidence
      ? ["python3", "-I", "-B", "-c", pythonReporter, c.testFile]
      : ["python3", "-m", "unittest", c.testFile];
  return [
    "/runtime/node",
    "--test",
    "--test-reporter=tap",
    ...(evidence
      ? [
          "--test-reporter-destination=stderr",
          "--test-reporter=data:text/javascript," +
            encodeURIComponent(nodeReporter),
          "--test-reporter-destination=stdout",
        ]
      : []),
    c.testFile,
  ];
}
export function hasFailure(tdd: string, code: number, text: string) {
  return (
    (tdd === "node" || tdd === "python") && code === 1 && text === "assertion"
  );
}
export function redTool(e: Environment, assertActive: () => void) {
  return defineTool({
    name: "mm_red",
    description:
      "Run the new reproduction test on the original implementation. Only an assertion failure unlocks source writes. No arguments.",
    parameters: Type.Object({}),
    replay: "safe",
    async execute(_args, _api, ctx) {
      assertActive();
      const signal = ctx.abortSignal;
      const { root, limits, ledger, binding, contract: c } = e;
      if (ledger.qualityReceipt(binding, "coverage"))
        throw Error("Coverage frozen. Commit only the verified test.");
      const git = await brokerGit(
        root,
        "status",
        undefined,
        [],
        limits,
        signal,
      );
      if (
        git.exitCode ||
        git.truncated ||
        git.stdout.trim() !== "?? " + c.testFile
      )
        throw Error("Before RED, add only " + c.testFile);
      const hash = await fingerprint(e, signal,
        !!e.stageCWriter && !ledger.qualityReceipt(binding, "red"));
      const r = await sandboxExec(root, focused(c, true), true, limits, signal);
      const output = r.stdout + "\n" + r.stderr;
      if (
        c.coverageBase &&
        c.attempt > 1 &&
        r.exitCode === 0 &&
        r.stdout === "pass" &&
        !ledger.qualityReceipt(binding, "red") &&
        hash === (await fingerprint(e, signal))
      ) {
        await assertCoverage(e, hash, false, signal);
        assertActive();
        ledger.recordQuality(binding, "coverage", hash);
        return {
          output: [
            {
              type: "text" as const,
              text: "Coverage confirmed. Use mm_git_commit now for the new test only. Production edits remain locked.",
            },
          ],
        };
      }
      if (!hasFailure(c.tdd, r.exitCode, r.stdout))
        throw Error(
          "Need a failing assertion. Resolve errors, skips, TODOs or cancellations. Edit only " +
            c.testFile +
            " and retry mm_red. " +
            (c.tdd === "node"
              ? "Static imports of missing modules crash before tests run. Inside an async test, assert the module exists before dynamically importing it. "
              : "") +
            output.slice(-800),
        );
      if (hash !== (await fingerprint(e, signal)))
        throw Error("Test changed during RED");
      assertActive();
      ledger.recordQuality(binding, "red", hash);
      return {
        output: [
          {
            type: "text" as const,
            text:
              "RED confirmed. Implement now. Keep the test unchanged and run " +
              focused(c).join(" "),
          },
        ],
      };
    },
  });
}

// Compile a single standalone theorem with a second, owner-specified type check.
// This is a Lean elaboration check, not an independent kernel or an equivalence proof for the application.
const proofCheck = String.raw`
const fs=require('node:fs'),{spawnSync}=require('node:child_process')
const p=JSON.parse(fs.readFileSync(0,'utf8'))
if(fs.realpathSync(p.file)!=='/workspace/'+p.file||fs.statSync(p.file).size>200000)process.exit(2)
const src=fs.readFileSync(p.file,'utf8')
if(/#|\b(sorry|admit|axiom|opaque|unsafe|macro|syntax|elab|initialize|run_cmd|set_option|native_decide|extern|notation)\b/.test(src))process.exit(3)
const input=src+'\nexample : '+p.statement+' := '+p.theorem+'\n#print axioms '+p.theorem+'\n'
const r=spawnSync('/lean/bin/lean',['-DwarningAsError=true','--stdin'],{input,encoding:'utf8',maxBuffer:64000,cwd:'/tmp'})
if(r.status!==0)process.exit(4)
const s=r.stdout.trim()
if(s==="'"+p.theorem+"' does not depend on any axioms")process.exit(0)
const prefix="'"+p.theorem+"' depends on axioms: ["
if(!s.startsWith(prefix)||!s.endsWith("]")||!s.slice(prefix.length,-1).split(",").every(x=>['propext','Classical.choice','Quot.sound'].includes(x.trim())))process.exit(5)
`;
export async function checkLean(
  root: string,
  p: Proof,
  limits: SandboxLimits,
  signal: AbortSignal,
) {
  const r = await sandboxExec(
    root,
    ["/runtime/node", "-e", proofCheck],
    true,
    limits,
    signal,
    JSON.stringify(p),
    true,
  );
  return r.exitCode === 0;
}
// A coverage-only retry must add exactly one test on top of the rejected
// QC snapshot. Never infer a waiver from the agent's description of its work.
export async function assertCoverage(
  e: Environment,
  hash: string,
  committed: boolean,
  signal?: AbortSignal,
) {
  const { coverageBase: base, testFile: file, attempt } = e.contract;
  if (
    !base ||
    attempt < 2 ||
    !file ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base) ||
    hash !== (await fingerprint(e, signal))
  )
    throw Error("Invalid coverage evidence");
  const read = async (args: string[]) => {
    const r = await localGit(e.root, args, signal);
    if (r.exitCode !== 0 || r.truncated)
      throw Error("Cannot verify coverage commit");
    return r.stdout.trim();
  };
  const parent = await read(
    committed ? ["show", "-s", "--format=%P", "HEAD"] : ["rev-parse", "HEAD"],
  );
  const diff = await read(
    committed
      ? ["diff", "--no-renames", "--name-status", base, "HEAD", "--"]
      : [
          "status",
          "--porcelain",
          "--untracked-files=all",
          "--ignore-submodules=none",
        ],
  );
  if (parent !== base || diff !== (committed ? "A\t" : "?? ") + file)
    throw Error("Coverage-only rework may add only the frozen test");
}
export async function verifyQuality(
  e: Environment,
  suite: boolean,
  signal: AbortSignal,
) {
  const { contract: c, binding: b, ledger } = e;
  const writer = { ...b, runId: internalRunId("impl", b.taskId, c.attempt) };
  let reference:ReferenceProof|undefined;
  // A new green test cannot substitute for an earlier frozen regression.
  for(let attempt=1;attempt<c.attempt;attempt++){
    const prior={...b,runId:internalRunId("impl",b.taskId,attempt)};
    const expected=ledger.qualityReceipt(prior,"red")??ledger.qualityReceipt(prior,"coverage");
    const reviewed=e.referenceScope===moveScope(b,attempt);
    if(reviewed&&!expected)throw new PriorRegressionChange(attempt);
    if(!expected)continue;
    const testFile=regressionPath(c.tdd,b.workflowId,b.taskId,attempt);
    const contract={...c,testFile,attempt};
    if(!testFile)throw new PriorRegressionChange(attempt);
    const actual=await fingerprint({...e,contract},signal);
    if(expected!==actual||reviewed){
      if(!reviewed||reference||c.tdd!=="node"||!ledger.qualityReceipt(prior,"red")||ledger.qualityReceipt(prior,"coverage"))
        throw new PriorRegressionChange(attempt);
      reference=await e.reference?.({attempt,original:expected,moved:actual});
      if(!reference||reference.attempt!==attempt||reference.original!==expected||reference.moved!==actual||
         !/^[a-f0-9]{64}$/.test(reference.review)||
         reference.targetHash!==await fingerprint({...e,contract:{...contract,testFile:reference.target}},signal))
        throw new PriorRegressionChange(attempt);
    }
    const check=await sandboxExec(e.root,focused(contract,true),true,e.limits,signal);
    if(reference?.attempt===attempt && (actual!==await fingerprint({...e,contract},signal)||
       reference.targetHash!==await fingerprint({...e,contract:{...contract,testFile:reference.target}},signal)))
      throw new PriorRegressionChange(attempt);
    if(check.exitCode!==0||check.stdout!=="pass"){
      // One immutable observation: an interrupted rerun may not reuse an
      // earlier assertion marker with a different failure, input or HEAD.
      const kind=hasFailure(c.tdd,check.exitCode,check.stdout)?"assertion":"unverified";
      const priorFailure={attempt,kind,executed:actual,headSha:e.headSha};
      return {passed:false,details:JSON.stringify({passed:false,suite,priorFailure,...(reference?{reference}:{})})};
    }
  }
  const redHash = ledger.qualityReceipt(writer, "red");
  const coverage = ledger.qualityReceipt(writer, "coverage");
  let red = !c.testFile,
    green = red;
  if (c.testFile && (redHash || coverage)) {
    if (coverage) await assertCoverage(e, coverage, true, signal);
    red = !!redHash && redHash === (await fingerprint(e, signal));
    if (red || coverage) {
      const r = await sandboxExec(
        e.root,
        focused(c, true),
        true,
        e.limits,
        signal,
      );
      green = r.exitCode === 0 && r.stdout === "pass";
    }
  }
  const proof =
    !c.proof || (await checkLean(e.root, c.proof, e.limits, signal));
  const passed = qualityGate(suite, red || !!coverage, green, proof);
  const details = JSON.stringify({
    suite,
    ...(reference ? { reference } : {}),
    ...(coverage ? { coverageOnly: true } : {}),
    red: c.testFile && !coverage ? red : null,
    green: c.testFile ? green : null,
    lean: c.proof ? proof : null,
    passed,
  });
  return { passed, details };
}
