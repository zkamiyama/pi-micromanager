import { mayAppendLesson } from "../dist/core/incident-policy.js";
// One small, private MemoryJS store per canonical project. Keep the model
// and the temporary worktree out of the identity so a model switch is safe.
import { randomUUID } from "node:crypto";
import { closeSync, lstatSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SQLiteStorage } from "@danielsimonjr/memoryjs/sqlite";
import { AccessTracker, DecayEngine } from "@danielsimonjr/memoryjs/agent";
import { digest } from "../dist/automation/quality.js";
import { embeddingModel, unitVector } from "./memory-encoder.mjs";
import { publicText } from "./evidence.mjs";

const kind = "project-note";
const hash = (parts) => digest(JSON.stringify(parts));
const normalize = (s) =>
  s.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
const requireValue = (ok, reason) => {
  if (!ok) throw Error(reason);
};

function safeFile(path, create) {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const file = path + suffix;
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat && !suffix && create) closeSync(openSync(file, "wx", 0o600));
    if (stat)
      requireValue(
        stat.isFile() &&
          stat.nlink === 1 &&
          stat.uid === process.getuid() &&
          !(stat.mode & 0o077),
        "Unsafe project memory file",
      );
  }
}

// MemoryJS's cached entities can be stale after another writer commits.
// Use a fresh handle even if the previous request was in this process.
async function withStore(path, mode, fn) {
  let guard, store;
  try {
    if (mode !== "read") {
      // Serialize the revision check and single-statement upsert/delete across
      // Studio processes without relying on MemoryJS private driver methods.
      safeFile(path + ".lock", true);
      guard = new DatabaseSync(path + ".lock");
      try {
        guard.exec("BEGIN IMMEDIATE");
      } catch (error) {
        // A busy writer can postpone caching. Still verify the current revision.
        if (mode !== "cache" || error.errcode !== 5) throw error; // SQLITE_BUSY
        guard.close();
        guard = undefined;
      }
    }
    if (!guard && !lstatSync(path, { throwIfNoEntry: false }))
      return fn(null, [], false);
    safeFile(path, mode === "write");
    store = new SQLiteStorage(path);
    await store.ensureLoaded();
    const items = store.getEntitiesByType(kind).map((row) => ({
      id: row.name,
      text: row.observations[0],
      pinned: row.importance === 10,
      updatedAt: row.lastModified,
      ...(row.tags?.length ? { source: row.tags[0] } : {}),
    }));
    return await fn(store, items, !!guard);
  } catch (error) {
    if (error.code)
      throw Error("Project memory unavailable or busy. Reload and retry.");
    throw error;
  } finally {
    try {
      store?.close();
    } finally {
      guard?.close();
    }
  }
}

function safeNote(text) {
  const normalized = normalize(text);
  return (
    text.length > 0 &&
    text.length <= 360 &&
    !/\[withheld\]|パスワード|秘密鍵|認証トークン|apiキー|[\u202a-\u202e\u2066-\u2069]/u.test(
      normalized,
    ) &&
    publicText(normalized, 1000) === normalized &&
    publicText(text, 360) === text
  );
}

function suggestions(host, items) {
  const result = [];
  let recent;
  try {
    recent = host.search("", 24);
  } catch {
    // A busy evidence ledger must not prevent editing or deleting owner notes.
    return [];
  }
  for (const r of recent) {
    if (r.kind !== "qc" || r.outcome !== "fail") continue;
    const source = [r.workflowId, r.runId, r.headSha.slice(0, 12)].join(" / ");
    const text = [r.summary, r.counterexample]
      .filter((s) => s && !s.includes("[withheld]"))
      .join(" ")
      .trim()
      .slice(0, 360);
    if (!safeNote(text) || items.some((item) => item.source === source))
      continue;
    // Run IDs alone can repeat in different workflows.
    result.push({
      runId: hash([r.workflowId, r.runId, r.headSha]),
      text,
      source,
    });
    if (result.length === 4) break;
  }
  return result;
}

// SQLite FTS5 misses words embedded in Japanese sentences. Match complete
// Japanese and Latin tokens even when local semantic search is unavailable.
const segmenter = new Intl.Segmenter("ja", { granularity: "word" });
const stop = new Set(
  "the and for with you what are this that how can from about できる する した です ます ください について 教え これ それ ある いる".split(
    " ",
  ),
);
function terms(text) {
  return new Set(
    Array.from(segmenter.segment(normalize(text)))
      .filter(
        (t) => t.isWordLike && t.segment.length > 1 && !stop.has(t.segment),
      )
      .map((t) => t.segment),
  );
}

