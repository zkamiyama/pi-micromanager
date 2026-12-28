import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { RunSafetyLedger, adviceKey } from "../dist/security/run-safety.js";
import {
  participantReader,
  participantRecords,
} from "../studio/roam-participants.mjs";

const scope = {
  projectId: "p",
  orchestraWorkspaceId: "main",
  workflowId: "graph",
};
const query = {
  instance: "local",
  project: "alpha",
  workflowId: "graph",
  revision: 4,
  generation: 2,
  offset: 0,
  previous: "",
};
const at = Date.parse("2026-05-01T00:00:00Z");
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "mm-graph-"));
  new AgentRegistry(join(dir, "agents.sqlite")).close();
  new AutopilotLedger(join(dir, "autopilot.sqlite")).close();
  new RunSafetyLedger(join(dir, "run-safety.sqlite")).close();
  const db = new DatabaseSync(join(dir, "agents.sqlite"));
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  db.prepare("ATTACH DATABASE ? AS ledger").run(join(dir, "autopilot.sqlite"));
  db.prepare("ATTACH DATABASE ? AS safety").run(join(dir, "run-safety.sqlite"));
  const workflow = {
    definition: { id: "graph" },
    revision: 4,
    tasks: {
      one: {
        status: "running",
        spec: { role: "implementer", kind: "implementation" },
        attempts: 3,
      },
    },
  };
  const active = [];
  const host = {
    label: "alpha",
    request(op, input) {
      if (op === "agents.list") {
        assert.equal(input.view, "active");
        return active;
      }
      if (op === "get") return workflow;
      assert.equal(op, "auto.status");
      return { generation: 2 };
    },
    participants: (id, offset, claim) =>
      participantRecords(dir, "p", "main", id, offset, claim),
  };
  const read = participantReader(
    { activityHost: (p) => p === "alpha" && host },
    "workspace",
    "local",
  );
  const run = (
    index,
    seat,
    runId,
    verdict,
    phase = "sealed",
    taskId = "one",
    kind = seat === "qc" ? "qc" : "implementation",
  ) => {
    const time = new Date(at + index).toISOString();
    const session = "durable:private-" + runId;
    db.prepare(
      `INSERT INTO execution_runs(project_id,orchestra_workspace_id,workspace_id,workflow_id,task_id,run_id,seat,request_id,session_id,phase,created_at,updated_at,latest_text,provider,model,effort,evidence_ref)
     VALUES('p','main','tree','graph',?,?,?,?,?,?,?,?,'hidden instructions','example','tiny','low','private-ref')`,
    ).run(taskId, runId, seat, "auto:" + runId, session, phase, time, time);
    const job = {
      ...scope,
      workspaceId: "tree",
      taskId,
      runId,
      kind,
      seat,
      headSha: "private-sha",
    };
    db.prepare(
      `INSERT INTO ledger.autopilot_launches VALUES('["p","main"]','graph',?,?,?)`,
    ).run(runId, JSON.stringify(job), time);
    if (phase !== "sealed") return;
    const action =
      seat === "qc"
        ? { type: "qc_finalized", taskId, runId, verdict, headSha: job.headSha }
        : { type: "implementation_finished", taskId, testsPassed: verdict };
    db.prepare(
      `INSERT INTO ledger.autopilot_prepared VALUES('["p","main"]','graph',?,?,?,?,'hidden report',?)`,
    ).run(runId, session, kind, JSON.stringify(action), time);
    db.prepare(
      `INSERT INTO ledger.autopilot_evidence VALUES('["p","main"]','graph',?,?,'private-ref',?,'hidden report',?)`,
    ).run(runId, session, kind, time);
  };
  const consult = (index, seat, incident, completed = true, requests = 1) => {
    const key = adviceKey(scope, incident);
    db.prepare(
      `INSERT INTO safety.safety_runs VALUES(?,'advice',?,?,0,?,'{"maxRunMs":1000}')`,
    ).run(key, at + index + 1000, requests, completed ? "completed" : null);
    for (let i = 1; i <= requests; i++)
      db.prepare(
        `INSERT INTO safety.model_usage(run_key,ordinal,project,workspace,workflow,seat,kind,provider,model) VALUES(?,?,'p','main','graph',?,'recovery','test','medium')`,
      ).run(key, i, seat);
  };
  return { db, run, read, consult, workflow, active, host };
}

test("One graph preserves independently sealed QC outcomes and rework without forwarding private payloads", async (t) => {
  const { db, run, read, active, workflow, host } = fixture(t);
  run(0, "implementer", "impl-one-1", true);
  run(1, "qc", "qc-one-1", "fail");
  run(2, "implementer", "impl-one-2", true);
  run(3, "qc", "qc-one-2", "fail");
  run(4, "implementer", "impl-one-3", false, "running");
  active.push({
    workflowId: "graph",
    taskId: "one",
    seat: "implementer",
    runId: "impl-one-3",
    phase: "running",
    connected: true,
  });
  const before = db.prepare("select total_changes() n").get().n;
  const page = await read(query);
  assert.deepEqual(
    page.items.map((x) => x.status),
    ["running", "fail", "tested", "fail", "tested"],
  );
  assert.equal(new Set(page.items.map((i) => i.key)).size, 5);
  assert.equal(page.items[2].model, "example/tiny (low)");
  assert.doesNotMatch(
    JSON.stringify(page),
    /private|hidden|durable|auto:|impl-one/,
  );
  assert.deepEqual(
    await participantReader(host, "standalone", "local")(query),
    page,
  );
  active[0].connected = false;
  assert.equal((await read(query)).items[0].status, "uncertain");
  active[0].inputState = "waiting";
  assert.equal((await read(query)).items[0].status, "waiting");
  workflow.tasks.one.attempts = 4;
  assert.equal((await read(query)).items[0].status, "uncertain");
  assert.equal(db.prepare("select total_changes() n").get().n, before);
  db.exec(
    `UPDATE ledger.autopilot_evidence SET session_id='other' WHERE run_id='qc-one-1'; UPDATE execution_runs SET model='Bearer hidden' WHERE run_id='qc-one-2'`,
  );
  const changed = await read(query);
  assert.equal(changed.items[3].status, "unverified");
  assert.equal(changed.items[1].model, "");
  for (const change of [
    { instance: "old" },
    { project: "beta" },
    { workflowId: "wrong" },
    { generation: null },
    { revision: 3 },
    { extra: 0 },
    { offset: 1 },
    { previous: "stale" },
  ])
    await assert.rejects(read({ ...query, ...change }));
  await assert.rejects(participantReader(host, "demo", "local")(query));
});

