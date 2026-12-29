import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { batchStore } from "../studio/batches.mjs";

const rows = execFileSync("lean", ["--run", "HomeLaunch.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");

// Drive the production SQLite store through its public operations. A held
// callback keeps the original promise alive until finish or restart.
async function check(dir, line) {
  const [before, event, after, answer] = line
    .split(" ")
    .map((x) => x.split(".").at(-1));
  const requestId = crypto.randomUUID();
  const batch = "b" + requestId;
  const launch = {
    results: [
      { project: "alpha", workflowId: "wk-" + batch + "-0", started: true },
    ],
  };
  const plan = { batch, launch, message: "Private answer", tasks: [{ goal: "Private goal" }] };
  const lookups = [];
  const gate = Promise.withResolvers();
  let store = batchStore(dir),
    first,
    calls = 0;
  const submit = (text = "original") =>
    store.planOnce({ requestId, autoStart: true, text }, () => {
      calls++;
      return gate.promise.then(result => {
        // A successful Home receipt must correspond to a real admission.
        // Match its single approved destination before publishing the start.
        const approved = store.admit(batch,
          [{project: "alpha", goal: "Fixture", steps: []}],
          [{project: "alpha", def: {id: launch.results[0].workflowId}, profile: {quality: {version: "fixture"}}}],
          () => dir);
        approved.confirm(0);
        return result;
      });
    });
  function checkReceipt(r) {
    assert.equal(r.replayed, true, line);
    assert.equal(r.requestId, requestId, line);
    assert.equal(r.batch, batch, line);
    assert.deepEqual(r.launch, launch, line);
    assert.deepEqual(r.tasks, [], line);
    assert.doesNotMatch(JSON.stringify(r), /Private/, line);
  }
  function phase() {
    try {
      const r = store.receipt(requestId);
      if (r instanceof Promise) {
        // The phase probe is itself a real lookup. Check every eventual
        // answer, including reads interrupted by a restart.
        lookups.push(r.then(value => ({ value }), error => ({ error })));
        return "running";
      }
      if (r.received === false) return "fresh";
      checkReceipt(r);
      return "saved";
    } catch (e) {
      if (/^Request interrupted/.test(e.message)) return "interrupted";
      throw e;
    }
  }
  async function restart() {
    const outstanding = phase() === "running";
    store.close();
    store = batchStore(dir);
    if (outstanding) {
      // The old process cannot publish a receipt after losing its connection.
      gate.reject(Error("stopped"));
      await assert.rejects(first, /stopped/);
    }
  }
  async function finish() {
    gate.resolve(plan);
    assert.deepEqual(await first, plan, line);
  }
  try {
    if (before !== "fresh") {
      first = submit();
      await Promise.resolve();
      assert.equal(calls, 1, line);
      if (before === "saved") await finish();
      if (before === "interrupted") await restart();
    }
    assert.equal(phase(), before, line);
    let observed = "ack";
    const previous = calls;
    if (event === "restart") await restart();
    else if (event === "finish") await finish();
    else {
      const probe = async () => {
        if (event === "lookup") return store.receipt(requestId);
        if (event === "submit") return submit();
        if (event === "different") return submit("changed");
        throw Error(line);
      };
      const pending = probe();
      // Check the post-claim state before releasing any in-flight callback.
      assert.equal(phase(), after, line);
      gate.resolve(plan);
      try {
        const r = await pending;
        if (r.received === false) observed = "absent";
        else {
          if (event === "lookup") checkReceipt(r);
          assert.equal(r.batch, batch, line);
          assert.deepEqual(r.launch, launch, line);
          observed =
            calls > previous ? "start" : r.replayed ? "replay" : "share";
        }
      } catch (e) {
        if (/^Home request ID already used for different input/.test(e.message))
          observed = "conflict";
        else if (/^Request interrupted/.test(e.message)) observed = "blocked";
        else throw e;
      }
      if (first && before === "running") await first;
    }
    if (observed === "ack") assert.equal(phase(), after, line);
    for (const result of await Promise.all(lookups)) {
      if (event === "restart" || before === "interrupted")
        assert.match(result.error?.message, /^Request interrupted/, line);
      else checkReceipt(result.value);
    }
    assert.equal(observed, answer, line);
    assert.equal(calls, previous + Number(answer === "start"), line);
  } finally {
    store.close();
  }
}

const dir = mkdtempSync(join(tmpdir(), "home-claim-"));
try {
  const seen = new Set();
  for (const line of rows) {
    const key = line.split(" ").slice(0, 2).join(" ");
    assert.ok(!seen.has(key), line);
    seen.add(key);
    await check(dir, line);
  }
  assert.equal(seen.size, 17);
  console.log("17 Lean / SQLite Home request transitions passed");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
