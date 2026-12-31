// Compare Lean's observable decisions with the real plugin helpers, the
// scheduler and the host read models. No provider or HTTP calls are needed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hasSettlementSibling, recheckTransition, recoveryRunId } from "../dist/automation/report-recovery.js";
import { preserveSibling } from "../dist/automation/local-yolo.js";
import { questions } from "../dist/automation/report-projection.js";
import { launchState, reviewForRetry, revisionChoices } from "../roam/draft-state.ts";
import { confirmedProject, dispatchGoal, resolveOrder } from "../roam/order-intent.ts";
import { launchOutcome } from "../studio/launch-diagnostics.mjs";
import { roamDashboard } from "../studio/roam.mjs";

const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "RoamTransitions.lean"], {
  cwd: new URL(".", import.meta.url), encoding: "utf8",
}).trim().split("\n");
const control = c => ({ enabled: c === "enabled", settling: c === "settling" });
const yes = s => s === "true";
const bit = (i, n) => Boolean(Number(i) & (1 << n));

// Use the same opaque data under every classification. The context-only
// quote must not authorize a run, even when it occurs in the assembled goal.
function checkDispatch(target, intent, n, m, evidence, expected, row) {
  const words = n > 3 ? "abc🧭".padEnd(n, "x") : "abc".slice(0, n);
  const context = m ? "context".padEnd(m, "y") : "";
  const goal = context ? words + "\n\nReferenced work: " + context : words;
  for (const pad of ["", " \n\t\u3000\u00a0"]) {
    const result = dispatchGoal(pad + words + pad, {
      target, intent, basis: "direct", mode: "default", evidence: pad + evidence + pad, context: pad + context + pad,
    });
    assert.equal(result, expected ? goal : undefined, row);
  }
}

function graph() {
  const spec = { id: "tax", title: "Tax", kind: "implementation", role: "implementer", dependsOn: [] };
  const task = { spec, attempts: 2, qcRounds: 1, status: "running" };
  return { definition: { id: "bill", title: "Bill", tasks: [spec], maxQcRounds: 4 },
    tasks: { tax: task }, revision: 3, amendments: [] };
}
function dashboard(data) {
  return roamDashboard({
    execute(op) {
      assert.equal(op, "overview");
      return { projects: [{ id: "app", tasks: [data] }] };
    },
    activityHost: () => ({
      request(op) {
        if (op === "agents.list") return data.runs;
        if (op === "auto.report.state") return { workflow: data.workflow, auto: data };
        assert.equal(op, "agents.history");
        return [];
      },
    }),
    activityHome: () => data.home,
  }, "workspace", () => assert.fail("Read scheduled work"));
}
async function checkResume(state, i, expected, row) {
  const workflow = graph();
  const status = (bit(i, 1) ? "Paused for supervisor review of tax. " : "") +
    (bit(i, 0) ? "Run x requires manual reconciliation" : "Paused by operator");
  const auto = { ...control(state), config: { maxAttempts: 4 }, status };
  const posts = questions({ auto, workflow, approvals: [] });
  if (!bit(i, 2) && !bit(i, 3))
    assert.equal(posts.some(p => p.options.some(o => o.id === "resume")), expected, row);
  if (bit(i, 2)) posts.push({ kind: "review" });
  if (bit(i, 3)) posts.push({ kind: "complete" });
  const host = dashboard({ ...auto, generation: 1, workflow, approvals: [], home: { posts } });
  assert.equal((await host.snapshot()).flows[0].canResume, expected, row);
}
async function worker(state, i, count, role, row) {
  const workflow = graph();
  const qc = bit(i, 3);
  if (qc) Object.assign(workflow.tasks.tax, { status: "awaiting_qc", pendingWork: { attempt: 2 } });
  workflow.amendments.push({ id: "case", targetTaskId: "tax", status: bit(i, 1) ? "planning" : "cancelled" });
  const base = { workflowId: "bill", taskId: "tax", requestId: "auto:work", phase: "running" };
  const primary = { ...base, sessionId: "work", seat: qc ? "qc" : "implementer",
    runId: (qc ? "qc-tax-" : "impl-tax-") + (bit(i, 0) ? "2" : "1") };
  if (state === "ended") primary.phase = "settled";
  if (state === "waiting" || state === "queued") primary.inputState = state;
  if (state === "stopping") primary.abortRequested = 1;
  const runs = [primary, { ...base, seat: "planner", runId: "plan-case", sessionId: "plan",
    phase: bit(i, 2) ? "running" : "settled" }];
  if (bit(i, 4)) runs.reverse();
  const host = dashboard({ workflow, generation: 1, enabled: false, approvals: [], runs, home: { posts: [] } });
  const { instance, flows: [flow] } = await host.snapshot();
  const [step] = flow.steps;
  assert.deepEqual([step.active, step.role], [count, role], row);
  const batch = await host.activity()({ instance, project: "app", workflowId: "bill", revision: 3, generation: 1 });
  assert.equal(batch.rows.filter(r => r.live).length, count, row);
}