function activeNotes(store, items) {
  if (!items.length) return [];
  const decay = new DecayEngine(store, new AccessTracker(store), {
    halfLifeHours: 30 * 24,
    importanceModulation: false,
    accessModulation: false,
  });
  return items
    .map((item) => ({
      item,
      importance: item.pinned
        ? Infinity
        : decay.calculateEffectiveImportance({
            importance: 8,
            createdAt: item.updatedAt,
          }),
    }))
    .filter(({ importance }) => importance > 1);
}

export function selectHints(store, items, request, similarities = new Map()) {
  return rankedHints(activeNotes(store, items), request, similarities);
}

function rankedHints(active, request, similarities = new Map()) {
  const query = terms(request);
  // Only close neighbours can add a semantic match. A nearest neighbour
  // always exists even when an unrelated question has no useful answer.
  const neighbours = active
    .filter(({ item }) => !item.pinned && similarities.get(item.id) >= 0.76)
    .sort(
      (a, b) =>
        similarities.get(b.item.id) - similarities.get(a.item.id) ||
        b.item.updatedAt.localeCompare(a.item.updatedAt),
    )
    .slice(0, 2);
  const best = similarities.get(neighbours[0]?.item.id);
  const semantic = new Map(
    neighbours
      .filter(({ item }) => similarities.get(item.id) >= best - 0.02)
      .map(({ item }) => [item.id, similarities.get(item.id)]),
  );
  return active
    .map(({ item, importance }) => {
      if (item.pinned) return { item, score: Infinity };
      const words = terms(item.text);
      let hits = 0;
      for (const word of query) if (words.has(word)) hits++;
      return {
        item,
        score: (hits + 2 * (semantic.get(item.id) ?? 0)) * importance,
      };
    })
    .filter((x) => x.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score || b.item.updatedAt.localeCompare(a.item.updatedAt),
    )
    .slice(0, 6)
    .map(({ item: { text, updatedAt, pinned } }) => ({
      text,
      updatedAt,
      pinned,
    }));
}

async function cachedVectors(store, notes) {
  const vectors = new Map();
  const metadata = new Map(
    (await store.loadEmbeddingMetadata()).map((row) => [row.entityName, row]),
  );
  for (const { id, text } of notes) {
    const row = metadata.get(id);
    if (
      row?.embeddingModel !== embeddingModel ||
      row.contentHash !== digest(text)
    )
      continue;
    try {
      const vector = store.getEmbedding(id);
      if (unitVector(vector)) vectors.set(id, vector);
    } catch {
      // Regenerate a malformed row from the owner-approved note.
    }
  }
  return vectors;
}

