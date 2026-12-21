import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { SQLiteStorage } from "@danielsimonjr/memoryjs/sqlite";
import { projectMemory, selectHints } from "../studio/project-memory.mjs";
import { embeddingModel, localEmbeddings } from "../studio/memory-encoder.mjs";

const query = "LocalProbeA83 ログインに使う規格は？";
const first = "認証方式はOAuth";
const second = "写真はPNGのみ";
const axis = (i) => Array.from({ length: 256 }, (_, j) => Number(i === j));
const texts = (result) => result.hints.map((item) => item.text);

function fixture(t) {
  const state = mkdtempSync(join(tmpdir(), "mm-semantic-"));
  t.after(() => rmSync(state, { recursive: true, force: true }));
  const roots = new Map([
    ["a", "/a"],
    ["b", "/b"],
  ]);
  const hosts = new Map(
    [...roots.keys()].map((id) => [id, { search: () => [] }]),
  );
  const calls = [];
  const encoder = {
    status: () => "local",
    async embed(text, documents) {
      calls.push({ text, documents });
      return {
        vector: axis(0),
        rows: documents.map((doc) => axis(doc === second ? 1 : 0)),
      };
    },
  };
  const open = () => projectMemory(state, roots, hosts, encoder);
  const memory = open();
  const call = (op, input = {}) =>
    memory.execute("memory." + op, { project: "a", ...input });
  async function save(text, project = "a", id) {
    const { revision } = await call("list", { project });
    return call("save", { revision, text, project, id, pinned: false });
  }
  // Only single-project test cases inspect the store directly.
  async function inspect(fn) {
    const paths = readdirSync(state).filter((p) => p.endsWith(".sqlite"));
    assert.equal(paths.length, 1);
    const store = new SQLiteStorage(join(state, paths[0]));
    try {
      await store.ensureLoaded();
      return await fn(store);
    } finally {
      store.close();
    }
  }
  return { state, encoder, memory, open, call, save, inspect, calls };
}

test("preview indexes only notes and Home reuses the persisted cache after restart", async (t) => {
  const { state, save, call, inspect, open, calls } = fixture(t);
  const { items, revision } = await save(first);
  const result = await call("preview", { text: query, revision });
  assert.equal(result.search, "local");
  assert.deepEqual(texts(result), [first]);
  assert.deepEqual(calls, [{ text: query, documents: [first] }]);
  const restarted = open();
  assert.deepEqual(await restarted.recall("a"), { revision });
  assert.equal(calls.length, 1);
  assert.deepEqual(texts(await restarted.recall("a", query)), [first]);
  assert.deepEqual(calls.at(-1), { text: query, documents: [] });
  const after = await restarted.execute("memory.list", { project: "a" });
  assert.deepEqual(after.items, items);
  assert.equal(after.revision, revision);
  await inspect(async (store) => {
    const metadata = await store.loadEmbeddingMetadata();
    assert.equal(metadata.length, 1);
    assert.equal(metadata[0].entityName, items[0].id);
    assert.equal(metadata[0].embeddingModel, embeddingModel);
    assert.ok(metadata[0].contentHash);
    assert.deepEqual(store.getEmbedding(items[0].id), axis(0));
  });
  for (const path of readdirSync(state))
    assert.ok(!readFileSync(join(state, path)).includes("LocalProbeA83"));
});

test("wrong model, stale content hash or broken embedding regenerates just the affected note", async (t) => {
  const { save, memory, inspect, calls } = fixture(t);
  const {
    items: [note],
  } = await save(first);
  await save(second);
  await memory.recall("a", query);
  const original = await inspect(async (store) =>
    (await store.loadEmbeddingMetadata()).find((r) => r.entityName === note.id),
  );
  assert.ok(original?.contentHash);
  for (const [vector, model, hash] of [
    [axis(1), "old-model", original.contentHash],
    [axis(1), embeddingModel, "obsolete-hash"],
    [[1, 0], embeddingModel, original.contentHash],
    [Array(256).fill(0), embeddingModel, original.contentHash],
  ]) {
    await inspect((store) =>
      store.storeEmbedding(note.id, vector, model, hash),
    );
    calls.length = 0;
    assert.deepEqual(texts(await memory.recall("a", query)), [first]);
    assert.deepEqual(calls, [{ text: query, documents: [first] }]);
    await inspect((store) =>
      assert.deepEqual(store.getEmbedding(note.id), axis(0)),
    );
  }
});

