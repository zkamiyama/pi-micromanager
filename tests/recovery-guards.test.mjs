import test from "node:test";
import assert from "node:assert/strict";
import { newWorkflow, applyAction } from "../dist/core/workflow.js";
const time = "2026-12-21T01:02:03Z";
function act(g, type, fields = {}) {
  return JSON.parse(JSON.stringify(applyAction(g, { type, ...fields }, time)));
}
const task = (id, dependsOn = []) => ({
  id,
  title: id,
  kind: "implementation",
  role: "implementer",
  dependsOn,
});
const proof = { taskId: "a", headSha: "a".repeat(40), criteriaRevision: 1 };
const agents = [
  { id: "one", model: "review", title: "Read", role: "reviewer" },
];

test("72 hold, stale QC and downstream release combinations survive a round trip", () => {
  let checked = 0;
  for (const gate of ["completed", "qc_passed", "integrated", "qc_finalized"])
    for (const verdict of ["pass", "fail", "inconclusive"])
      for (const maxQcRounds of [1, 2])
        for (const plan of ["plan_before", "plan_after", "cancel"]) {
          const def = {
            id: "g",
            title: "jobs",
            maxQcRounds,
            maxParallelByRole: {
              planner: 1,
              architect: 1,
              implementer: 3,
              reviewer: 3,
            },
            tasks: [task("a"), task("b", [{ gate, taskId: "a" }]), task("z")],
          };
          let g = newWorkflow(def, time);
          g = act(g, "start", { taskId: "a" });
          g = act(g, "request_intervention", {
            interventionId: "hold",
            targetTaskId: "a",
            afterQcRunId: "next",
            instruction: "Check",
          });
          const prepare = (g) =>
            act(g, "plan_intervention", {
              interventionId: "hold",
              rationale: "Check",
              agents,
            });
          if (plan === "plan_before") g = prepare(g);
          g = act(g, "implementation_finished", { ...proof, testsPassed: true });
          const qc = { ...proof, runId: "qc-a-1", attempt: 1, verdict };
          for (const bad of [
            { headSha: "b".repeat(40) },
            { attempt: 2 },
            { criteriaRevision: 2 },
          ])
            assert.throws(() => act(g, "qc_finalized", { ...qc, ...bad }), {
              code: "stale_qc",
            });
          g = act(g, "qc_finalized", qc);
          assert.equal(g.tasks.a.status, "held");
          assert.equal(g.tasks.b.status, "blocked");
          assert.equal(g.tasks.z.status, "ready");
          assert.throws(() => act(g, "start", { taskId: "b" }));
          assert.throws(() => act(g, "integrate", { taskId: "a" }));
          assert.throws(() => act(g, "prepare_final_integration"));
          if (plan === "cancel")
            g = act(g, "cancel_amendment", { amendmentId: "hold" });
          else {
            if (plan === "plan_after") g = prepare(g);
            assert.throws(() =>
              act(g, "resume_after_diagnosis", {
                amendmentId: "hold",
                decision: "accept_pass",
              }),
            );
            for (const taskId of ["diag-hold-one", "synthesis-hold"])
              g = act(act(g, "start", { taskId }), "complete", { taskId });
            if (verdict === "pass")
              g = act(g, "resume_after_diagnosis", {
                amendmentId: "hold",
                decision: "accept_pass",
              });
            else {
              assert.throws(() =>
                act(g, "resume_after_diagnosis", {
                  amendmentId: "hold",
                  decision: "accept_pass",
                }),
              );
              if (maxQcRounds === 1) {
                assert.throws(
                  () =>
                    act(g, "resume_after_diagnosis", {
                      amendmentId: "hold",
                      decision: "rework",
                    }),
                  { code: "budget_exhausted" },
                );
                g = act(g, "extend_qc_budget", {
                  taskId: "a",
                  maxRounds: 2,
                  reason: "one extra",
                });
              }
              g = act(g, "resume_after_diagnosis", {
                amendmentId: "hold",
                decision: "rework",
              });
            }
          }
          assert.equal(
            g.tasks.b.status,
            gate === "qc_finalized" ||
              (verdict === "pass" && gate !== "integrated")
              ? "ready"
              : "blocked",
          );
          checked++;
        }
  assert.equal(checked, 72);
});
