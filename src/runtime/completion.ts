import type { AgentBinding } from "./registry.js";

/** An accepted Stop survives restart even when its terminal event was lost. */
export function wasInterrupted(b: AgentBinding): boolean {
  return !!b.abortRequested ||
    (b.latestKind === "agent_settled" && b.latestText === "Agent interrupted");
}

/** Only a missing or unusable result may be deferred while other admitted
 * runs settle. Authority, storage, snapshot and control errors are fatal. */
export class MissingCompletion extends Error {
  constructor(readonly runId: string, message: string) { super(message); }
}
