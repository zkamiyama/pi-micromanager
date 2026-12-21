// One small, private MemoryJS store per canonical project. Keep the model
// and the temporary worktree out of the identity so a model switch is safe.
import { randomUUID } from "node:crypto";
import { closeSync, lstatSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SQLiteStorage } from "@danielsimonjr/memoryjs/sqlite";
import { AccessTracker, DecayEngine } from "@danielsimonjr/memoryjs/agent";
import { digest } from "../dist/automation/quality.js";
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
async function withStore(path, write, fn) {
  let guard, store;
  try {
    if (write) {
      // Serialize the revision check and single-statement upsert/delete across
      // Studio processes without relying on MemoryJS private driver methods.
      safeFile(path + ".lock", true);
      guard = new DatabaseSync(path + ".lock");
      guard.exec("BEGIN IMMEDIATE");
    }
    if (!write && !lstatSync(path, { throwIfNoEntry: false }))
      return fn(null, []);
    safeFile(path, write);
    store = new SQLiteStorage(path);
    await store.ensureLoaded();
    const items = store.getEntitiesByType(kind).map((row) => ({
      id: row.name,
      text: row.observations[0],
      pinned: row.importance === 10,
      updatedAt: row.lastModified,
      ...(row.tags?.length ? { source: row.tags[0] } : {}),
    }));
    return await fn(store, items);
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
// Japanese and Latin tokens, with no network, embedding model or access boost.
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

export function selectHints(store, items, request) {
  if (!items.length) return [];
  const decay = new DecayEngine(store, new AccessTracker(store), {
    halfLifeHours: 30 * 24,
    importanceModulation: false,
    accessModulation: false,
  });
  const query = terms(request);
  return items
    .map((item) => {
      if (item.pinned) return { item, score: Infinity };
      const importance = decay.calculateEffectiveImportance({
        importance: 8,
        createdAt: item.updatedAt,
      });
      if (importance <= 1) return { item, score: 0 };
      const words = terms(item.text);
      let hits = 0;
      for (const word of query) if (words.has(word)) hits++;
      return { item, score: hits * importance };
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

export function projectMemory(state, roots, hosts) {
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
    const host = hosts.get(i.project);
    return withStore(path, op !== "memory.list", async (store, items) => {
      if (op !== "memory.list") {
        requireValue(
          i.revision === revision(items),
          "Memory changed. Reload and review the current notes.",
        );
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
  async function recall(project, text) {
    const { path, revision } = scope(project);
    return withStore(path, false, (store, items) => ({
      revision: revision(items),
      ...(text !== undefined ? { hints: selectHints(store, items, text) } : {}),
    }));
  }
  return { execute, recall };
}
