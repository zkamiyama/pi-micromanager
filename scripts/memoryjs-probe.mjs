// Run with Node.js from the project after npm ci. Only synthetic data in a private temporary directory.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { performance } from "node:perf_hooks";
import {
  AccessTracker,
  ConsolidationPipeline,
  WorkingMemoryManager,
  ConflictResolver,
  DecayEngine,
  ImportanceScorer,
} from "@danielsimonjr/memoryjs/agent";
import { SQLiteStorage } from "@danielsimonjr/memoryjs/sqlite";
import pkg from "@danielsimonjr/memoryjs/package.json" with { type: "json" };

const processes = 4;
const rowsPerProcess = 250;
const reads = 200;
const fact = (name, text) => ({
  name,
  observations: [text],
  entityType: "fact",
  createdAt: new Date().toISOString(),
});

async function withStore(path, callback) {
  const store = new SQLiteStorage(path);
  try {
    await store.ensureLoaded();
    return await callback(store);
  } finally {
    store.close();
  }
}

async function probeConsolidation(path) {
  const storage = new SQLiteStorage(path);
  const facts = [
    "本番DBを直接変更してはいけない",
    "本番データベースの直接更新は禁止する",
    "本番DBを直接変更してよい",
  ];
  try {
    await storage.ensureLoaded();
    const working = new WorkingMemoryManager(storage);
    const pipeline = new ConsolidationPipeline(
      storage,
      working,
      new DecayEngine(storage, new AccessTracker(storage)),
    );
    for (const fact of facts) {
      const memory = await working.createWorkingMemory("probe", fact, {
        confidence: 0.9,
      });
      await working.confirmMemory(memory.name);
      await working.confirmMemory(memory.name);
    }
    const session = await pipeline.consolidateSession("probe");
    const merges = await pipeline.autoMergeDuplicates();
    const rows = (await storage.loadGraph()).entities.map(
      (e) => e.observations,
    );
    const persisted = rows.flat();
    const summary = await pipeline.summarizeObservations({
      name: "combined",
      entityType: "fact",
      memoryType: "episodic",
      observations: facts,
    });
    return {
      session,
      explicitMerges: merges.length,
      retainedProhibition: persisted.includes(facts[0]),
      retainedOpposite: persisted.includes(facts[2]),
      oppositesMerged: rows.some(
        (row) => row.includes(facts[0]) && row.includes(facts[2]),
      ),
      summaries: summary.summaries,
    };
  } finally {
    storage.close();
  }
}

function languageChecks() {
  const pairs = [
    ["認証はJWTを使う", "認証はOAuthを使う"],
    ["本番DBを直接変更してはいけない", "本番DBを直接変更してよい"],
    ["日本語で回答する", "英語で回答する"],
    [
      "The production deployment should require an approval",
      "The production deployment should not require an approval",
    ],
    [
      "The authentication protocol is JWT",
      "The authentication protocol is OAuth",
    ],
    ["Respond in Japanese", "Respond in English"],
  ];
  const resolver = new ConflictResolver();
  const scorer = new ImportanceScorer();
  return {
    conflicts: pairs.map((pair) => {
      const memories = pair.map((text, i) => ({
        ...fact("memory-" + i, text),
        agentId: "agent-" + i,
      }));
      return {
        pair,
        detectedBy: resolver
          .detectConflicts(memories)
          .map((item) => item.detectionMethod),
      };
    }),
    defaultImportance: [
      "本番DBを直接変更してはいけない",
      "昨日の昼食は駅の近くにある静かなレストランで食べたカレーでした",
      "Never modify production directly.",
      "I enjoyed a quiet afternoon yesterday and ate a sandwich in a park near the railway station.",
    ].map((text) => ({ text, score: scorer.score(text) })),
  };
}

