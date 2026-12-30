/** Recovery is an inspection of the existing Pi submission, never a second submit. */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { assertPassiveRepositoryConfig, gitExecutionEnvironment } from "../security/git-guard.js";
import { managedBranch } from "../core/identifiers.js";
import type { AgentBinding } from "./registry.js";

export interface ReviewedStop {
  workflowId: string;
  runId: string;
  sessionId: string;
  generation: number;
  revision: number;
  updatedAt: string;
  tree: string;
}
export function stopReceipt(
  b: AgentBinding,
  generation: number,
  revision: number,
  tree: string,
): ReviewedStop {
  if (!b.sessionId || b.phase !== "uncertain" || b.abortRequested !== 1) throw Error("Not a stopped session");
  return {
    workflowId: b.workflowId,
    runId: b.runId,
    sessionId: b.sessionId,
    generation,
    revision,
    updatedAt: b.updatedAt,
    tree,
  };
}
export function resumeGate(
  scoped: boolean,
  hostStop: boolean,
  verified: boolean,
  spent: boolean,
  blocked: boolean,
) {
  return scoped && hostStop && verified && !spent && !blocked;
}
function requireProof(ok: unknown): asserts ok {
  if (!ok) throw Error("Unproved model-only checkpoint; manual reconciliation required");
}
const sha = (v: string | Buffer) => createHash("sha256").update(v).digest("hex");
// Bind the entire worktree (including ignored and untracked files), Git authority,
// staging area and checked-out commit. No filters, hooks, writes or resets.
export function treeSeal(
  root: string,
  b: Pick<AgentBinding, "projectId" | "orchestraWorkspaceId" | "workflowId" | "taskId">,
  maxBytes: number,
) {
  requireProof(root === realpathSync(root) && lstatSync(join(root, ".git")).isFile());
  const group = sha(JSON.stringify([b.projectId, b.orchestraWorkspaceId])).slice(0, 16);
  const git = (...args: string[]) =>
    execFileSync("/usr/bin/git", args, {
      cwd: root,
      timeout: 5000,
      maxBuffer: 8 * 1024 * 1024,
      env: {
        ...gitExecutionEnvironment({}).env,
        PATH: "/usr/bin:/bin",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_OPTIONAL_LOCKS: "0",
        GIT_NO_LAZY_FETCH: "1",
      },
    });
  assertPassiveRepositoryConfig(
    git("config", "--local", "--no-includes", "--name-only", "--list").toString(),
  );
  const branch = git("symbolic-ref", "--short", "HEAD").toString().trim();
  requireProof(branch === managedBranch(group, b.workflowId, b.taskId));
  const head = git("rev-parse", "--verify", "HEAD^{commit}").toString().trim();
  const index = () => sha(git("ls-files", "--stage", "-z"));
  const staged = index();
  const digest = createHash("sha256").update(JSON.stringify([root, branch, head, staged]));
  let count = 0,
    bytes = 0;
  function visit(path: string) {
    for (const name of readdirSync(path).sort()) {
      const file = join(path, name),
        s = lstatSync(file);
      requireProof(
        ++count <= 50000 &&
          !s.isSymbolicLink() &&
          (s.isDirectory() || (s.isFile() && s.nlink === 1 && (bytes += s.size) <= maxBytes)),
      );
      digest.update(JSON.stringify([file, s.mode, s.isFile() ? sha(readFileSync(file)) : null]));
      if (s.isDirectory()) visit(file);
    }
  }
  visit(root);
  requireProof(
    index() === staged && head === git("rev-parse", "--verify", "HEAD^{commit}").toString().trim(),
  );
  return digest.digest("hex");
}

