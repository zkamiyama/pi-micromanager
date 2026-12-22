import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { WorkflowReports } from "../dist/automation/workflow-reports.js";

test("A lost refresh after applying an answer cannot turn its receipt into a failure", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "answer-delivery-"));
  const path = join(dir, "ledger.sqlite");
  const ledger = new AutopilotLedger(path);
  const packets = [];
  let available = true, failures = 0, actions = 0;
  const state = {
    auto: { enabled: false, generation: 2, status: "Paused by operator", config: {} },
    workflow: { definition: { id: "wf" }, revision: 3, tasks: {}, amendments: [] },
    approvals: [],
  };
  const router = new WorkflowReports(path, {
    projectId: "project", workspaceId: "workspace",
    origin: () => ({ requestedBy: "home", requestId: "batch", conversationId: "owner" }),
    deliver: packet => { packets.push(packet); return true; },
  }, async () => {
    if (!available) throw Error("Refresh unavailable");
    return state;
  }, () => { failures++; });
  t.after(async () => {
    await router.close();
    ledger.close();
    rmSync(dir, { recursive: true, force: true });
  });
  router.bind("wf");
  const report = await router.refresh("wf");
  const request = { ...report.posts[0], workflowId: "wf", conversationId: "owner", choice: "resume" };
  const apply = async () => {
    actions++;
    state.auto.enabled = true;
    state.auto.generation++;
    available = false;
  };
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await router.answer(request, apply), { choice: "resume", recorded: true });
  assert.equal(actions, 1);
  assert.equal(failures, 1);
  assert.equal(router.acknowledged("wf"), undefined);
  assert.equal(packets.length, 1);
  available = true;
  await router.retry();
  assert.equal(router.acknowledged("wf"), packets[1].sequence);
  assert.deepEqual(packets[1].posts, []);
  assert.deepEqual(packets[1].history.map(r => r.id), [request.id]);
});
