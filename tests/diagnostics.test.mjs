import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  symlinkSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { recorder } from "../studio/diagnostics.mjs";
import { collect } from "../studio/diagnostic-snapshot.mjs";
const secret = "SECRET-DO-NOT-EXPORT";
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "diagnostic-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}
test("offline diagnostics preserve safe evidence across partial failures and never overwrite", (t) => {
  const state = setup(t),
    log = recorder(state);
  log.record("api.error", {
    op: "plan",
    workflowId: secret,
    error: new TypeError(secret),
    text: secret,
  });
  const db = new DatabaseSync(join(state, "workflows.sqlite"));
  db.exec("CREATE TABLE workflows(id, revision, state_json, updated_at)");
  db.prepare("INSERT INTO workflows VALUES(?,?,?,?)").run(
    secret,
    3,
    JSON.stringify({
      tasks: { a: { spec: { title: secret }, status: "held" } },
      events: [{ type: "start", message: secret }],
    }),
    new Date().toISOString(),
  );
  db.close();
  writeFileSync(join(state, "agents.sqlite"), secret);
  const zip = join(state, "case.zip"),
    args = ["studio/diagnostic-cli.mjs", state, zip];
  execFileSync(process.execPath, args);
  assert.throws(() =>
    execFileSync(process.execPath, args, { stdio: "ignore" }),
  );
  assert.equal(statSync(zip).mode & 511, 384);
  const all = execFileSync("unzip", ["-p", zip], { encoding: "utf8" });
  assert.ok(!all.includes(secret));
  for (const item of [
    "held",
    "TypeError",
    "agents.sqlite",
    "api.error",
    "start",
  ])
    assert.ok(all.includes(item), item);
});
test("bounded logs reject links, malformed rows and arbitrary text", (t) => {
  const state = setup(t),
    file = join(state, "diagnostic.jsonl"),
    log = recorder(state);
  writeFileSync(
    file,
    JSON.stringify({ kind: "click", op: secret }) + "\n{broken\n",
    { mode: 0o600 },
  );
  for (let i = 0; i < 4000; i++)
    log.record("api.error", { op: secret, error: new Error(secret) });
  assert.ok(statSync(file).size <= 262144);
  assert.ok(!JSON.stringify(collect(state)).includes(secret));
  rmSync(file);
  const target = join(state, "target");
  writeFileSync(target, secret);
  symlinkSync(target, file);
  log.record("start");
  assert.equal(readFileSync(target, "utf8"), secret);
  assert.ok(!JSON.stringify(collect(state)).includes(secret));
});

test("host checks retain only structured failure evidence and flag delivery gaps", (t) => {
  const state = setup(t);
  const db = new DatabaseSync(join(state, "autopilot.sqlite"));
  db.exec(`CREATE TABLE autopilot_prepared(workflow_id,run_id,kind,created_at,action_json,details);
 CREATE TABLE report_routes(workflow_id,sequence,pending,dirty,revision);
 INSERT INTO report_routes VALUES('w',4,1,0,11)`);
  const detail =
    " exit=2 truncated=false stdoutBytes=20 redactedFailure=" +
    JSON.stringify({
      compilerCodes: ["TS1234", secret],
      failedTests: [{ number: 7, name: secret }],
    }) +
    " privateDiagnostic=" +
    secret;
  db.prepare("INSERT INTO autopilot_prepared VALUES(?,?,?,?,?,?)").run(
    "w",
    "r",
    "implementation",
    new Date().toISOString(),
    JSON.stringify({ testsPassed: false, taskId: "a" }),
    detail,
  );
  db.close();
  const s = collect(state, [""]);
  assert.equal(s.git[0].exit, 2);
  assert.deepEqual(s.git[0].compilerCodes, ["TS1234"]);
  assert.deepEqual(s.git[0].failedTests, [7]);
  assert.ok(
    s.diagnostics.findings.some((f) => f.kind === "check_home_delivery"),
  );
  assert.ok(!JSON.stringify(s).includes(secret));
});

