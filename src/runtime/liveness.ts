import type { AgentEvent } from "@earendil-works/pi-durable";

export interface LivenessSnapshot {
  lastProgressAt: number;
  reminders: number;
  state: "observing" | "tool" | "waiting" | "nudged" | "escalated";
}

/** Per-conversation observation clock. Retain no messages, reasoning, tool
 * data or provider details. Reattachment starts a fresh observation window. */
export class RunLiveness {
  private lastProgressAt = Date.now();
  private tools = 0;

  progress(now = Date.now()): void {
    this.lastProgressAt = now;
  }

  observe(event: AgentEvent, now = Date.now()): void {
    if (event.type === "snapshot" || event.type === "run_start" ||
        event.type === "message_start" || event.type === "message_end" ||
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

  snapshot(): LivenessSnapshot {
    return { lastProgressAt: this.lastProgressAt, reminders: 0,
      state: this.tools ? "tool" : "observing" };
  }
}
