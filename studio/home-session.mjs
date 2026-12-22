import { digest } from "../dist/automation/quality.js";

// Preserve pre-upgrade transcripts and the original route of workflow reports.
// Only server-side configuration and frozen contacts participate in this key.
export function homeSessionId(config, scope, { provider, model, effort }) {
  return digest(
    JSON.stringify([
      scope,
      config.projects,
      config.newProjectRoot,
      { provider, model, effort: effort ?? "low" },
    ]),
  );
}

// A native Pi transcript can only accept one turn at a time. Independent
// projects and models remain concurrent. A rejected turn cannot poison its tail.
const tails = new Map();
export async function inHomeSession(state, session, run) {
  const key = JSON.stringify([state, session]);
  const previous = tails.get(key) ?? Promise.resolve();
  const turn = previous.then(run);
  const tail = turn.then(
    () => {},
    () => {},
  );
  tails.set(key, tail);
  try {
    return await turn;
  } finally {
    if (tails.get(key) === tail) tails.delete(key);
  }
}

// These are host-defined schema names, never model output. A new schema is
// isolated until its transcript policy is explicitly reviewed.
export function usesHomeTranscript(name, separatePlanner) {
  return (
    name === "home_intake" ||
    name === "home_update" ||
    (name === "propose_workspace_plan" && !separatePlanner)
  );
}

export function reviewedHints(hints, expected) {
  return expected === undefined || digest(JSON.stringify(hints)) === expected;
}
