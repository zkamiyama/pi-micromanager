import type {
  ConversationView,
  LiveState,
  EntryRecord,
} from "@earendil-works/pi-durable";

// Only project visible changes. A watch revision can include several committed
// entries, and a generation can finish without a streamed partial.
export type Progress =
  | { type: "snapshot"; generation?: LiveState["generation"] }
  | {
      type:
        | "run_start"
        | "message_start"
        | "auto_retry_start"
        | "auto_retry_end"
        | "deferred_poll"
        | "tool_execution_update";
    }
  | { type: "message_end"; text: string }
  | {
      type: "message_update";
      changes: ({ type: "text_delta"; delta: string } | { type: "progress" })[];
    }
  | {
      type: "tool_execution_start" | "tool_execution_end";
      toolName: string;
      entry?: EntryRecord;
    }
  | { type: "task_failed"; kind: string };

export function liveState(view: ConversationView): LiveState {
  return (view.docs["pi.live"] as LiveState | undefined) ?? {};
}

export function progressSince(
  previous: ConversationView,
  next: ConversationView,
): Progress[] {
  const events: Progress[] = [];
  const before = liveState(previous),
    after = liveState(next);
  const last = previous.entries.at(-1)?.id;
  if (!before.run && after.run) events.push({ type: "run_start" });
  for (const entry of next.entries) {
    if (last !== undefined && entry.id <= last) continue;
    for (const m of entry.model ?? []) {
      if (m.role === "assistant") {
        const text = m.content
          .map((c) => (c.type === "text" ? c.text : ""))
          .join("")
          .slice(-512);
        events.push({ type: "message_end", text });
      } else if (m.role === "toolResult") {
        events.push({
          type: "tool_execution_end",
          toolName: m.toolName,
          entry,
        });
      }
    }
  }
  for (const slot of after.tools ?? []) {
    const prior = before.tools?.find((x) => x.callId === slot.callId);
    if (slot.taskId && !prior?.taskId)
      events.push({ type: "tool_execution_start", toolName: slot.name });
    if (slot.output !== prior?.output)
      events.push({ type: "tool_execution_update" });
  }
  const a = before.generation,
    b = after.generation;
  if (!a && b) events.push({ type: "message_start" });
  if ((a?.retry || a?.deferred) && !(b?.retry || b?.deferred))
    events.push({ type: "auto_retry_end" });
  if (b?.retry) events.push({ type: "auto_retry_start" });
  else if (b?.deferred) events.push({ type: "deferred_poll" });
  if (b?.message && a?.message !== b.message) {
    const visible = (g: LiveState["generation"]) =>
      g?.message?.content
        .map((c) => (c.type === "text" ? c.text : ""))
        .join("") ?? "";
    const old = visible(a),
      current = visible(b);
    const delta = current.startsWith(old) ? current.slice(old.length) : current;
    events.push({
      type: "message_update",
      changes: [delta ? { type: "text_delta", delta } : { type: "progress" }],
    });
  }
  return events;
}
