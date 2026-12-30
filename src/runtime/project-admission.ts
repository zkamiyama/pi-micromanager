/** Negative proof only. Inspect the completed writer, never replay its tools. */
import { createHash } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness, ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { StaleControlError } from "../automation/ledger.js";

export const refusedBeforeRequest = "Project check fenced before reservation";
type Inventory = {
  key: string;
  inputs: readonly string[];
  tools: number;
  requests: number;
  changed: boolean;
  siblingPause?: number;
  interruptedEntry?: string;
};

function requireProof(ok: unknown): asserts ok {
  if (!ok) throw Error("Unproved project admission. Inspect the original job; do not replay.");
}

// A fresh reader has neither registered tools nor providers. Do not call
// root(), submit(), waitForIdle() or resume() on the stored conversation.
export async function storedAdmission(path: string, x: Inventory) {
  const stat = lstatSync(path);
  requireProof(realpathSync(path) === path && stat.isFile() && stat.nlink === 1 &&
    (stat.mode & 0o077) === 0 && stat.uid === process.getuid?.());
  const harness = await Harness.open(
    await openNodeSqliteStorage(path), { models: createModels(), registry: createRegistry() }, ctx,
  );
  try {
    return await projectAdmission(harness, x);
  } finally {
    await harness.close(ctx);
  }
}

export async function projectAdmission(harness: Harness, x: Inventory) {
  const view = await harness.inspect(ctx);
  requireProof(view.scheduling !== "closing" && !view.tasks.length && !view.submissions.length &&
    x.inputs.length > 0 && x.inputs.length <= 256 && new Set(x.inputs).size === x.inputs.length);
  const conversationId = ROOT_CONVERSATION_ID;
  return harness.commit(async tx => {
    const answers = new Map<number, number>();
    const primary = "mm:" + x.key;
    let start;
    for (const id of x.inputs) {
      const s = await tx.submissionByRequest(conversationId, id);
      requireProof(s?.type === "input" && s.status === "done" && s.requestId === id &&
        s.conversationId === conversationId && s.entry < s.answer && !answers.has(s.entry));
      answers.set(s.entry, s.answer);
      if (id === primary) start = s.entry;
    }
    requireProof(start !== undefined && start === Math.min(...answers.keys()));
    const page = await tx.scanEntries({ conversationId, minEntryId: start, order: "ascending" }, 1024);
    requireProof(!page.next && page.items[0]?.id === start && page.items.at(-1)?.id === Math.max(...answers.values()));

    const calls = new Map<string, { name: string; entry: number; owner: number }>();
    const seen = new Set<string>();
    // Bind structural identities only, never model text, tool arguments or private output.
    const proof = createHash("sha256").update(JSON.stringify([x.key, x.inputs, x.tools, x.requests]));
    let end: number | undefined, rounds = 0, previous = 0, interrupted = 0;
    for (const e of page.items) {
      requireProof(e.conversationId === conversationId && e.id > previous && e.model?.length === 1);
      previous = e.id;
      const m = e.model[0];
      proof.update(JSON.stringify([e.id, e.byTaskId, e.kind]));
      if (e.kind === "pi.user") {
        requireProof(!e.byTaskId && m?.role === "user" && end === undefined && answers.has(e.id));
        end = answers.get(e.id);
        answers.delete(e.id);
        continue;
      }
      requireProof(end !== undefined && e.id <= end && e.byTaskId);
      const t = await tx.task(e.byTaskId);
      requireProof(t && t.id === e.byTaskId && t.conversationId === conversationId && !t.background &&
        !t.abortRequested && t.state.status === "terminal");
      const outcome = t.state.outcome;
      if (e.kind === "pi.system" && m?.role === "system") {
        requireProof(t.kind === "pi.generation" && outcome.status === "completed");
        continue;
      }
      if (e.kind === "pi.assistant" && m?.role === "assistant") {
        requireProof(t.kind === "pi.generation" && outcome.status === "completed" && !calls.size);
        rounds++;
        for (const part of m.content) if (part.type === "toolCall") {
          requireProof(!!part.id && !seen.has(part.id) && part.name !== "mm_windows_build");
          if (x.interruptedEntry !== undefined && part.name === "mm_project_check")
            requireProof(++interrupted === 1 && JSON.stringify(part.arguments) === JSON.stringify({entry:x.interruptedEntry}));
          seen.add(part.id);
          calls.set(part.id, { name: part.name, entry: e.id, owner: t.id });
        }
        if (e.id === end) {
          requireProof(!calls.size && m.stopReason === "stop");
          end = undefined;
        } else requireProof(calls.size && m.stopReason === "toolUse");
        continue;
      }
      requireProof(e.kind === "pi.tool-result" && t.kind === "pi.tool" && m?.role === "toolResult" &&
        typeof m.isError === "boolean" && outcome.status === (m.isError ? "failed" : "completed"));
      const call = calls.get(m.toolCallId), input = t.input as { assistant: number; callId: string };
      requireProof(call && call.name === m.toolName && call.owner === t.owner &&
        input.assistant === call.entry && input.callId === m.toolCallId &&
        (outcome.result as { entryId?: number } | undefined)?.entryId === e.id);
      calls.delete(m.toolCallId);
      proof.update(JSON.stringify([call, m.toolCallId, outcome.status]));
      if (call.name !== "mm_project_check") continue;
      const ds = (e.data as { diagnostics?: { severity: string; code: string; message: string }[] })?.diagnostics;
      const d = ds?.[0];
      requireProof(x.changed && m.isError && ds?.length === 1 && d?.severity === "error" && d.code === "tool_error");
      if (x.interruptedEntry !== undefined) {
        // A terminal tool error plus a revoked external job can support a
        // review. Neither proves a join, an exit code or non-admission.
        requireProof(interrupted === 1 && d.message !== refusedBeforeRequest &&
          Number.isSafeInteger(t.startedAt) && Number.isSafeInteger(t.endedAt) && t.endedAt! >= t.startedAt!);
        proof.update(JSON.stringify(["interrupted",x.interruptedEntry,t.startedAt,t.endedAt]));
        continue;
      }
      // Legacy tools used the same error before and AFTER handoff. Require
      // independent evidence that a sibling had already fenced this epoch.
      const legacy = d.message === new StaleControlError().message;
      requireProof(d.message === refusedBeforeRequest || (legacy && x.siblingPause !== undefined &&
        Number.isSafeInteger(t.startedAt) && t.startedAt! > x.siblingPause &&
        Number.isSafeInteger(t.endedAt) && t.endedAt! >= t.startedAt!));
      proof.update(JSON.stringify([legacy ? x.siblingPause : null, t.startedAt, t.endedAt]));
    }
    if (x.interruptedEntry !== undefined) requireProof(interrupted === 1);
    requireProof(!answers.size && end === undefined && !calls.size && seen.size === x.tools && rounds === x.requests);
    return proof.digest("hex");
  }, ctx);
}
