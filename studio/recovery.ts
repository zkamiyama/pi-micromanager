import { ui } from "./language";
import { create } from "zustand";

export type QuickAttempt = {
  requestId: string;
  goal: string;
  expectedProfileVersion: string | null;
  origin: string | null;
};
export type ProposalRef = { draftWorkflowId: string; runId: string };
export type PlanAttempt = {
  requestId: string;
  goal: string;
  provider: string;
  model: string;
  origin: string | null;
  ref: ProposalRef | null;
};
export type InstructionAttempt = { requestId: string; mode: string; textHash: string };
export type Creation = { id: string; description: string };
export type SettingsDraft = { base: string | number | null; text: string };
type Value = QuickAttempt | PlanAttempt | InstructionAttempt | Creation | SettingsDraft | string | null;
type Update = [string, Value];
type Record = { key: string; revision: string; value: Value };
type Api = (op: string, input: unknown) => Promise<any>;
export const slot = (...scope: (string | null)[]) => JSON.stringify(scope);
export const quickSlot = slot("quick");
export const planSlot = slot("plan");
const values = create(() => new Map<string, Value>());
export function useRecord<T extends Value>(key: string) {
  return values((drafts) => drafts.get(key) as T | undefined);
}
export const readQuick = () => values.getState().get(quickSlot) as QuickAttempt | undefined;
export const useUnassigned = () => values((drafts) =>
  ["goal", "localGoal", "planner", "import", "creation"].some((field) =>
    drafts.has(slot(field, null))) ||
  (drafts.get(quickSlot) as QuickAttempt | undefined)?.origin === null ||
  (drafts.get(planSlot) as PlanAttempt | undefined)?.origin === null);

function apply(updates: Update[]) {
  values.setState((previous) => {
    const copy = new Map(previous);
    for (const [key, value] of updates) {
      if (value === null) copy.delete(key);
      else copy.set(key, value);
    }
    return copy;
  }, true);
}

let post: Api | undefined;
let writer: string;
let serial = 0;
const versions = new Map<string, string>();
const latest = new Map<string, number>();
const writing = new Set<string>();
const errors = new Map<string, string>();
export const useRecovery = create(() => ({
  state: "idle" as "idle" | "writing" | "saved" | "failed", reason: "",
}));

// Bootstrap once, before mounting editable controls. A failed read cannot
// masquerade as an empty workspace and issue a second identity.
export async function recover(api: Api) {
  const result = await api("recovery.read", {});
  if (result?.enabled === false) return;
  if (!result?.enabled || !Array.isArray(result.records)) throw Error(ui("Could not load drafts.", "下書きを確認できません。"));
  const records: Record[] = result.records;
  writer = crypto.randomUUID();
  post = api;
  for (const record of records) versions.set(record.key, record.revision);
  const live = records.filter((record) => record.value !== null);
  apply(live.map(({ key, value }) => [key, value]));
  // The host returns newest edits first. Include an explicit null origin,
  // even if another tab created the first workflow in the meantime.
  for (const { key, value } of live) {
    const [kind, workflow, task] = JSON.parse(key);
    if (kind === "settings" && workflow?.startsWith("workflow:"))
      return { origin: workflow.slice("workflow:".length), page: "settings" };
    if (kind === "plan" || kind === "quick")
      return { origin: (value as QuickAttempt | PlanAttempt).origin, page: "new" };
    if (["localGoal", "goal", "import", "creation", "planner"].includes(kind))
      return { origin: workflow, page: "new" };
    if (["message", "instruction", "investigation", "reason", "budget"].includes(kind))
      return { origin: workflow, task, page: "Orchestra" };
  }
}

// Autosave starts on input. No timer or unload event is required to get
// the latest edit onto the wire. Track each slot across reordered replies.
export async function commit(updates: Update[], optimistic = false) {
  if (optimistic) apply(updates);
  if (!post) {
    if (!optimistic) apply(updates);
    return;
  }
  const n = ++serial;
  const changes = updates.map(([key, value]) => {
    writing.add(key);
    errors.delete(key);
    latest.set(key, n);
    return { key, value, base: versions.get(key) ?? null };
  });
  useRecovery.setState({ state: "writing" });
  try {
    const receipt = await post("recovery.write", { writer, serial: n, changes });
    if (receipt?.writer !== writer || receipt.serial !== n ||
        typeof receipt.revision !== "string" || !receipt.revision)
      throw Error("Missing save receipt");
    if (changes.some(({ key }) => latest.get(key) !== n))
      throw Error("Recovery record changed");
    for (const { key } of changes) versions.set(key, receipt.revision);
    if (!optimistic) apply(updates);
  } catch (e) {
    const reason = String(e).includes("Recovery record changed")
      ? ui("Your draft changed elsewhere. Copy your text before reloading.", "別の画面で内容が変わりました。入力をコピーしてから再読み込みしてください。")
      : ui("Check your connection and input length.", "接続と入力の長さを確認してください。");
    for (const { key } of changes) if (latest.get(key) === n) errors.set(key, reason);
    throw Error(ui("Could not save the draft. ", "下書きを保存できません。") + reason);
  } finally {
    for (const { key } of changes) if (latest.get(key) === n) writing.delete(key);
    useRecovery.setState({
      state: errors.size ? "failed" : writing.size ? "writing" : "saved",
      reason: errors.values().next().value ?? "",
    });
  }
}

export function editRecord(key: string, value: Value) {
  // The recovery indicator reports failures without rolling back the editor.
  void commit([[key, value]], true).catch(() => {});
}

export function useDraft(scope: (string | null)[], initial = "") {
  const key = slot(...scope);
  const value = useRecord<string>(key) ?? initial;
  function write(next: string) {
    editRecord(key, next === initial ? null : next);
  }
  return [value, write] as const;
}

// Check both reviewed fields at reservation and at acknowledgement. An edit
// to timing alone in a second tab must also protect the draft from clearing.
export function saveInstruction(
  phase: "reserve" | "acknowledge", target: (string | null)[],
  message: string, attempt: InstructionAttempt,
) {
  const records = values.getState();
  const text = slot("message", ...target);
  const timing = slot("delivery", ...target);
  const instruction = slot("instruction", ...target);
  const accepted = phase === "acknowledge";
  if (records.get(text) !== message || (records.get(timing) ?? "steer") !== attempt.mode ||
      (accepted && records.get(instruction) !== attempt))
    throw Error(ui("The instruction changed. Check the run history.", "指示が変わりました。実行履歴を確認してください。"));
  return commit([
    [text, accepted ? null : message],
    [timing, attempt.mode === "steer" ? null : attempt.mode],
    [instruction, accepted ? null : attempt],
  ]);
}

// Save a receipt and the edit it describes in one transaction. A reply
// cannot consume text entered after dispatch, even on the same page.
export function retire(key: string, expected: Value, draftKey?: string, text?: string) {
  const entries = values.getState();
  if (entries.get(key) !== expected) throw Error(ui("Your request changed. Check its status.", "依頼が変わりました。受付状況を確認してください。"));
  const updates: Update[] = [[key, null]];
  if (draftKey && entries.get(draftKey) === text) updates.push([draftKey, null]);
  return commit(updates);
}
