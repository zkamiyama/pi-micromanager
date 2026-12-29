import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { batchStore } from "../studio/batches.mjs";
import { draftStore } from "../studio/drafts.mjs";

const rows = execFileSync("lean", ["--run", "UserDraft.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");

async function check(line) {
  const [
    same,
    newer,
    dropCleanup,
    restart,
    expectedPending,
    expectedSettled,
    keep,
  ] = line.split(" ").map((x) => x.split(".").at(-1));
  const dir = mkdtempSync(join(tmpdir(), "draft-ux-"));
  const fresh = () => batchStore(dir);
  let batches = fresh();
  const open = () =>
    draftStore({ state: dir, projects: {} }, () => false, batches.submitted);
  let drafts = open();
  let retentionVersion;
  const key = "home/",
    text = "check a file",
    save = (version) =>
      drafts.execute("drafts.put", {
        key,
        version,
        retentionVersion,
        value: { text },
      }).version;
  const id = crypto.randomUUID(),
    contender = same === "true" ? id : crypto.randomUUID();
  const wait = Promise.withResolvers();
  let calls = 0;
  try {
    retentionVersion = drafts.execute("drafts.settings", {
      days: 7,
      reviewed: [],
      retentionVersion: drafts.execute("drafts.list", {}).retentionVersion,
    }).retentionVersion;
    const version = save(null);
    const tag = drafts.source(key, version);
    const plans = [
      {
        project: "p",
        profile: { quality: { version: "v" } },
        def: { title: "check" },
      },
    ];
    const tasks = [{ project: "p", goal: text, steps: [] }];
    const admit = (batch, sources) =>
      batches.admit(batch, tasks, plans, () => "/repo", sources);
    const attempt = (requestId) =>
      batches.planOnce(
        { requestId, draftVersion: version, text, autoStart: true },
        async () => {
          drafts.checkSource("", version, text);
          calls++;
          await wait.promise;
          const batch = "b" + requestId;
          admit(batch, [tag]);
          if (dropCleanup !== "true") drafts.retire(key, version);
          return {
            batch,
            launch: {
              results: [{ project: "p", workflowId: "wk-" + batch + "-0", started: true }],
            },
          };
        },
        tag,
      );
    const classify = async (p) => {
      try {
        const r = await p;
        assert.equal(r.batch, "b" + id, line);
        return r.replayed ? "replay" : "share";
      } catch (error) {
        if (/Draft (changed|already)/.test(error.message)) return "block";
        throw error;
      }
    };
    const first = attempt(id);
    await Promise.resolve();
    const overlapping = classify(attempt(contender));
    await Promise.resolve();
    const current = newer === "true" ? save(version) : version;
    wait.resolve();
    const results = await Promise.all([first, overlapping]);
    assert.equal(calls, 1, line);
    assert.equal(results[1], expectedPending, line);
    if (restart === "true") {
      drafts.close();
      batches.close();
      batches = fresh();
      drafts = open();
    }
    const later = same === "true" ? id : crypto.randomUUID();
    assert.equal(await classify(attempt(later)), expectedSettled, line);
    assert.equal(calls, 1, line);
    // A different batch must not consume any revision when one conflicts.
    const another = drafts.source("plan/b", crypto.randomUUID());
    assert.throws(
      () => admit("other", [another, tag]),
      /already submitted/,
      line,
    );
    assert.equal(batches.submitted(another), false, line);
    assert.equal(batches.list().length, 1, line);
    const list = () => drafts.execute("drafts.list", {}).items;
    assert.deepEqual(
      list().map((d) => d.version),
      keep === "true" ? [current] : [],
      line,
    );
    const revised = keep === "true" ? current : save(null);
    // Identical wording is allowed once saved as an independent revision.
    admit("second", [drafts.source(key, revised)]);
    assert.deepEqual(list(), [], line);
    assert.equal(batches.list().length, 2, line);
  } finally {
    drafts.close();
    batches.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
async function interrupted(line) {
  const [, same, answer] = line.split(" ");
  const dir = mkdtempSync(join(tmpdir(), "draft-restart-"));
  let db = batchStore(dir);
  const gate = Promise.withResolvers(),
    id = crypto.randomUUID();
  let calls = 0;
  const attempt = (requestId) =>
    db.planOnce(
      { requestId },
      () => {
        calls++;
        return gate.promise;
      },
      "saved-revision",
    );
  try {
    const pending = attempt(id);
    await Promise.resolve();
    db.close();
    db = batchStore(dir);
    gate.reject(Error("shutdown"));
    await assert.rejects(pending, /shutdown/);
    const outcome = await attempt(
      same === "true" ? id : crypto.randomUUID(),
    ).then(
      () => "call",
      (error) => {
        if (/uncertain status|Request interrupted/.test(error.message))
          return "block";
        throw error;
      },
    );
    assert.equal(outcome, answer.split(".").at(-1), line);
    assert.equal(calls, 1, line);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
assert.equal(rows.length, 18);
assert.equal(
  new Set(rows.map((row) => row.split(" ").slice(0, 4).join(" "))).size,
  18,
);
for (const line of rows)
  await (line.startsWith("interrupted ") ? interrupted(line) : check(line));
console.log("18 Lean / SQLite draft admission and recovery schedules passed");
