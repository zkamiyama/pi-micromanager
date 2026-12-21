import type { AgentEvent, InboxState, LiveState, SubmissionId } from "@earendil-works/pi-durable";

export interface LivenessSnapshot {
  lastProgressAt: number;
  reminders: number;
  state: "observing" | "tool" | "waiting" | "nudged" | "escalated";
}

/** Apply this to the transaction's current documents. Event delivery alone
 * cannot establish that a tool or an operator's message is no longer pending. */
export function silentGeneration(live: LiveState, inbox: InboxState, own: ReadonlySet<SubmissionId>): boolean {
  return !!live.run && !!live.generation &&
    !live.generation.retry && !live.generation.deferred &&
    !live.tools?.length && !live.nestedTools?.length && !live.compactions?.length &&
    inbox.items.every(item => item.mode === "steer" && own.has(item.id));
}

/** Per-conversation observation clock. Retain no messages, reasoning, tool
 * data or provider details. Reattachment starts a fresh observation window. */
export class RunLiveness {
  private lastProgressAt = Date.now();
  private tools = 0;
  private providerWait = false;

  progress(now = Date.now()): void {
    this.lastProgressAt = now;
  }

  observe(event: AgentEvent, now = Date.now()): void {
    if (event.type === "snapshot")
      this.providerWait = !!(event.generation?.retry || event.generation?.deferred);
    if (event.type === "auto_retry_start" || event.type === "deferred_poll")
      this.providerWait = true;
    if (event.type === "auto_retry_end" || event.type === "message_start" ||
        event.type === "message_end" || event.type === "run_start") {
      this.providerWait = false;
      this.progress(now);
    }
    if (event.type === "snapshot" ||
        event.type === "tool_execution_update" ||
        (event.type === "message_update" && event.changes.length > 0))
      this.progress(now);
  }

  beginTool(): void {
    this.tools++;
    this.progress();
  }

  endTool(): void {
    this.tools--;
    this.progress();
  }

  snapshot(waiting = false): LivenessSnapshot {
    return { lastProgressAt: this.lastProgressAt, reminders: 0,
      state: this.tools ? "tool" : this.providerWait || waiting ? "waiting" : "observing" };
  }
}
