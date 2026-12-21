/** UI admission predicates. Server-side checks still validate authority and current state. */
export function available(phase: string): boolean {
  return ["finished", "cancelled", "needs_attention"].includes(phase);
}
export function canDecide(
  selected: string,
  r: { workflowId: string; state: string },
): boolean {
  return selected === r.workflowId && r.state === "pending";
}
export function editTest<T extends Record<string, unknown>>(
  config: T,
  file: string,
  args: string[],
) {
  return { ...config, test: { ...(config.test as object), file, args } };
}