const seen = new Set();
for (const row of rows) {
  const [kind, a, b, c, d, e, f] = row.split(" ").map(s => s.split(".").at(-1));
  const key = kind === "dispatch" ? [kind, a, b, c, d, e].join("/") :
    [kind, a, ...(["worker", "resume", "sibling", "recheck"].includes(kind) ? [b] : []),
    ...(kind === "recheck" ? [c] : [])].join("/");
  assert(!seen.has(key), row);
  seen.add(key);
  switch (kind) {
    case "keepSibling":
      assert.equal(preserveSibling(...[0,1,2,3,4].map(i => bit(a,i))), yes(b), row);
      break;
    case "reported_start": {
      const id = "48502bcb-e2fb-40cc-b4dc-1af4563a9c33";
      const batch = "b" + (bit(a,1) ? id : "other");
      const workflowId = `wk-${batch}-${bit(a,2) ? 0 : 1}`;
      const result = { project: "app", workflowId, started: bit(a,3),
        ...(!bit(a,3) && {error: "not confirmed"}) };
      const receipt = {batch, launch: {results:[result]}};
      const count = bit(a,0) ? (bit(a,4) ? 1 : 2) : undefined;
      assert.equal(launchOutcome(id, count, receipt) === "started", yes(b), row);
      break;
    }
    case "confirmed": {
      const anchor = "invoices parser / YOLO";
      const proposal = "Only local changes.\n" + anchor;
      for (const words of ["実行してYOLO", "Oui, on y va", "👍"]) {
        const accepted = resolveOrder(words, [], {
          target: "task_graph", intent: bit(a,0) ? "run_now" : "deferred",
          basis: bit(a,7) ? "accept" : "direct",
          evidence: bit(a,1) ? words : "another reply",
          context: bit(a,6) ? anchor : "different invoices parser / YOLO",
          mode: "yolo", modeEvidence: bit(a,5) ? "YOLO" : "not there",
          project: bit(a,4) ? "invoices" : "other",
        }, bit(a,2) ? proposal : undefined);
        const projects = bit(a,3) ? ["invoices"] : ["invoices", "parser"];
        const selected = accepted?.confirmed && confirmedProject(proposal, projects, accepted.project);
        assert.equal(selected, yes(b) ? "invoices" : undefined, row);
        if (selected) assert.equal(accepted.text, words + "\n\nReferenced work: " + proposal, row);
      }
      break;
    }
    case "dispatch":
      checkDispatch(a, b, Number(c), Number(d), e, yes(f), row);
      break;
    case "retry": {
      const copy = { ticket: "preview", part: "a,b", declined: true };
      const retry = reviewForRetry(bit(a,0) ? copy : undefined, bit(a,1) ? "preview" : "new", bit(a,2) ? "a,b" : "b,a");
      assert.equal(retry, yes(b) ? copy : undefined, row);
      break;
    }
    case "choices":
      assert.deepEqual(revisionChoices(bit(a,0), bit(a,1), bit(a,2)), { manual: yes(b), declined: yes(c) }, row);
      break;
    case "launch":
      assert.deepEqual(launchState(a === "restored" ? undefined : a),
        { pending: yes(b), polling: yes(c), review: yes(d), keepSource: yes(e) }, row);
      break;
    case "resume":
      await checkResume(a, b, yes(c), row);
      break;
    case "recheck":
      assert.equal(recheckTransition(control(a), yes(b), c === "absent" ? undefined : c), d, row);
      break;
    case "sibling": {
      const failed = recoveryRunId("qc-tax-2");
      const runId = bit(b,0) ? (bit(b,2) ? "qc-other-1" : "impl-other-1") : bit(b,2) ? failed : "qc-tax-2";
      const other = { runId, requestId: bit(b,1) ? "auto:run" : "manual", phase: a };
      assert.equal(hasSettlementSibling(a === "absent" ? [] : [other], failed), a !== "absent" && yes(c), row);
      break;
    }
    case "worker":
      await worker(a, b, Number(c), d, row);
      break;
    default: assert.fail(row);
  }
}
assert.equal(seen.size, 32 + 32 + 256 + 8 + 8 + 4 * 4 * 6 * 2 * 3 + 10 + 48 + 66 + 88 + 160);
console.log(seen.size, "Lean / Roam dispatch, consent, live work, recovery and scheduling cases passed");
