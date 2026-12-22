/** The host scopes the list. Bind the action to exactly one live run in it. */
export function commandTarget(bindings, input) {
  if (!input.sessionId) return;
  const matches = bindings.filter((b) =>
    ["sessionId", "workflowId", "taskId", "runId"].every(
      (key) => b[key] && b[key] === input[key],
    ),
  );
  if (matches.length !== 1) return;
  const [match] = matches;
  if (match.phase !== "running") return;
  if (input.action !== "abort" && (match.inputState || match.abortRequested)) return;
  return match;
}
