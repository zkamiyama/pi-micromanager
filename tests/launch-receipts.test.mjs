import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { workspace } from "../studio/workspace.mjs";

test("Home claims an automatic request before planning and replays across restart", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "launch-receipt-"));
  const state = join(root, "state");
  const gate = Promise.withResolvers();
  let calls = 0;
  const open = () =>
    workspace(
      {
        state,
        projects: {},
        newProjectRoot: join(root, "projects"),
        models: [{ provider: "faux", model: "faux-1" }],
        semanticMemory: false,
      },
      () => {},
      async (_, input) => {
        calls++;
        if (input.request === "interrupt") throw Error("Disconnected");
        if (input.request === "question")
          return { message: "Private answer", tasks: [] };
        await gate.promise;
        return {
          message: "Private answer",
          tasks: [
            {
              project: "alpha",
              goal: "Read the file",
              steps: [
                {
                  title: "Review",
                  requirements: "Read",
                  constraints: "Local",
                  nonGoals: "No publishing",
                  criteria: ["Read", "No writes"],
                  after: [],
                },
              ],
            },
          ],
        };
      },
    );
  let w = await open();
  t.after(async () => {
    await w.close();
    rmSync(root, { recursive: true, force: true });
  });
  const requestId = crypto.randomUUID();
  const request = {
    requestId,
    autoStart: true,
    text: "Private request",
    follow: false,
  };
  const ask = (changes) => w.execute("plan", { ...request, ...changes });
  const status = () => w.execute("plan.receipt", { requestId });
  for (const id of [undefined, "", 123, "invalid"])
    await assert.rejects(ask({ requestId: id }), /request ID/);
  assert.deepEqual(await status(), { received: false });
  const first = ask();
  const second = ask();
  const lookup = status();
  for (const change of [
    { text: "other" },
    { autoStart: false },
    { follow: true },
    { current: "other" },
    { context: ["other"] },
    { query: "other" },
    { images: ["other"] },
  ])
    await assert.rejects(ask(change), /different input/);
  gate.resolve();
  const result = await first;
  assert.ok(result.launch.results[0].started);
  assert.deepEqual((await second).launch, result.launch);
  assert.deepEqual((await lookup).launch, result.launch);
  // Looking up a still-running request must not reveal the original model
  // response or revive its proposed work in a new chat.
  assert.deepEqual(await lookup, await status());
  assert.equal((await lookup).requestId, requestId);
  assert.doesNotMatch(JSON.stringify(await lookup), /Private answer|Read the file/);
  assert.equal(calls, 1);

  const interrupted = { requestId: crypto.randomUUID(), text: "interrupt" };
  const question = { requestId: crypto.randomUUID(), text: "question" };
  await assert.rejects(ask(interrupted), /Disconnected/);
  assert.deepEqual((await ask(question)).tasks, []);
  await w.close();
  const stored = readFileSync(join(state, "batches.sqlite")).toString();
  assert.doesNotMatch(stored, /Private request|Private answer|Disconnected/);
  w = await open();
  const receipt = await ask();
  assert.equal(receipt.replayed, true);
  assert.deepEqual(receipt.launch, result.launch);
  assert.deepEqual(await status(), receipt);
  assert.equal((await ask(question)).replayed, true);
  await assert.rejects(ask(interrupted), /interrupted/);
  await assert.rejects(ask({ routing: "changed" }), /different input/);
  assert.equal((await w.execute("overview", {})).projects[0].tasks.length, 1);
  assert.equal(calls, 3);
});

test("An interrupted planning revision is durable but confirmed outcomes release their claim", async (t) => {
  const { batchStore } = await import("../studio/batches.mjs");
  const dir = mkdtempSync(join(tmpdir(), "draft-interrupted-"));
  const gate = Promise.withResolvers();
  let db = batchStore(dir);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let calls = 0;
  const send = (revision, callback) =>
    db.planOnce(
      { requestId: crypto.randomUUID() },
      () => {
        calls++;
        return callback();
      },
      revision,
    );
  const old = send("draft-a", () => gate.promise);
  await Promise.resolve();
  db.close();
  db = batchStore(dir);
  gate.reject(Error("shutting down"));
  await assert.rejects(old, /shutting down/);
  const idle = () => ({ tasks: [] });
  await assert.rejects(send("draft-a", idle), /uncertain status/);
  assert.throws(
    () => db.admit("manual", [], [], () => "/", ["draft-a"]),
    /uncertain status/,
  );
  assert.equal(calls, 1);
  await assert.rejects(
    send("draft-b", () => {
      throw Error("model unavailable");
    }),
    /model unavailable/,
  );
  await send("draft-b", idle);
  await send("draft-b", idle);
  assert.equal(calls, 4);
});