const changed = "Memory changed. Reload and review the current notes.";
export function projectMemory(state, roots, hosts, encoder) {
  const status = () => encoder?.status() ?? "keyword";
  function scope(project) {
    requireValue(
      hosts.has(project) && roots.has(project),
      "Project unavailable",
    );
    const key = hash([project, roots.get(project)]);
    const path = join(state, "memory-" + key + ".sqlite");
    const revision = (items) =>
      hash([key, items.toSorted((a, b) => a.id.localeCompare(b.id))]);
    return { path, revision };
  }

  async function execute(op, i) {
    const { path, revision } = scope(i.project);
    if (op === "memory.preview") {
      const text = i.text;
      requireValue(
        typeof text === "string" && text.trim() && text.length <= 3000,
        "Use 1–3000 characters",
      );
      requireValue(typeof i.revision === "string", changed);
      const { search, hints } = await recall(i.project, text, i.revision);
      return { search, hints };
    }
    const host = hosts.get(i.project);
    const mode = op === "memory.list" ? "read" : "write";
    return withStore(path, mode, async (store, items) => {
      if (op !== "memory.list") {
        requireValue(i.revision === revision(items), changed);
        const existing = items.find((x) => x.id === i.id);
        requireValue(
          existing || (op === "memory.save" && i.id === undefined),
          "Unknown note",
        );
        if (op === "memory.forget") {
          await store.deleteEntities([existing.id]);
        } else {
          requireValue(
            existing || items.length < 128,
            "Up to 128 notes per project",
          );
          requireValue(
            typeof i.pinned === "boolean" &&
              (!i.pinned ||
                items.filter((x) => x !== existing && x.pinned).length < 4),
            "Up to four pinned notes",
          );
          const text = typeof i.text === "string" ? i.text.trim() : "";
          requireValue(
            safeNote(text),
            "Use 1–360 characters without sensitive data",
          );
          requireValue(
            !items.some(
              (x) => x !== existing && normalize(x.text) === normalize(text),
            ),
            "Note already saved",
          );
          let source = existing?.source;
          if (i.runId !== undefined) {
            const candidate = suggestions(host, items).find(
              (c) => c.runId === i.runId,
            );
            requireValue(
              !existing && candidate,
              "Review the current QC candidates",
            );
            source = candidate.source;
          }
          const now = new Date().toISOString();
          if (existing && existing.text !== text)
            store.removeEmbedding(existing.id);
          await store.appendEntity({
            name: existing?.id ?? randomUUID(),
            entityType: kind,
            observations: [text],
            importance: i.pinned ? 10 : 8,
            tags: source ? [source] : [],
            createdAt: now,
            lastModified: now,
          });
        }
        return execute("memory.list", { project: i.project });
      }
      return {
        search: status(),
        revision: revision(items),
        items: items.toSorted(
          (a, b) =>
            b.pinned - a.pinned || b.updatedAt.localeCompare(a.updatedAt),
        ),
        suggestions: suggestions(host, items),
      };
    });
  }
  // Omit the query for revision checks while a plan is in flight.
  async function recall(project, text, expected) {
    const { path, revision } = scope(project);
    const snapshot = await withStore(path, "read", async (store, items) => {
      const current = revision(items);
      if (expected !== undefined) requireValue(current === expected, changed);
      if (text === undefined) return { result: { revision: current } };
      const active = activeNotes(store, items);
      const result = { revision: current, search: status() };
      const words = () => ({
        result: { ...result, hints: rankedHints(active, text) },
      });
      if (result.search !== "local") return words();
      const notes = active
        .map(({ item }) => item)
        .filter((item) => !item.pinned);
      if (!notes.length) return words();
      try {
        return { result, notes, vectors: await cachedVectors(store, notes) };
      } catch {
        result.search = "unavailable";
        return words();
      }
    });
    const { result, notes, vectors } = snapshot;
    if (!notes) return result;

    // Release all handles before waiting for CPU inference. Deleting or editing
    // a note is allowed while encoding, and must invalidate this whole result.
    const missing = notes.filter((note) => !vectors.has(note.id));
    let similarities;
    let generated = [];
    try {
      const { vector, rows, partial } = await encoder.embed(
        text,
        missing.map((note) => note.text),
      );
      if (
        !Array.isArray(rows) ||
        !rows.every(unitVector) ||
        (partial
          ? rows.length >= missing.length
          : rows.length !== missing.length || !unitVector(vector))
      )
        throw Error("Invalid embeddings");
      generated = missing.slice(0, rows.length);
      generated.forEach(({ id }, index) => vectors.set(id, rows[index]));
      if (partial) {
        result.search = "unavailable";
      } else {
        similarities = new Map(
          Array.from(vectors, ([id, row]) => [
            id,
            row.reduce((sum, x, i) => sum + x * vector[i], 0),
          ]),
        );
      }
    } catch {
      result.search = "unavailable";
    }
    return withStore(
      path,
      generated.length ? "cache" : "read",
      (store, items, canWrite) => {
        requireValue(revision(items) === result.revision, changed);
        for (const { id, text: body } of canWrite ? generated : []) {
          try {
            store.storeEmbedding(
              id,
              vectors.get(id),
              embeddingModel,
              digest(body),
            );
          } catch {
            // A cache write failure should only cost a re-encode on the next turn.
            break;
          }
        }
        return {
          ...result,
          hints: selectHints(store, items, text, similarities),
        };
      },
    );
  }
  // Internal only. The caller revalidates the final report. The model never
  // chooses a project, note ID, pin, or the source attached to a note.
  async function remember(project, source, value, current) {
    const text = typeof value === "string" ? value.trim() : "";
    const safe = safeNote(text) && text.length <= 240;
    if (!safe) return false;
    const { path } = scope(project);
    return withStore(path, "write", async (store, items) => {
      const duplicate = items.some(x => x.source === source || normalize(x.text) === normalize(text));
      if (!mayAppendLesson(safe, current(), scope(project).path === path, items.length < 128, duplicate))
        return false;
      const now = new Date().toISOString();
      await store.appendEntity({
        name: randomUUID(), entityType: kind, observations: [text], importance: 8,
        tags: [source], createdAt: now, lastModified: now,
      });
      return true;
    });
  }
  return { execute, recall, remember };
}
