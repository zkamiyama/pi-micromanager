import { Type } from "@earendil-works/pi-ai";
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import { mkdirSync } from "node:fs";
import { join, relative } from "node:path";
import {
  requestWindowsBuild,
  windowsEvidence,
  windowsSnapshot,
  type WindowsScope,
} from "../security/windows-broker.js";
import type { SandboxLimits } from "../security/sandbox.js";

export function windowsTools(
  state: string,
  cwd: string,
  scope: WindowsScope,
  run: string,
  limits: SandboxLimits,
  access: { kind: "implementation"; locked: () => boolean } | { kind: "qc"; headSha: string },
  fence: () => void,
): ToolRegistration[] {
  const root = join(state, "windows-builds");
  const snapshot = async (signal?: AbortSignal) => {
    fence();
    if (!/^[0-9a-f]{16}\/[a-z0-9-]+\/[a-z0-9-]+$/.test(relative(join(state, "managed-worktrees"), cwd)))
      throw Error("Windows build unavailable outside managed trees");
    const key = await windowsSnapshot(cwd, scope, limits, signal);
    if (access.kind === "qc" && key.sha !== access.headSha) throw Error("Windows QC snapshot changed");
    signal?.throwIfAborted();
    fence();
    return key;
  };
  const output = (data: unknown) => ({ output: [{ type: "text" as const, text: JSON.stringify(data) }] });
  const tools: ToolRegistration[] = [
    defineTool({
      name: "mm_windows_evidence",
      replay: "safe",
      description:
        "Read operator-imported Windows evidence for this exact clean HEAD and generation. No arguments lists files; zero-based index and byte offset return verified base64 pages. Data only, not a QC verdict.",
      parameters: Type.Object(
        {
          index: Type.Optional(Type.Integer({ minimum: 0, maximum: 255 })),
          offset: Type.Optional(Type.Integer({ minimum: 0 })),
        },
        { additionalProperties: false },
      ),
      async execute(args, _api, ctx) {
        return output(windowsEvidence(root, await snapshot(ctx.abortSignal), args.index, args.offset));
      },
    }),
  ];
  if (access.kind === "implementation")
    tools.push(
      defineTool({
        name: "mm_windows_build",
        replay: "unsafe",
        description:
          "Request one operator-reviewed Windows clang-cl Release guarded build + monitored HYB SCG-0 comparison for this exact committed HEAD. Does not run a shell. Ask the owner for the evidence and end the turn; do not poll.",
        parameters: Type.Object({}, { additionalProperties: false }),
        async execute(args, _api, ctx) {
          if (Object.keys(args).length || access.locked())
            throw Error("Only unlocked, argument-free Windows build requests are allowed");
          const key = await snapshot(ctx.abortSignal);
          if (access.locked()) throw Error("Windows build is locked");
          mkdirSync(root, { recursive: true, mode: 0o700 });
          return output(requestWindowsBuild(root, key, run));
        },
      }),
    );
  return tools;
}