test("workspace export requires authentication and links browser events with failed API requests", async (t) => {
  const { openStudio } = await import("../studio/server.mjs");
  const dir = setup(t);
  const config = {
    projects: {},
    newProjectRoot: join(dir, "projects"),
    state: join(dir, "state"),
    modelAuthFile: join(dir, "auth.json"),
    models: [{ provider: "faux", model: "faux-1" }],
  };
  writeFileSync(config.modelAuthFile, "{}", { mode: 0o600 });
  const app = await openStudio(config);
  try {
    const post = (op, payload = {}, auth = true) =>
      app.inject({
        method: "POST",
        url: "/api/" + op,
        headers: {
          host: app.authority,
          authorization: auth ? "Bearer " + app.secret : "",
          "x-studio-action": secret,
        },
        payload,
      });
    for (const op of [
      "diagnostics.zip",
      "diagnostics.preview",
      "diagnostics.event",
      "diagnostics.ask",
    ])
      assert.equal((await post(op, {}, false)).statusCode, 403);
    await post("diagnostics.event", {
      kind: "browser.error",
      action: secret,
      name: "TypeError",
      frames: [{ file: "workspace.js", line: 21, message: secret }],
      secret,
    });
    const failure = await post("inspect", {
      project: secret,
      workflowId: secret,
    });
    assert.equal(failure.statusCode, 400);
    const res = await post("diagnostics.preview");
    assert.equal(res.statusCode, 200);
    assert.ok(!res.body.includes(secret) && !res.body.includes(app.secret));
    const { timeline } = res.json().payload;
    const event = timeline.find((r) => r.kind === "browser.error");
    const error = timeline.find((r) => r.kind === "api.error");
    assert.equal(event.frames[0].line, 21);
    assert.ok(event.action && event.action === error.action);
    assert.equal(error.trace, failure.headers["x-studio-trace"]);
    assert.ok(error.frames.some((f) => f.file === "workspace.mjs"));
  } finally {
    await app.close();
  }
});

test("diagnosis rejects stale previews, model substitutions and invalid output", async () => {
  const { diagnosticHome } = await import("../studio/diagnostic-home.mjs");
  let model = "one",
    calls = 0;
  const home = diagnosticHome(
    () => ({ model, provider: "faux" }),
    () => {
      calls++;
      return { execute: "never" };
    },
  );
  const first = home.preview({}, "en"),
    second = home.preview({}, "ja");
  await assert.rejects(home.ask({ ...first, confirm: true }), /preview/);
  model = "two";
  await assert.rejects(home.ask({ ...second, confirm: true }), /preview/);
  assert.equal(calls, 0);
  const third = home.preview({}, "ja");
  await assert.rejects(home.ask({ ...third, confirm: true }), /Invalid/);
  await assert.rejects(home.ask({ ...third, confirm: true }), /preview/);
  assert.equal(calls, 1);
});

test("diagnostics distinguish cache usage from missing measurements", (t) => {
  const state = setup(t);
  const db = new DatabaseSync(join(state, "run-safety.sqlite"));
  db.exec(`CREATE TABLE model_usage(workflow,seat,provider,model,input,output,cache_read,cache_write);
    INSERT INTO model_usage VALUES('w','qc','a','b',100,5,60,0),
      ('w','qc','a','b',50,1,10,4),('w','implementer','a','b',NULL,NULL,NULL,NULL)`);
  db.close();
  const {usage} = collect(state, [""]).diagnostics;
  const qc = usage.find(x => x.seat === "qc");
  assert.equal(qc.cacheRead,70);
  assert.equal(qc.cacheWrite,4);
  assert.equal(usage.find(x => x.seat === "implementer").cacheRead,null);
});

test("Independent reviewed diagnostic previews survive other tabs, with one admission per ticket", async () => {
  const { diagnosticHome } = await import("../studio/diagnostic-home.mjs");
  const reply = { diagnosis: "d", evidence: "e", uncertainty: "u", repair: "r", regression: "t" };
  const seen = [];
  const gate = Promise.withResolvers();
  let model = "one";
  const service = diagnosticHome(() => ({ provider: "faux", model }), async input => {
    seen.push(input.tag);
    await gate.promise;
    return reply;
  });
  const preview = tag => service.preview({ tag }, "en", crypto.randomUUID()).ticket;
  const ask = ticket => service.ask({ ticket, confirm: true });
  const a = preview("first"), b = preview("second");
  const first = ask(a);
  first.catch(() => {});
  try {
    assert.deepEqual(seen, ["first"]);
    await assert.rejects(ask(a), /preview/);
    await assert.rejects(ask(b), /progress/);
  } finally {
    gate.resolve();
  }
  assert.deepEqual(await first, reply);
  await assert.rejects(ask(a), /preview/);
  assert.deepEqual(await ask(b), reply);
  const c = preview("third");
  model = "new";
  await assert.rejects(ask(c), /preview/);
  assert.deepEqual(seen, ["first", "second"]);
});
