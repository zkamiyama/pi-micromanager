import type {Progress} from "./conversation-progress.js";
import type { InboxState, LiveState, SubmissionId } from "@earendil-works/pi-durable";

export const CHECK_INTERVAL_MS = 15_000;
const OBSERVE_MS = 5 * 60_000;
const REPLY_MS = 3 * 60_000;

// Request IDs are scoped by both the safety Run and the Pi conversation.
export const REMINDER_IDS = ["mm:reminder:1", "mm:reminder:2"] as const;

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

  private lastWaitAt = 0;
  private lastReminderAt = 0;
  private reminders = 0;

  constructor(inputs: readonly string[] = [], private escalated = false) {
    // Reopening never resets the per-Run limit, even after a lost reply.
    this.reminders = REMINDER_IDS.filter(id => inputs.some(x=>x===id||x.startsWith(id+":"))).length;
  }

  progress(now = Date.now()): void {
    this.lastProgressAt = now;
  }

  observe(event: Progress, now = Date.now()): void {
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

  waiting(now = Date.now()): void {
    // A hold is not agent progress. Give the agent time after permission returns.
    this.lastWaitAt = now;
  }

  due(now = Date.now()): "remind" | "escalate" | undefined {
    if (this.escalated || this.providerWait || this.tools ||
        now - Math.max(this.lastProgressAt, this.lastWaitAt) < OBSERVE_MS ||
        now - this.lastReminderAt < REPLY_MS) return;
    return this.reminders < REMINDER_IDS.length ? "remind" : "escalate";
  }

  queued(now = Date.now()): void {
    this.reminders++;
    this.lastReminderAt = now;
  }

  stop(): void {
    this.escalated = true;
  }

  snapshot(waiting = false): LivenessSnapshot {
    return { lastProgressAt: this.lastProgressAt, reminders: this.reminders,
      state: this.escalated ? "escalated" : this.tools ? "tool" :
        this.providerWait || waiting ? "waiting" : this.reminders ? "nudged" : "observing" };
  }
}

export interface StallDetail {
  reminders: number;
  lastProgressAt: number;
  reason: "silent" | "uncertain_input";
}

export function reminderText(qc: boolean, number: number): string {
  return "Host reminder " + number + " of " + REMINDER_IDS.length + ". " +
    (qc
      ? "Complete the independent review and submit mm_qc_report exactly once. Report inconclusive if the required evidence is unavailable."
      : "Report the current result or blocker and finish your turn when done. Inspect existing work before continuing. Do not replay previous operations.") +
    " Keep the original scope, acceptance criteria and permissions. This reminder grants no approval.";
}