test("Diagnostics do not turn an interrupted claim, legacy empty receipt, or dropped acknowledgement into success",async t=>{
  const {batchStore}=await import("../studio/batches.mjs");
  const {DatabaseSync}=await import("node:sqlite");
  const dir=mkdtempSync(join(tmpdir(),"diag-"));
  let db=batchStore(dir);
  t.after(()=>{db.close(); rmSync(dir,{recursive:true,force:true});});
  const id=crypto.randomUUID(), old=crypto.randomUUID(), interrupted=crypto.randomUUID();
  const read=id=>db.diagnostics(id,()=>undefined).items[0];
  await db.planOnce({requestId:old},()=>({tasks:[]}));
  assert.equal(read(old).phase,"unknown");
  const fixture=new DatabaseSync(join(dir,"batches.sqlite"));
  fixture.prepare("INSERT INTO home_requests(id,signature) VALUES(?,?)").run(interrupted,"legacy");
  fixture.exec(`CREATE TRIGGER lose_receipt BEFORE UPDATE OF receipt ON home_requests
    WHEN OLD.id='${id}' BEGIN SELECT RAISE(ABORT,'PRIVATE'); END;`);
  fixture.close();
  const claim={requestId:id};
  await assert.rejects(db.planOnce(claim,mark=>{
    mark("planner"); mark("PRIVATE"); mark("start_ack");
    return {batch:"b"+id,launch:{results:[]}};
  }, undefined,true),/PRIVATE/);
  db.close(); db=batchStore(dir);
  assert.equal(read(interrupted).phase,"unknown");
  assert.equal(read(interrupted).claimed,true);
  assert.equal(read(id).failedAt,"receipt");
  assert.equal(read(id).phase,"failed");
  assert.notEqual(read(id).launch,"started");
  assert.doesNotMatch(JSON.stringify(read(id)),/PRIVATE/);
  let calls=0;
  await assert.rejects(db.planOnce(claim,()=>calls++,undefined,true),/interrupted/);
  assert.equal(calls,0);
  for(let i=0;i<33;i++)await db.planOnce({requestId:crypto.randomUUID()},()=>({tasks:[]}));
  const page=db.diagnostics(undefined,()=>undefined);
  assert.equal(page.partial,true);
  assert.equal(page.items.length,32);
  assert.equal(read(id).phase,"failed");
});

test("A successful prefix is not a complete launch receipt for a larger admission",async t=>{
  const {batchStore}=await import("../studio/batches.mjs");
  const {DatabaseSync}=await import("node:sqlite");
  const dir=mkdtempSync(join(tmpdir(),"diag-cardinality-"));
  const db=batchStore(dir);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  const id=crypto.randomUUID(), batch="b"+id;
  const fixture=new DatabaseSync(join(dir,"batches.sqlite"));
  const launch={results:[{project:"alpha",workflowId:"wk-"+batch+"-0",started:true}]};
  fixture.prepare("INSERT INTO home_requests(id,signature,receipt) VALUES(?,?,?)").run(id,"test",JSON.stringify({batch,launch}));
  fixture.prepare("INSERT INTO batches(id,signature,versions,configured) VALUES(?,?,?,?)").run(batch,"test",'["one","two"]',3);
  fixture.close();
  const r=db.diagnostics(id,()=>undefined).items[0];
  assert.equal(r.launch,"unconfirmed");
  assert.equal(r.phase,"unknown");
});

test("Rejection telemetry is additive and cannot trust arbitrary throws, replace the first failure or block a claim", async t => {
  const {batchStore} = await import("../studio/batches.mjs");
  const {DatabaseSync} = await import("node:sqlite");
  const {planCheck} = await import("../application/plan-rejection.mjs");
  const dir = mkdtempSync(join(tmpdir(), "diag-rejections-"));
  const sql = new DatabaseSync(join(dir,"batches.sqlite"));
  // The previous binary writes four columns, without naming them.
  sql.exec("CREATE TABLE coding_diagnostics (id TEXT PRIMARY KEY,timeline TEXT NOT NULL,updated INTEGER NOT NULL,failedAt TEXT)");
  const db = batchStore(dir);
  t.after(() => { db.close(); sql.close(); rmSync(dir,{recursive:true,force:true}); });
  const read = id => db.diagnostics(id, () => undefined).items[0];
  const first = crypto.randomUUID();
  await assert.rejects(db.planOnce({requestId:first}, mark => {
    mark("steps");
    mark("failed", Object.assign(Error("PRIVATE"),{code:"invalid_goal",reason:{code:"invalid_goal"}}));
    planCheck(false,"invalid_goal","later failure");
  },undefined,true),/later failure/);
  assert.equal(read(first).failedAt,"steps");
  assert.equal(read(first).reason,undefined);
  const id = crypto.randomUUID();
  sql.exec("CREATE TRIGGER missing_detail BEFORE INSERT ON coding_rejections BEGIN SELECT RAISE(ABORT,'PRIVATE'); END;");
  await assert.rejects(db.planOnce({requestId:id}, mark => {
    mark("steps");
    planCheck(false,"invalid_step_count","original rejection");
  },undefined,true), /original rejection/);
  assert.equal(read(id).failedAt,"steps");
  assert.equal(read(id).reason,undefined);
  assert.doesNotMatch(JSON.stringify(read(id)),/PRIVATE|original rejection/);
  const legacy = crypto.randomUUID();
  sql.prepare("INSERT INTO home_requests(id,signature) VALUES(?,?)").run(legacy,"old");
  sql.prepare("INSERT INTO coding_diagnostics VALUES(?,?,?,?)").run(legacy,'["claimed","steps"]',Date.now(),"steps");
  assert.equal(read(legacy).failedAt,"steps");
  assert.equal(read(legacy).reason,undefined);
});
