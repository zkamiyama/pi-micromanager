import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { workspace } from "../studio/workspace.mjs";

async function until(f) {
  for (let i = 0; i < 120; i++) {
    const result = f();
    if (result) return result;
    await sleep(40);
  }
  assert.fail("No durable report without an overview request");
}
test("The host routes and delivers with zero connected browsers, preserves route on restart and retires an answered permission", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "route-"));
  const config = {
    projects: {},
    newProjectRoot: join(dir, "projects"),
    state: join(dir, "state"),
    models: [{ provider: "faux", model: "faux-1" }],
    modelAuthFile: join(dir, "auth.json"),
  };
  writeFileSync(config.modelAuthFile, "{}", { mode: 0o600 });
  const task = {
    project: "alpha",
    goal: "Local result",
    steps: [
      {
        title: "File",
        requirements: "Read one fixture",
        constraints: "Local only",
        nonGoals: "No upload",
        criteria: ["Read successfully", "Report errors"],
        after: [],
      },
    ],
  };
  let calls = 0,
    w;
  const open = () =>
    workspace(
      config,
      () => {},
      async () => {
        calls++;
        return { message: "Ready", tasks: [task] };
      },
    );
  t.after(async () => {
    await w?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  w = await open();
  const plan = await w.execute("plan", { text: "Create a local report" });
  const {
    results: [r],
  } = await w.execute("launch", {
    tasks: plan.tasks,
    origin: plan.origin,
    batch: "job",
    follow: true,
  });
  assert.equal(r.started, true, r.error);
  const scope = { project: r.project, workflowId: r.workflowId };
  const query = (name, sql, ...values) => {
    const db = new DatabaseSync(join(config.state, name), { readOnly: true });
    try {
      return db.prepare(sql).get(...values);
    } finally {
      db.close();
    }
  };
  const host = () =>
    query(
      "host-alpha/autopilot.sqlite",
      "SELECT * FROM report_routes WHERE workflow_id=?",
      r.workflowId,
    );
  const received = () =>
    query(
      "home.sqlite",
      "SELECT * FROM report_inbox WHERE scope=?",
      host().conversation_id,
    );
  const read = () => JSON.parse(received()?.payload ?? "{}");
  const post = await until(() =>
    read().posts?.find((x) => x.kind === "permission"),
  );
  const route = host();
  assert.equal(route.requested_by, "home");
  assert.equal(route.report_to, "home");
  assert.equal(route.request_id, "job");
  assert.equal(route.pending, 0);
  assert.equal(calls, 1);
  assert.doesNotMatch(route.payload, /Create a local report|faux-1/);
  await w.close();
  w = undefined;
  w = await open();
  await until(() => read().posts?.some((x) => x.id === post.id));
  assert.equal(host().sequence, route.sequence);
  assert.equal(calls, 1);
  // Interrupt the receipt write after the permission ledger has committed.
  const file = join(config.state, "host-alpha/autopilot.sqlite");
  const control = new DatabaseSync(file);
  control.exec(
    "CREATE TRIGGER drop_receipt BEFORE INSERT ON report_answers BEGIN SELECT RAISE(ABORT,'lost receipt'); END;",
  );
  control.close();
  await assert.rejects(
    w.execute("home.decide", { ...scope, id: post.id, choice: "rejected" }),
    /lost receipt/,
  );
  await w.close();
  w = undefined;
  const stopped = new DatabaseSync(file);
  stopped.exec("DROP TRIGGER drop_receipt");
  stopped.close();
  w = await open();
  await until(() => read().history?.some((x) => x.id === post.id));
  assert.equal(
    read().posts.some((x) => x.id === post.id),
    false,
  );
  assert.equal(read().history.length, 1);
  assert.equal(host().conversation_id, route.conversation_id);
  assert.equal(calls, 1);
  await assert.rejects(
    w.execute("auto.report.answer", {
      ...scope,
      id: post.id,
      choice: "approved",
    }),
    /Unsupported/,
  );
});