test("Only admitted consultations count, once each, with exact task links or explicit graph scope", async (t) => {
  const { db, run, read, consult } = fixture(t);
  run(0, "implementer", "impl-one-1", false);
  db.exec(`INSERT INTO safety.owner_questions(id,run_key,body,spent,source) VALUES('a','private-impl-one-1','hidden question',1,'owner');
  INSERT INTO ledger.recovery_calls VALUES('review','["p","main","graph"]','f','p','architect',1,'advise','hidden answer');
  INSERT INTO ledger.recovery_events VALUES('["p","main","graph"]','review','{"event":"review","taskId":"one","role":"architect"}');`);
  consult(1, "supervisor", "not-called", false, 0);
  assert.equal((await read(query)).items.length, 1);
  consult(2, "supervisor", "clarify-a");
  consult(3, "architect", "review", true, 2);
  consult(4, "supervisor", "elsewhere", false);
  run(5, "qc", "recheck-id", "inconclusive");
  run(6, "qc", "diagnose", null, "sealed", "old", "diagnosis");
  const { items } = await read(query);
  assert.deepEqual(
    items.reverse().map((x) => [x.task, x.seat, x.kind, x.status]),
    [
      ["one", "implementer", "implementation", "testFailed"],
      ["one", "supervisor", "consultation", "replied"],
      ["one", "architect", "consultation", "advise"],
      [null, "supervisor", "consultation", "unconfirmed"],
      ["one", "qc", "recheck", "inconclusive"],
      [null, "qc", "diagnosis", "sealed"],
    ],
  );
  assert.doesNotMatch(JSON.stringify(items), /hidden|review|private|clarify-a/);
});

test("Cursor crosses the live, inspector and 200-binding limits without dropping or repeating a session", async (t) => {
  const { db, run, read } = fixture(t);
  db.exec("BEGIN");
  for (let i = 0; i < 265; i++)
    run(i, "planner", "plan-" + i, null, "settled", "one", "planning");
  db.exec("COMMIT");
  let previous = "",
    all = [];
  for (const length of [128, 128, 9]) {
    const { items, more } = await read({
      ...query,
      offset: all.length,
      previous,
    });
    assert.equal(items.length, length);
    assert.equal(more, length === 128);
    previous = items.at(-1).key;
    all = all.concat(items);
  }
  assert.equal(new Set(all.map((i) => i.key)).size, 265);
  assert.deepEqual(
    all.map((i) => i.at),
    Array.from({ length: 265 }, (_, i) => at + 264 - i),
  );
  assert.equal(all[0].sequence, 265);
  assert.equal(all.at(-1).sequence, 1);
  await assert.rejects(read({ ...query, offset: 128, previous }));
});

test("Only an exact Supervisor rebuild claim binds the consultation; missing QC is not a failed verdict", async (t) => {
  const { db, run, read, consult, workflow } = fixture(t);
  run(0, "qc", "qc-one-1", "pass");
  db.exec(
    `DELETE FROM ledger.autopilot_prepared; UPDATE ledger.autopilot_evidence SET kind='missing-qc'`,
  );
  run(1, "qc", "recheck-id", null, "settled");
  consult(2, "supervisor", "rebuild-3");
  workflow.rebuild = { taskId: "one" };
  workflow.events = [{ revision: 2, type: "claim_rebuild" }];
  assert.equal((await read(query)).items[0].task, null);
  workflow.events[0].revision = 3;
  assert.deepEqual(
    (await read(query)).items.map((i) => [i.task, i.status]),
    [
      ["one", "replied"],
      ["one", "settled"],
      ["one", "missingQc"],
    ],
  );
  run(3, "implementer", "old-a", true, "sealed", "a");
  run(4, "implementer", "old-b", true, "sealed", "b");
  assert.deepEqual(
    (await read(query)).items.slice(0, 2).map((i) => [i.task, i.sequence]),
    [
      [null, 1],
      [null, 1],
    ],
  );
});

test("Connected manual agents cannot remain live after the admitted attempt advances", async (t) => {
  const { run, db, active, workflow, read } = fixture(t);
  run(1, "implementer", "impl-one-3", null, "running");
  db.exec("UPDATE execution_runs SET request_id='manual-request'");
  active.push({
    workflowId: "graph",
    taskId: "one",
    seat: "implementer",
    runId: "impl-one-3",
    phase: "running",
    connected: true,
  });
  assert.equal((await read(query)).items[0].status, "running");
  workflow.tasks.one.attempts = 4;
  assert.equal((await read(query)).items[0].status, "uncertain");
});
