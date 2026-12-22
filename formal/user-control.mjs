import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { WorkflowStore } from "../dist/core/store.js";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { AutopilotEngine } from "../dist/automation/engine.js";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { PermissionLedger } from "../dist/automation/permissions.js";
import { RecoverySupervisor } from "../dist/automation/recovery-supervisor.js";
import { incidentId } from "../dist/automation/recovery-log.js";
import { declinedStep } from "../dist/automation/report-projection.js";

const rows = execFileSync("lean", ["--run", "UserControl.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");
const ids = ["studio", "local", "dag"];
const profile = { provider: "faux", model: "writer" };
const config = {
  convergenceMode: "parallel",
  workspaces: { a: "a-root", b: "b-root" },
  reviewWorkspaces: { a: "a-check", b: "b-check" },
  models: {
    implementer: profile,
    planner: profile,
    architect: profile,
    qc: profile,
  },
  test: { file: "node", args: ["--test"] },
  maxAttempts: 5,
};
const context = {
  projectId: ids[0],
  orchestraWorkspaceId: ids[1],
  workflowId: ids[2],
  config,
};
const rework = {
  role: "architect",
  taskId: "a",
  failures: [{ runId: "impl-a-1", attempt: 1 }],
  level: 0,
  reason: "rework",
};

// Drive SQLite and the shipped scheduler. Only worker and test execution are simulated.
async function visit(mode, phase, stale, expected) {
  const store = new WorkflowStore(":memory:"),
    agents = new AgentRegistry(":memory:");
  const ledger = new AutopilotLedger(":memory:"),
    permissions = new PermissionLedger(":memory:", store, ledger);
  const state = () => ledger.get(...ids);
  const job = () => agents.getRun(...ids, "impl-a-1");
  const observed = [];
  const engine = new AutopilotEngine(store, agents, ledger, {
    async launch(j) {
      observed.push("dispatch");
      const reserve = { ...j, requestId: "auto:" + j.runId };
      agents.reserve(reserve);
      agents.assign(reserve, "session-" + j.runId);
      return agents.update(job(), "running");
    },
    async verify() {
      observed.push("collect");
      return {
        headSha: "a".repeat(40),
        clean: true,
        testsPassed: true,
        details: "ok",
      };
    },
  });
  try {
    store.create(ids[0], ids[1], {
      id: ids[2],
      title: "Owner control",
      maxQcRounds: 5,
      maxParallelByRole: {
        implementer: 2,
        reviewer: 1,
        planner: 1,
        architect: 1,
      },
      permissions: { actions: { "git.commit": "ask" } },
      tasks: (mode === "refused" ? ["a", "b"] : ["a"]).map((id) => ({
        id,
        title: id,
        kind: "implementation",
        role: "implementer",
        dependsOn: [],
      })),
    });
    ledger.save(...ids, config);
    ledger.setStatus(...ids, true, "Running");
    store.act(...ids, 0, "begin", { type: "start", taskId: "a" });
    if (phase !== "reserved") {
      await engine.tick(state());
      assert.equal(job().phase, "running");
      observed.length = 0;
      if (phase === "finished")
        agents.record(job(), {
          kind: "agent_settled",
          sequence: 1,
          at: 1,
          text: "Agent settled",
        });
    }
    const before = state();
    if (mode === "refused") {
      const ask = permissions.ensureCommit(...ids, "b", 1, "b-root");
      permissions.decide(ids[0], ids[1], ask.approval.id, "rejected", ids[2]);
    } else
      ledger.setStatus(...ids, mode === "running", mode, mode === "exhausted");
    await engine.tick(stale ? before : state());
    assert.deepEqual(observed, expected === "idle" ? [] : [expected]);
    assert.equal(state().enabled, mode === "running", state().status);
    if (expected === "collect") assert.equal(job().phase, "sealed");
    if (mode === "refused") {
      assert.equal(declinedStep(state(), permissions.list(...ids, true)), "b");
      assert.equal(
        permissions.ensureCommit(...ids, "b", 1, "b-root").decision,
        "deny",
      );
      assert.equal(permissions.hasPending(...ids), false);
    }
  } finally {
    await engine.stop();
    for (const x of [permissions, ledger, agents, store]) x.close();
  }
}

// Compare persisted recovery decisions and owner acknowledgements.
function resolve(status, resumed) {
  const ledger = new AutopilotLedger(":memory:");
  try {
    const graph = { tasks: { a: {} } };
    const current = () => ledger.get(...ids);
    ledger.save(...ids, config);
    ledger.setStatus(...ids, true, "Run");
    if (status !== "absent") {
      ledger.recovery.claim(current(), graph, rework);
      if (status !== "pending")
        ledger.recovery.finish(
          current(),
          rework,
          status === "failed" || status === "stale"
            ? status
            : { action: status, advice: "Review" },
        );
    }
    if (resumed) {
      ledger.setStatus(...ids, false, "Pause");
      ledger.setStatus(...ids, true, "Owner resumed");
    }
    const supervisor = new RecoverySupervisor({
      ledger,
      signal: new AbortController().signal,
    });
    try {
      const result = supervisor.result(current(), graph, rework);
      if (!result) return "absent";
      if (result.source === "operator-resume") return "host";
      return result.action === "pause" ? "paused" : "advice";
    } catch (error) {
      assert.match(error.message, /Unresolved recovery receipt/);
      return "blocked";
    }
  } finally {
    ledger.close();
  }
}

function reuse(n, separateQC) {
  const before = structuredClone(context);
  if (!separateQC) delete before.config.reviewWorkspaces;
  const c = structuredClone(before),
    i = structuredClone(rework);
  if (n & 1) c.config.workspaces.a = "moved";
  if (n & 2) (c.config.reviewWorkspaces ??= {}).a = "review";
  if (n & 4) c.config.models.architect = { ...profile, model: "refreshed" };
  if (n & 8) i.failures[0].runId = "impl-a-2";
  if (n & 16) i.level = 1;
  if (n & 32) i.phase = "return";
  if (n & 64) i.taskId = "b";
  if (n & 128) c.config.test.file = "npm";
  if (n & 256) {
    c.config.workspaces.extra = "docs";
    (c.config.reviewWorkspaces ??= {}).extra = "docs-check";
  }
  return incidentId(before, rework) === incidentId(c, i);
}

for (const row of rows) {
  const [kind, a, b, c, d] = row.split(" ").map((t) => t.split(".").at(-1));
  try {
    if (kind === "visit") await visit(a, b, c === "true", d);
    else if (kind === "resolve") assert.equal(resolve(a, b === "true"), c);
    else if (kind === "reuse") {
      for (const separateQC of [true, false])
        assert.equal(reuse(+a, separateQC), b === "true");
    } else throw Error(row);
  } catch (error) {
    throw Error(row, { cause: error });
  }
}
assert.equal(new Set(rows).size, 548);
console.log("Scheduling and owner control:", rows.length, "Lean cases");
