import { WorkflowStore } from "../dist/core/store.js";
import { randomUUID } from "node:crypto";
export function demoHost() {
  const db = new WorkflowStore(":memory:");
  const scope = ["demo", "sandbox"],
    id = "billing";
  const def = {
    id,
    title: "請求書の印刷レイアウトを改善",
    maxQcRounds: 3,
    maxParallelByRole: {
      planner: 1,
      architect: 1,
      implementer: 4,
      reviewer: 2,
    },
    tasks: [
      ["schema", "請求先のデータを整形"],
      ["api", "住所の折り返しを実装"],
      ["ui", "印刷プレビューを調整"],
      ["tests", "長い住所の回帰テスト"],
    ].map(([id, title], i) => ({
      id,
      title,
      description: [
        "郵便番号・住所・建物名を共通の形式にします。",
        "3行以上の住所も印刷範囲に収めます。",
        "A4縦でプレビューと印刷の余白を揃えます。",
        "実装とプレビューの両方がQCに合格すると開始できます。",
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
          throw Error("デモでは外部操作を実行できません");
      }
    },
  };
}
