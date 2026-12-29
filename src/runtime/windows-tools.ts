import { Type } from "@earendil-works/pi-ai";
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import { mkdirSync } from "node:fs";
import { join, relative } from "node:path";
import {
  requestWindowsBuild,
  stageCProfile,
  windowsProfile,
  windowsEvidence, verifyLocalHyb, verifyLocalCpu,
  windowsSnapshot,
  type WindowsScope,
  type BuildKey,
} from "../security/windows-broker.js";
import type { SandboxLimits } from "../security/sandbox.js";

export type LocalWindowsBuild = ((job: {
  root: string;
  cwd: string;
  ticket: string;
  assertCurrent: () => void;
  deadline?: number;
}) => Promise<void>) & {
  readonly stageC?: true;
  readonly verificationReady?: (source:string)=>boolean;
  readonly verificationTrust?: (key:BuildKey)=>string;
  readonly stageCHistory?: (root:string,key:BuildKey,run:string)=>ReturnType<typeof import("../security/windows-broker.js").historicalPixel>;
  readonly stageCReview?: import("./reference-move.js").MoveReview;
  readonly stageCRefusal?: (root:string,key:BuildKey,run:string,cwd:string)=>string[]|undefined;
  readonly stageCNotice?: { id: string; pin: string; check(key: BuildKey): void };
};

// CPU requests must not fall back to the renderer or the offline queue.
export function stageCAccess(trusted: boolean, writer: boolean, frozen: boolean) {
  if (!trusted) return "none";
  return writer ? "writer" : frozen ? "reader" : "none";
}

export function windowsTools(
  state: string,
  cwd: string,
  scope: WindowsScope,
  run: string,
  limits: SandboxLimits,
  access: { kind: "implementation"; locked: () => boolean } | { kind: "qc"; headSha: string },
  fence: () => void,
  local?: LocalWindowsBuild,
  stageC = false,
  observed?: (stillSaved: () => boolean, manifest: string) => void,
  requireHyb = false,
  deadline?: () => number,
): ToolRegistration[] {
  if (requireHyb && (stageC || !local?.stageC || !local.verificationTrust)) return [];
  if (stageC && stageCAccess(local?.stageC === true, access.kind === "implementation",
    access.kind === "qc" && /^[a-f0-9]{40}$/.test(access.headSha)) === "none") return [];
  const profile = stageC ? stageCProfile : windowsProfile;
  const root = join(state, "windows-builds");
  const snapshot = async (signal?: AbortSignal) => {
    fence();
    if (!/^[0-9a-f]{16}\/[a-z0-9-]+\/[a-z0-9-]+$/.test(relative(join(state, "managed-worktrees"), cwd)))
      throw Error("Windows build unavailable outside managed trees");
    const key = await windowsSnapshot(cwd, scope, limits, signal, profile);
    if (access.kind === "qc" && key.sha !== access.headSha) throw Error("Windows QC snapshot changed");
    signal?.throwIfAborted();
    fence();
    return key;
  };
  const output = (data: unknown) => ({ output: [{ type: "text" as const, text: JSON.stringify(data) }] });
  const tools: ToolRegistration[] = [
    defineTool({
      name: stageC ? "mm_windows_stage_c_evidence" : "mm_windows_evidence",
      replay: "safe",
      description:
        (stageC ? "CPU Stage C only. " : "") + "Read Windows evidence for this exact clean HEAD and generation. No arguments lists files; zero-based index and byte offset return verified base64 pages. Data only, not a QC verdict.",
      parameters: Type.Object(
        {
          index: Type.Optional(Type.Integer({ minimum: 0, maximum: 255 })),
          offset: Type.Optional(Type.Integer({ minimum: 0 })),
        },
        { additionalProperties: false },
      ),
      async execute(args, _api, ctx) {
        const key = await snapshot(ctx.abortSignal);
        const proof = windowsEvidence(root, key, args.index, args.offset);
        if ((stageC || requireHyb) && access.kind === "qc" && "manifest" in proof && proof.manifest && proof.state === "measured") {
          observed?.(() => {
            fence();
            if (requireHyb) return !!proof.manifest && !!local?.verificationTrust && verifyLocalHyb(root, key, proof.manifest, local.verificationTrust(key));
            if (local?.verificationTrust) return !!proof.manifest && verifyLocalCpu(root,key,proof.manifest,local.verificationTrust(key));
            const saved = windowsEvidence(root, key);
            return "manifest" in saved && saved.manifest === proof.manifest && saved.state === "measured";
          }, proof.manifest);
        }
        return output(proof);
      },
    }),
  ];
  if (access.kind === "implementation")
    tools.push(
      defineTool({
        name: stageC ? "mm_windows_stage_c" : "mm_windows_build",
        replay: "unsafe",
        description: stageC
          ? "Trusted Windows guarded Stage C clang-cl build and CPU-only stage_c_pixel_layout_contract 1/1. No renderer. Use after committing all fixes. Returns the persisted observation for the clean HEAD, not QC. Do not retry an uncertain job."
          : local
          ? "On the trusted Windows account run the current clean commit with owner privileges. Guarded clang-cl Release, monitored HYB only, off/on, raw replay and SPIR-V inspection. Requires reviewed hyb_compare.mjs and hyb_trial.ps1 plus scg_audit.mjs and scg0_inspect.mjs. Wait for evidence; not QC or publication."
          : "Request one operator-reviewed Windows clang-cl Release guarded build + monitored HYB SCG-0 comparison for this exact committed HEAD. Does not run a shell. Ask the owner for the evidence and end the turn; do not poll.",
        parameters: Type.Object({}, { additionalProperties: false }),
        async execute(args, _api, ctx) {
          if (Object.keys(args).length || access.locked())
            throw Error("Only unlocked, argument-free Windows build requests are allowed");
          const key = await snapshot(ctx.abortSignal);
          if (access.locked()) throw Error("Windows build is locked");
          mkdirSync(root, { recursive: true, mode: 0o700 });
          const request = requestWindowsBuild(root, key, run, requireHyb);
          if (!local) return output(request);
          const assertCurrent = () => {
            ctx.abortSignal?.throwIfAborted();
            fence();
            if (access.locked()) throw Error("Windows build is locked");
          };
          await local({ root, cwd, ticket: request.ticket, assertCurrent, ...(deadline && {deadline:deadline()}) });
          assertCurrent();
          const current = await snapshot(ctx.abortSignal);
          if (JSON.stringify(key) !== JSON.stringify(current))
            throw Error("Windows HEAD changed during execution");
          const result=windowsEvidence(root,key);
          if(stageC && result.state==="failed" && local.stageCRefusal){
            const pins=local.stageCRefusal(root,key,run,cwd);
            assertCurrent();
            if(pins)return output({...result,rejectedFixedInputs:pins,
              diagnostic:"No Windows launch. The committed inputs differ from the reviewed pins. Preserve the refusal. Keep reviewed files unchanged; put additional checks in separate tests without weakening coverage. Do not seek a different host or replay this SHA. Only a new corrected commit can request fresh evidence under normal gates."});
          }
          return output(result);
        },
      }),
    );
  return tools;
}
