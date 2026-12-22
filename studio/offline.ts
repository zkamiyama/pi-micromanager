import { ui } from "./language";
import {
  applyAction,
  newWorkflow,
  type WorkflowInstance,
} from "../src/core/workflow";
declare const __SAMPLE__: WorkflowInstance;
const initial = __SAMPLE__;
const items = new Map([[initial.definition.id, initial]]);
export function offline(op: string, i: any) {
  const w = items.get(i.workflowId || initial.definition.id);
  const now = new Date().toISOString();
  if (op === "snapshot")
    return {
      demo: true,
      project: "example / billing",
      models: [],
      destinations: [],
      quick: { goals: [], profile: null },
      runs: [],
      workflow: w,
      workflows: Array.from(items.values(), (v) => ({
        id: v.definition.id,
        title: v.definition.title,
      })),
      permissions: { approvals: [], publication: [] },
      journal: { events: w?.events ?? [], runs: [], screenshots: [] },
    };
  if (op === "create") {
    const n = newWorkflow(i, now);
    if (items.has(n.definition.id)) throw Error(ui("This ID is already in use.", "既存のIDです"));
    items.set(n.definition.id, n);
    return n;
  }
  if (
    op === "act" &&
    w &&
    i.workflowId === w.definition.id &&
    i.expectedRevision === w.revision
  ) {
    const n = applyAction(w, i.action, now);
    items.set(w.definition.id, n);
    return n;
  }
  throw Error(ui("This action is unavailable in the demo.", "この操作はデモで利用できません"));
}
