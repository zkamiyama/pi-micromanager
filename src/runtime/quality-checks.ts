/** Host-controlled reproduction, regression and proof checks. No model-provided executable or mount. */
import { Type } from "@earendil-works/pi-ai";
import { defineTool } from "@earendil-works/pi-durable";
import { internalRunId } from "../core/identifiers.js";
import {
  qualityGate,
  type Contract,
  type Proof,
} from "../automation/quality.js";
import type { AutopilotLedger } from "../automation/ledger.js";
import { sandboxExec, type SandboxLimits } from "../security/sandbox.js";
import { brokerGit } from "../security/git-broker.js";
import type { AgentBinding } from "./registry.js";

export type Environment = {
  root: string;
  limits: SandboxLimits;
  ledger: AutopilotLedger;
  binding: AgentBinding;
  contract: Contract;
};
const checksumCode = String.raw`
const fs=require("node:fs"),name=process.argv[1];
if(fs.realpathSync(name)!=="/workspace/"+name||fs.statSync(name).size>1000000)process.exit(1);
process.stdout.write(require('node:crypto').createHash('sha256').update(fs.readFileSync(name)).digest('hex'))
`;
async function fingerprint(e: Environment, signal?: AbortSignal) {
  const r = await sandboxExec(
    e.root,
    ["/runtime/node", "-e", checksumCode, e.contract.testFile],
    true,
    e.limits,
    signal,
  );
  if (r.exitCode !== 0 || !/^[a-f0-9]{64}$/.test(r.stdout))
    throw Error("Missing or invalid regression test");
  return r.stdout;
}
export function focused(c: Contract) {
  return c.tdd === "python"
    ? ["python3", "-m", "unittest", c.testFile]
    : ["/runtime/node", "--test", "--test-reporter=tap", c.testFile];
}
export function hasFailure(tdd: string, code: number, text: string) {
  return (
    code === 1 &&
    (tdd === "python"
      ? /AssertionError/.test(text) && /FAILED \(failures=[1-9]\d*\)/.test(text)
      : /^\s*not ok /m.test(text) &&
        /ERR_ASSERTION/.test(text) &&
        /tests [1-9]/.test(text))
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
      const hash = await fingerprint(e, signal);
      const r = await sandboxExec(root, focused(c), true, limits, signal);
      const output = r.stdout + "\n" + r.stderr;
      if (!hasFailure(c.tdd, r.exitCode, output))
        throw Error(
          "Need a failing assertion, not a crash, skip or passing test. " +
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
export async function verifyQuality(
  e: Environment,
  suite: boolean,
  signal: AbortSignal,
) {
  const { contract: c, binding: b, ledger } = e;
  const writer = { ...b, runId: internalRunId("impl", b.taskId, c.attempt) };
  const redHash = ledger.qualityReceipt(writer, "red");
  let red = !c.testFile,
    green = red;
  if (c.testFile && redHash) {
    red = redHash === (await fingerprint(e, signal));
    if (red) {
      const r = await sandboxExec(e.root, focused(c), true, e.limits, signal);
      green =
        r.exitCode === 0 &&
        (c.tdd === "python"
          ? /Ran [1-9]/.test(r.stderr) && /\nOK\s*$/.test(r.stderr)
          : /^# pass [1-9]/m.test(r.stdout) &&
            /^# skipped 0$/m.test(r.stdout) &&
            /^# todo 0$/m.test(r.stdout));
    }
  }
  const proof =
    !c.proof || (await checkLean(e.root, c.proof, e.limits, signal));
  const passed = qualityGate(suite, red, green, proof);
  const details = JSON.stringify({
    suite,
    red: c.testFile ? red : null,
    green: c.testFile ? green : null,
    lean: c.proof ? proof : null,
    passed,
  });
  return { passed, details };
}
