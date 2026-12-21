/** A clarification is data only. It cannot authorize an operation. */
export function canContinueInput(
  parked: boolean,
  answered: boolean,
  current: boolean,
  enabled: boolean,
  capacity: boolean,
) {
  return parked && answered && current && enabled && capacity;
}
export function failureRoute(
  kind: "auth" | "permission" | "transient" | "unknown",
  retries: number,
  safe: boolean,
) {
  if (kind === "auth" || kind === "permission") return "owner";
  return kind === "transient" && safe && retries < 2 ? "retry" : "review";
}
export function impact(
  tasks: Record<string, { spec: { dependsOn?: { taskId: string }[] } }>,
  id: string,
) {
  const children = new Map<string, string[]>();
  for (const [key, task] of Object.entries(tasks)) {
    for (const { taskId } of task.spec.dependsOn ?? []) {
      const list = children.get(taskId);
      if (list) list.push(key);
      else children.set(taskId, [key]);
    }
  }
  const seen = new Set([id]);
  for (const target of seen)
    for (const child of children.get(target) ?? []) seen.add(child);
  return seen.size - 1;
}
/** Only one search suggestion per run. A new question always gets an owner decision. */
export function maySuggestSearch(
  access: boolean,
  first: boolean,
  advised: boolean,
) {
  return !access && first && advised;
}