const permitted = new Set([
  "read",
  "ls",
  "grep",
  "find",
  "mm_git_status",
  "mm_git_diff",
  "mm_git_history",
  "mm_glob_repo_files",
  "mm_search_repo_text",
  "mm_list_repo_files",
  "mm_red",
  "write",
  "edit",
  "bash",
]);
export type Checkpoint = { key: string; provider: string; model: string; tools: number; requests: number };
// With no registered project tools or model provider this inspector cannot work.
// The SDK opens paused. Never call waitForIdle, submit, abort or resume here.
export async function inspectStoredGeneration(path: string, expected: Checkpoint) {
  const stat = lstatSync(path);
  requireProof(
    realpathSync(path) === path &&
      stat.isFile() &&
      stat.nlink === 1 &&
      (stat.mode & 0o077) === 0 &&
      stat.uid === process.getuid?.(),
  );
  const harness = await Harness.open(
    await openNodeSqliteStorage(path),
    { models: createModels(), registry: createRegistry() },
    ctx,
  );
  try {
    return await inspectGeneration(harness, expected);
  } finally {
    await harness.close(ctx);
  }
}
export async function inspectGeneration(harness: Harness, x: Checkpoint) {
  const view = await harness.inspect(ctx),
    pending = view.tasks[0]?.record,
    input = view.submissions[0];
  requireProof(
    view.scheduling === "paused" &&
      view.tasks.length === 1 &&
      view.submissions.length === 1 &&
      pending?.kind === "pi.generation" &&
      pending.state.status === "pending" &&
      !pending.abortRequested &&
      !pending.background &&
      input?.type === "input" &&
      input.status === "placed" &&
      input.requestId === "mm:" + x.key &&
      input.conversationId === pending.conversationId &&
      Number.isSafeInteger(x.tools) &&
      x.tools >= 1 &&
      x.tools <= 500 &&
      Number.isSafeInteger(x.requests) &&
      x.requests >= 2,
  );
  const checkpoint = pending.state.checkpoint as {
    phase?: string;
    attempt?: number;
    cutoff?: number;
    model?: { provider: string; modelId: string };
  };
  requireProof(
    checkpoint?.phase === "request" &&
      checkpoint.attempt === 1 &&
      checkpoint.model?.provider === x.provider &&
      checkpoint.model.modelId === x.model,
  );
  return harness.commit(async (tx) => {
    const query = {
      conversationId: input.conversationId,
      minEntryId: input.entry,
      order: "ascending" as const,
    };
    const page = await tx.scanEntries(query, 1024),
      entries = page.items;
    requireProof(
      !page.next &&
        entries[0]?.id === input.entry &&
        entries[0]?.kind === "pi.user" &&
        entries.at(-1)?.kind === "pi.tool-result" &&
        entries.at(-1)?.id === checkpoint.cutoff,
    );
    const calls = new Map<string, { name: string; entry: number; owner: number }>(),
      seen = new Set<string>();
    let rounds = 0;
    for (const e of entries.slice(1)) {
      requireProof(e.byTaskId && e.model?.length === 1);
      const t = await tx.task(e.byTaskId),
        m = e.model[0];
      requireProof(
        t &&
          t.conversationId === input.conversationId &&
          !t.background &&
          !t.abortRequested &&
          t.state.status === "terminal" &&
          t.state.outcome.status === "completed",
      );
      if (
        e === entries[1] &&
        e.kind === "pi.system" &&
        m?.role === "system" &&
        t.kind === "pi.generation" &&
        entries[2]?.byTaskId === t.id
      )
        continue;
      if (e.kind === "pi.assistant" && m?.role === "assistant") {
        requireProof(t.kind === "pi.generation" && calls.size === 0 && m.stopReason === "toolUse");
        rounds++;
        for (const part of m.content)
          if (part.type === "toolCall") {
            requireProof(!seen.has(part.id) && permitted.has(part.name));
            seen.add(part.id);
            calls.set(part.id, { name: part.name, entry: e.id, owner: t.id });
          }
        requireProof(calls.size > 0);
      } else {
        requireProof(
          e.kind === "pi.tool-result" &&
            t.kind === "pi.tool" &&
            m?.role === "toolResult" &&
            typeof m.isError === "boolean",
        );
        const call = calls.get(m.toolCallId),
          detail = t.input as { assistant: number; callId: string };
        requireProof(
          call &&
            call.name === m.toolName &&
            call.owner === t.owner &&
            detail.assistant === call.entry &&
            detail.callId === m.toolCallId,
        );
        calls.delete(m.toolCallId);
      }
    }
    requireProof(!calls.size && seen.size === x.tools && rounds + 1 === x.requests);
    return sha(
      JSON.stringify([
        x.key,
        x.provider,
        x.model,
        x.requests,
        x.tools,
        input.id,
        pending.id,
        checkpoint,
        entries,
      ]),
    );
  }, ctx);
}