test("edits invalidate the old note, stale previews fail and forgetting clears SQLite vectors", async (t) => {
  const { memory, save, call, inspect, calls } = fixture(t);
  const a = await save(first);
  const id = a.items[0].id;
  assert.deepEqual(texts(await memory.recall("a", query)), [first]);
  const b = await save(second, "a", id);
  await inspect(async (store) =>
    assert.deepEqual(await store.loadEmbeddingMetadata(), []),
  );
  await assert.rejects(
    call("preview", { text: query, revision: a.revision }),
    /changed/,
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(texts(await memory.recall("a", query)), []);
  await inspect((store) => assert.deepEqual(store.getEmbedding(id), axis(1)));
  await call("forget", { revision: b.revision, id });
  await inspect(async (store) =>
    assert.deepEqual(await store.loadEmbeddingMetadata(), []),
  );
});

test("forgetting during inference cannot revive a deleted note or publish a stale preview", async (t) => {
  const { encoder, save, call, inspect } = fixture(t);
  const {
    items: [note],
    revision,
  } = await save(first);
  let deletion;
  encoder.embed = async () => {
    // A writer must be able to commit while inference is in flight.
    deletion = await call("forget", { id: note.id, revision });
    return { vector: axis(0), rows: [axis(0)] };
  };
  await assert.rejects(call("preview", { text: query, revision }), /changed/);
  assert.deepEqual(deletion.items, []);
  await inspect(async (store) =>
    assert.deepEqual(await store.loadEmbeddingMetadata(), []),
  );
});

test("a shared encoder sees only the current project's documents", async (t) => {
  const { save, call, calls } = fixture(t);
  const other = "認証方式はSAML";
  const a = await save(first);
  const b = await save(other, "b");
  await assert.rejects(
    call("preview", { project: "b", text: query, revision: a.revision }),
    /changed/,
  );
  assert.deepEqual(calls, []);
  assert.deepEqual(
    texts(await call("preview", { text: query, revision: a.revision })),
    [first],
  );
  assert.deepEqual(
    texts(
      await call("preview", {
        project: "b",
        text: query,
        revision: b.revision,
      }),
    ),
    [other],
  );
  assert.deepEqual(
    calls.map((c) => c.documents),
    [[first], [other]],
  );
});

test("unavailable or malformed embeddings preserve word matches and pins", async (t) => {
  const { encoder, call, save, inspect, calls } = fixture(t);
  const note = await save("Project language policy");
  const { revision } = await call("save", {
    text: "Always include",
    pinned: true,
    revision: note.revision,
  });
  const preview = (text) => call("preview", { text, revision });
  for (const text of ["  ", "x".repeat(3001), null, 12])
    await assert.rejects(preview(text), /characters/);
  await assert.rejects(call("preview", { text: query }), /changed/);
  assert.deepEqual(calls, []);
  for (const embed of [
    async () => {
      throw Error("encoder timeout");
    },
    async () => ({ vector: axis(0), rows: [] }),
    async () => ({ vector: axis(0), rows: [[NaN]] }),
    async () => ({ vector: axis(0).fill(1), rows: [axis(0)] }),
  ]) {
    encoder.embed = embed;
    const result = await preview("language");
    assert.equal(result.search, "unavailable");
    assert.deepEqual(texts(result), [
      "Always include",
      "Project language policy",
    ]);
  }
  await inspect(async (store) =>
    assert.deepEqual(await store.loadEmbeddingMetadata(), []),
  );
});

test("normalization and decay still govern ranking with semantic matches", () => {
  const notes = [
    ["fixed", 365],
    ["retired", 92],
    ["recent", 1],
    ["older", 60],
    ["third", 0],
    ["keyword", 1],
  ].map(([id, days]) => ({
    id,
    text: id,
    pinned: id === "fixed",
    updatedAt: new Date(Date.now() - days * 86400000).toISOString(),
  }));
  const rank = (a, b, c) =>
    selectHints(
      {},
      notes,
      "ＫＥＹＷＯＲＤ",
      new Map([
        ["fixed", 1],
        ["retired", 1],
        ["recent", a],
        ["older", b],
        ["third", c],
        ["keyword", 0.3],
      ]),
    ).map((x) => x.text);
  assert.deepEqual(rank(0.81, 0.82, 0.805), [
    "fixed",
    "recent",
    "keyword",
    "older",
  ]);
  assert.deepEqual(rank(0.759, 0.74, 0.75), ["fixed", "keyword"]);
  assert.deepEqual(rank(0.8, 0.84, 0.81), ["fixed", "keyword", "older"]);
});

test("an incomplete installation fails locally, cools down and never blocks word matching", async (t) => {
  const { state, save, call } = fixture(t);
  const disabled = localEmbeddings({ home: state, enabled: false });
  assert.equal(disabled.status(), "disabled");
  const absent = localEmbeddings({ home: state });
  assert.equal(absent.status(), "keyword");
  mkdirSync(
    join(state, ".local/share/pi-micromanager/embeddinggemma-2-q4-v1"),
    { recursive: true, mode: 0o700 },
  );
  const encoder = localEmbeddings({ home: state });
  t.after(() => encoder.close());
  assert.equal(encoder.status(), "local");
  const { revision } = await save("language policy");
  const memory = projectMemory(
    state,
    new Map([["a", "/a"]]),
    new Map([["a", { search: () => [] }]]),
    encoder,
  );
  const result = await memory.execute("memory.preview", {
    project: "a",
    text: "language",
    revision,
  });
  assert.deepEqual(texts(result), ["language policy"]);
  assert.equal(result.search, "unavailable");
  assert.equal(encoder.status(), "unavailable");
  assert.equal((await call("list")).revision, revision);
  encoder.close();
  await assert.rejects(encoder.embed("language", []), /unavailable/);
});

test("a partial first index resumes on the next request without ranking an incomplete set", async (t) => {
  const { encoder, save, memory, inspect } = fixture(t);
  await save(first);
  await save(second);
  let remaining;
  encoder.embed = async (_, documents) => {
    assert.equal(documents.length, 2);
    remaining = documents.slice(1);
    return { rows: [axis(0)], partial: true };
  };
  const partial = await memory.recall("a", query);
  assert.equal(partial.search, "unavailable");
  assert.deepEqual(partial.hints, []);
  await inspect(async (store) =>
    assert.equal((await store.loadEmbeddingMetadata()).length, 1),
  );
  encoder.embed = async (_, documents) => {
    assert.deepEqual(documents, remaining);
    return { rows: [axis(1)], vector: axis(0) };
  };
  const complete = await memory.recall("a", query);
  assert.equal(complete.search, "local");
  assert.equal(complete.hints.length, 1);
  assert.notEqual(complete.hints[0].text, remaining[0]);
});

test("a busy writer delays vector caching without blocking a valid result", async (t) => {
  const { state, save, memory, inspect } = fixture(t);
  await save(first);
  const guard = new DatabaseSync(
    join(
      state,
      readdirSync(state).find((path) => path.endsWith(".lock")),
    ),
  );
  try {
    guard.exec("BEGIN IMMEDIATE");
    assert.deepEqual(texts(await memory.recall("a", query)), [first]);
    await inspect(async (store) =>
      assert.deepEqual(await store.loadEmbeddingMetadata(), []),
    );
  } finally {
    guard.close();
  }
  assert.deepEqual(texts(await memory.recall("a", query)), [first]);
  await inspect(async (store) =>
    assert.equal((await store.loadEmbeddingMetadata()).length, 1),
  );
});