async function persistence(path) {
  const vector = [0.25, 0.5, -0.75, 1];
  await withStore(path, async (store) => {
    await store.appendEntity({
      ...fact("policy", "認証方式はJWTを使う"),
      version: 1,
    });
    await store.appendEntity({
      ...fact("policy", "認証方式はOAuthを使う"),
      version: 2,
    });
    store.storeEmbedding("policy", vector, "synthetic");
  });
  return withStore(path, (store) => {
    const record = store.getEntityByName("policy");
    assert.equal(record.version, 2);
    assert.deepEqual(record.observations, ["認証方式はOAuthを使う"]);
    assert.deepEqual(store.getEmbedding("policy"), vector);
    assert.deepEqual(store.simpleSearch("JWT"), []);
    assert.deepEqual(store.simpleSearch("認証"), ["policy"]);
    const engine = new DecayEngine(store, new AccessTracker(store), {
      halfLifeHours: 24,
      importanceModulation: false,
      accessModulation: false,
    });
    const decay = [0, 24, 48, 72].map((hours) => {
      const createdAt = new Date(Date.now() - hours * 3600000).toISOString();
      const value = engine.calculateEffectiveImportance({
        ...record,
        createdAt,
        importance: 8,
      });
      assert.ok(Math.abs(value - 8 * Math.pow(0.5, hours / 24)) < 0.01);
      return { hours, importance: Number(value.toFixed(2)) };
    });
    return {
      replaced: true,
      vectorRoundTrip: true,
      japaneseFtsHits: store.fullTextSearch("認証").length,
      japaneseSubstringHits: store.simpleSearch("認証").length,
      decay,
    };
  });
}

const rowKey = (writer, i) => `writer-${writer}-row-${i}`;
const token = (i) => `token${String(i).padStart(5, "0")}`;

async function writer(path, id) {
  await withStore(path, async (store) => {
    const go = once(process, "message", { signal: AbortSignal.timeout(30000) });
    process.send("ready");
    await go;
    for (let i = 0; i < rowsPerProcess; i++) {
      const entry = fact(rowKey(id, i), `Project ${id} check ${token(i)} 検証`);
      await store.appendEntity(entry);
    }
  });
}

async function concurrentWrites(path) {
  const children = Array.from({ length: processes }, (_, i) =>
    fork(fileURLToPath(import.meta.url), ["writer", path, String(i)], {
      timeout: 45000,
    }),
  );
  const exits = children.map((child) => once(child, "exit"));
  try {
    await Promise.all(
      children.map((child, i) =>
        Promise.race([
          once(child, "message").then(([message]) =>
            assert.equal(message, "ready"),
          ),
          exits[i].then(() => {
            throw Error("Writer exited before start");
          }),
        ]),
      ),
    );
    const start = performance.now();
    for (const child of children) child.send("start");
    for (const [code] of await Promise.all(exits)) assert.equal(code, 0);
    return Math.round(performance.now() - start);
  } finally {
    for (const child of children) if (child.exitCode === null) child.kill();
    await Promise.allSettled(exits);
  }
}

function measure(search) {
  const timings = [];
  for (let i = 0; i < reads; i++) {
    const term = token((i * 47) % rowsPerProcess);
    const start = performance.now();
    const results = search(term);
    timings.push(performance.now() - start);
    assert.equal(results.length, processes);
  }
  timings.sort((a, b) => a - b);
  const percentile = (p) =>
    Number(timings[Math.ceil(p * reads) - 1].toFixed(3));
  return { reads, p50ms: percentile(0.5), p95ms: percentile(0.95) };
}

async function inspect(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(
      db.prepare("PRAGMA integrity_check").get().integrity_check,
      "ok",
    );
  } finally {
    db.close();
  }
  return withStore(path, (store) => {
    for (let i = 0; i < rowsPerProcess; i++) {
      for (let id = 0; id < processes; id++) {
        const row = store.getEntityByName(rowKey(id, i));
        assert.equal(
          row.observations[0],
          `Project ${id} check ${token(i)} 検証`,
        );
      }
    }
    return {
      verifiedWriterRows: processes * rowsPerProcess,
      integrity: "ok",
      fts: measure((term) => store.fullTextSearch(term, { limit: 10 })),
      substring: measure((term) => store.simpleSearch(term)),
    };
  });
}

if (process.argv[2] === "writer" && process.send) {
  await writer(process.argv[3], process.argv[4]);
} else {
  const dir = mkdtempSync(join(tmpdir(), "memoryjs-probe-"));
  try {
    const path = join(dir, "memory.db");
    const results = {
      node: process.version,
      version: pkg.version,
      ...languageChecks(),
      consolidation: await probeConsolidation(join(dir, "consolidation.db")),
      ...(await persistence(path)),
      processes,
      rowsPerProcess,
      concurrentWriteMs: await concurrentWrites(path),
      ...(await inspect(path)),
    };
    console.log(JSON.stringify(results, null, 2));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
