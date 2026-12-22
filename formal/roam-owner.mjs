// Cross-check a real Studio projection and the same pure functions the Roam
// components call. The SDK page tests exercise rendering and event delivery.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { questions } from "../dist/automation/report-projection.js";
import { afterWrite, listState, workSummary, writeState } from "../roam/owner-state.ts";
import { roamDashboard } from "../studio/roam.mjs";

const lines = execFileSync("lean", ["-DwarningAsError=true", "--run", "RoamOwner.lean"], {
  cwd: new URL(".", import.meta.url), encoding: "utf8",
}).trim().split("\n");

async function canReview(index) {
  const bit = n => Boolean(index & (1 << n));
  const spec = { id: "build", title: "Build", kind: "implementation", role: "implementer",
    description: bit(7) ? "Read local files" : "Bearer private", acceptanceCriteria: ["Offline"], dependsOn: [] };
  const workflow = { revision: 1, definition: { title: "Reports", id: "flow", tasks: [spec], maxQcRounds: 2 },
    tasks: { build: { spec, attempts: 0, qcRounds: 0, status: "ready" } },
    contests: [{ candidates: [{ id: "build", approach: "Use a template" }] }] };
  const auto = { enabled: true, generation: 1 };
  const approvals = [{ id: "approval", action: "git.commit", workflowId: "flow", taskId: "build",
    target: "local", runId: "impl-build-1", headSha: "pre-commit", state: "pending" }];
  const [post] = questions({ workflow, auto, approvals });
  if (!bit(0)) post.title = "Another step";
  if (!bit(1)) post.requirements = "Publish";
  if (!bit(2)) post.criteria = [];
  if (!bit(3)) post.approach = "Other approach";
  if (!bit(4)) post.approval.target = "other";
  if (!bit(9)) post.options.pop();
  const home = { reconciling: !bit(10), posts: [{ ...post, revision: +bit(5), generation: +bit(6), id: "a".repeat(64) }] };
  const data = { workflow, ...auto, approvals, home, publication: !bit(8) };
  const service = roamDashboard({
    execute(op) {
      assert.equal(op, "overview");
      return { projects: [{ id: "project", tasks: [data] }] };
    },
  }, "workspace", () => assert.fail("Reading a review changed Studio"));
  const { instance, flows: [flow] } = await service.snapshot();
  const result = await service.owner.request({ op: "home.cards", instance,
    payload: JSON.stringify({ project: "project", workflowId: "flow" }) });
  // During reconciliation or revision skew Home withdraws the entire card.
  assert.equal(result.ok, bit(5) && bit(6) && bit(10), "Home availability at " + index);
  const card = result.ok && JSON.parse(result.value).cards[0];
  const accepted = Boolean(flow.approvals[0].token);
  assert.equal(accepted, card && card.options.length === 2, "DAG/Home disagreement at " + index);
  return accepted;
}

const seen = new Set();
for (const line of lines) {
  assert(!seen.has(line), line);
  seen.add(line);
  const [kind, a, b, c, d, e, f] = line.split(" ");
  switch (kind) {
    case "write": {
      const owner = a === "3" ? undefined : a;
      assert.equal(writeState(owner, b), c, line);
      assert.equal(afterWrite(owner, b) ?? "3", d, line);
      break;
    }
    case "list":
      assert.equal(listState(+a, b === "true"), c, line);
      break;
    case "work": {
      const step = (status, value) => value === "3" ? { status } : { status, active: +value };
      assert.deepEqual(workSummary([step(a, b), step(c, d)]), { running: +e, attention: f === "true" }, line);
      break;
    }
    case "review":
      assert.equal(await canReview(+a), b === "true", line);
      break;
    default: assert.fail(line);
  }
}
assert.equal(seen.size, 9 + 6 + 12 * 12 * 4 * 4 + 2048);
console.log(seen.size, "Lean / Roam overview, editor and approval cases passed");
