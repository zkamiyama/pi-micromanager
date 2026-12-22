import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { questions } from "../dist/automation/report-projection.js";
import { graph, act, compare, original, review, held, snapshot, close } from "../tests/helpers/owner-dag.mjs";

const cases = execFileSync("lean", ["--run", "OwnerDecision.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");
assert.equal(new Set(cases).size, 184);

function checkReview(scope, verdict, bits, allowed, offered) {
  const initial = graph("qc_finalized");
  const g = held(
    scope === "ordinary" ? initial : compare(initial, scope === "remaining" ? 2 : 1),
    original,
    verdict,
  );
  // Perturb a persisted hold and the independent report ledger. Stale or
  // unfinished evidence may not authorize a decision after reconnection.
  if (!(bits & 1)) g.tasks[original].attempts++;
  if (!(bits & 2)) g.amendments[0].afterQcRunId = "another-review";
  if (!(bits & 4)) g.tasks["synthesis-check"].status = "running";
  const state = snapshot(g);
  if (!(bits & 8)) state.diagnoses = [];
  assert.equal(
    questions(state).some((p) => p.options.some((o) => o.id === "close_failed")),
    offered,
  );
  if (!allowed) {
    assert.throws(
      () => close(g),
      (e) => ["blocked", "invalid_transition"].includes(e.code),
    );
    return;
  }
  const out = close(g);
  assert.equal(out.tasks[original].status, "needs_human");
  assert.equal(out.tasks[original].attempts, g.tasks[original].attempts);
  assert.equal(out.tasks.child.status, "blocked");
  assert.equal(out.contests[0].winner, undefined);
}

function checkGate(parent, gate, current, expected, kind) {
  const before = graph(gate, kind);
  let g;
  if (parent === "undecided") {
    // Include old comparisons opened before dependent checks were enforced.
    g = compare(graph(gate));
    g.tasks.child.spec = g.definition.tasks[1] = before.tasks.child.spec;
  } else g = before;
  g =
    parent === "held"
      ? held(g, original, "pass")
      : review(g, original, parent === "failed" ? "fail" : "pass");
  if (parent === "integrated") g = act(g, "integrate", { taskId: original });
  if (current) assert.equal(g.tasks.child.status === "ready", expected);
  else g.tasks[original].attempts++;
  // Even if persisted readiness is outdated, check the gate again at dispatch.
  g.tasks.child.status = "ready";
  const start = () => act(g, "start", { taskId: "child" });
  if (expected) assert.equal(start().tasks.child.status, "running");
  else assert.throws(start, { code: "blocked" });
}

for (const line of cases) {
  const [mode, left, right, value, expected, offered] = line.split(" ");
  const a = left.split(".").at(-1),
    b = right.split(".").at(-1);
  if (mode === "review") checkReview(a, b, Number(value), expected === "true", offered === "true");
  else {
    assert.equal(mode, "gate");
    for (const kind of ["implementation", "diagnosis", "synthesis"])
      checkGate(a, b, value === "true", expected === "true", kind);
  }
}
console.log("144 diagnosis decisions and 120 dependent admissions matched Lean");
