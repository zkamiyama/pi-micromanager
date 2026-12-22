import { WorkflowStore } from "../dist/core/store.js";
import { randomUUID } from "node:crypto";
export function demoHost() {
  const db = new WorkflowStore(":memory:");
  const scope = ["demo", "sandbox"],
    id = "billing";
  const def = {
    id,
    title: "Improve invoice printing",
    maxQcRounds: 3,
    maxParallelByRole: {
      planner: 1,
      architect: 1,
      implementer: 4,
      reviewer: 2,
    },
    tasks: [
      ["schema", "Format billing details"],
      ["api", "Wrap long addresses"],
      ["ui", "Adjust print preview"],
      ["tests", "Test long addresses"],
    ].map(([id, title], i) => ({
      id,
      title,
      description: [
        "Use a consistent format for postal codes, addresses and building names.",
        "Keep addresses of three lines or more inside the print area.",
        "Match the preview and print margins on portrait A4 pages.",
        "Wait for address wrapping and print preview to pass QC.",
      ][i],
      kind: "implementation",
      role: "implementer",
      dependsOn: (i === 0 ? [] : i === 3 ? ["api", "ui"] : ["schema"]).map(
        (taskId) => ({ taskId, gate: "qc_passed" }),
      ),
    })),
  };
  const seed = db.create(...scope, def);
  let revision = seed.revision;
  for (const action of [
    { type: "start", taskId: "schema" },
    {
      type: "implementation_finished",
      taskId: "schema",
      headSha: "simulation-1",
      criteriaRevision: 0,
      testsPassed: true,
    },
    {
      type: "qc_finalized",
      taskId: "schema",
      headSha: "simulation-1",
      criteriaRevision: 0,
      attempt: 1,
      runId: "demo-qc",
      verdict: "pass",
    },
    { type: "start", taskId: "ui" },
  ]) {
    db.act(...scope, id, revision++, randomUUID(), action);
  }
  return {
    label: "example / billing",
    models: [],
    destinations: [],
    close: () => db.close(),
    request(op, i) {
      switch (op) {
        case "list":
          return db.list(...scope);
        case "create":
          return db.create(...scope, i);
        case "get":
          return db.get(...scope, i);
        case "act":
          return db.act(
            ...scope,
            i.workflowId,
            i.expectedRevision,
            i.commandId,
            i.action,
          );
        case "auto.quick.status":
          return { goals: [], profile: null };
        case "auto.status":
          return null;
        case "auto.permissions":
          return { approvals: [], publication: [], convergence: [] };
        case "agents.list":
          return [];
        case "auto.journal":
          return {
            runs: [],
            screenshots: [],
            events: db.get(...scope, i.workflowId).events,
          };
        default:
          throw Error("External actions are disabled in the demo.");
      }
    },
  };
}
