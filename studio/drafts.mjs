import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { normalizeStep } from "./profiles.mjs";
import { digest } from "../dist/automation/quality.js";

function check(ok) {
  if (!ok) throw Error("Invalid draft or retention setting");
}

function fields(value, keys) {
  check(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((k) => Object.hasOwn(value, k)),
  );
}

const id = (x) => typeof x === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(x);
const versionId = (s) =>
  typeof s === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
    s,
  );
const text = (x) =>
  typeof x === "string" && x.length <= 16000 && !x.includes("\0");

// Preserve incomplete edits, never creation consent, commands, session handles
// or a prior policy review. The normal launch path still validates every field.
function validate(kind, value) {
  if (kind === "home") {
    fields(value, ["text"]);
    check(text(value.text));
  } else if (kind === "step") {
    // Older drafts have no timing preference. Never persist a command or session.
    const keys = ["text", "revision", "runId"];
    // A delivery ID is an opaque retry token. It cannot initiate a send.
    if (value?.deliveryId !== undefined) {
      keys.push("deliveryId");
      check(versionId(value.deliveryId));
    }
    if (value?.next !== undefined) {
      keys.push("next");
      check(typeof value.next === "boolean");
    }
    fields(value, keys);
    check(
      text(value.text) &&
        Number.isSafeInteger(value.revision) &&
        value.revision >= 0 &&
        (value.runId === null || id(value.runId)),
    );
  } else {
    const keys = ["tasks"];
    if (value?.project !== undefined) {
      keys.push("project");
      check(value.project === "" || id(value.project));
      if (value.sourceVersion !== undefined) {
        keys.push("sourceVersion");
        check(versionId(value.sourceVersion));
      }
    }
    fields(value, keys);
    check(
      Array.isArray(value.tasks) &&
        value.tasks.length &&
        value.tasks.length <= 6,
    );
    for (const task of value.tasks) {
      fields(task, ["project", "goal", "steps"]);
      check(
        text(task.project) &&
          text(task.goal) &&
          Array.isArray(task.steps) &&
          task.steps.length &&
          task.steps.length <= 8,
      );
      for (const [i, step] of task.steps.entries()) {
        const labels = ["title", "requirements", "constraints", "nonGoals"];
        fields(step, [...labels, "criteria", "after"]);
        check(
          labels.every((k) => text(step[k])) &&
            Array.isArray(step.criteria) &&
            step.criteria.length <= 2106 &&
            step.criteria.every(text) &&
            Array.isArray(step.after) &&
            step.after.every((n) => Number.isInteger(n) && n >= 1 && n <= i) &&
            new Set(step.after).size === step.after.length,
        );
      }
    }
  }
}

export function draftStore(
  { state, projects, newProjectRoot },
  hasProject,
  submitted = () => false,
) {
  // Dynamically created projects share the same creation root. Adding one
  // must not invalidate unrelated drafts on the next Studio restart.
  const scope = digest(
    JSON.stringify([state, newProjectRoot, Object.entries(projects).sort()]),
  );
  const db = new DatabaseSync(join(state, "drafts.sqlite"));
  // An older workspace used port-specific browser storage. We can't infer
  // consent from a different origin, even if a draft survives the upgrade.
  const upgrading = db
    .prepare(
      `
    SELECT 1 FROM sqlite_schema WHERE name='retention'
      AND NOT EXISTS (SELECT 1 FROM sqlite_schema WHERE name='launch_preferences')
  `,
    )
    .get();
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS retention (
      scope TEXT PRIMARY KEY, days INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS retention_revisions (
      scope TEXT PRIMARY KEY, version TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS drafts (
      scope TEXT NOT NULL REFERENCES retention(scope) ON DELETE CASCADE,
      key TEXT NOT NULL, version TEXT NOT NULL, at INTEGER NOT NULL,
      value TEXT NOT NULL, PRIMARY KEY(scope,key)
    );
    CREATE TABLE IF NOT EXISTS launch_preferences (
      scope TEXT PRIMARY KEY, version TEXT NOT NULL,
      autoStart INTEGER NOT NULL CHECK(autoStart IN (0,1)),
      autoFollow INTEGER NOT NULL CHECK(autoFollow IN (0,1))
    );
  `);
  // The revision survives switching storage off. A delayed first write
  // with version=null must not become valid again on a later opt-in.
  db.prepare("INSERT OR IGNORE INTO retention_revisions VALUES (?,?)").run(
    scope,
    randomUUID(),
  );
  const retentionVersion = () =>
    db
      .prepare("SELECT version FROM retention_revisions WHERE scope=?")
      .get(scope).version;
  // Keep this independent of retention. Deleting drafts never resets consent.
  const previous = db
    .prepare("SELECT 1 FROM retention WHERE scope=?")
    .get(scope);
  const initial = upgrading || previous ? 0 : 1;
  db.prepare(
    `INSERT OR IGNORE INTO launch_preferences
    (scope,version,autoStart,autoFollow) VALUES(?,?,?,?)`,
  ).run(scope, randomUUID(), initial, initial);

  function preferences() {
    const row = db
      .prepare(
        "SELECT version,autoStart,autoFollow FROM launch_preferences WHERE scope=?",
      )
      .get(scope);
    if (
      !row?.version ||
      ![0, 1].includes(row.autoStart) ||
      ![0, 1].includes(row.autoFollow)
    )
      throw Error("Home preferences unavailable.");
    return {
      version: row.version,
      autoStart: !!row.autoStart,
      autoFollow: !!row.autoFollow,
    };
  }

  function savePreferences(input) {
    fields(input, ["version", "autoStart", "autoFollow"]);
    const { version, autoStart, autoFollow } = input;
    if (typeof autoStart !== "boolean" || typeof autoFollow !== "boolean")
      throw Error("Invalid Home preferences.");
    if (preferences().version !== version)
      throw Error("Home preferences changed. Reload before editing.");
    db.prepare(
      `UPDATE launch_preferences SET version=?,autoStart=?,autoFollow=?
      WHERE scope=?`,
    ).run(randomUUID(), Number(autoStart), Number(autoFollow), scope);
    return preferences();
  }
  const expire = db.prepare(`DELETE FROM drafts WHERE at <= ? - 86400000 *
    (SELECT days FROM retention WHERE scope=drafts.scope)`);
  expire.run(Date.now());

  function source(key, version) {
    check(typeof key === "string" && key.length <= 180 && versionId(version));
    return digest(JSON.stringify([scope, key, version]));
  }
  function retire(key, version) {
    db.prepare("DELETE FROM drafts WHERE scope=? AND key=? AND version=?").run(
      scope,
      key,
      version,
    );
  }
  function matchesRevision(key, version, matches) {
    // A tab can remain open beyond the retention period without listing drafts.
    expire.run(Date.now());
    const row = db
      .prepare("SELECT value FROM drafts WHERE scope=? AND key=? AND version=?")
      .get(scope, key, version);
    return !!row && matches(JSON.parse(row.value));
  }
  function checkRevision(key, version, matches) {
    if (!matchesRevision(key, version, matches))
      throw Error(
        "Draft changed, expired or already submitted. Compare copies in Drafts and check the inbox.",
      );
  }

  function checkSource(project, version, text) {
    const key = "home/" + project;
    checkRevision(
      key,
      version,
      (value) => value.text === text && !submitted(source(key, version)),
    );
  }

  // A saved edit supplies the Durable request ID. Only the exact message
  // and timing in the same project, workflow and step may use it.
  function matchesMessage({ project, workflowId, taskId, draftVersion, requestId, text, action }) {
    return versionId(draftVersion) && [project, workflowId, taskId].every(id) &&
      matchesRevision("step/" + project + "/" + workflowId + "/" + taskId, draftVersion,
        (value) => requestId === (value.deliveryId ?? draftVersion) &&
          value.text === text && action === (value.next ? "followUp" : "steer"));
  }

  function checkPlan({
    batch,
    planVersion,
    tasks,
    sourceProject,
    sourceVersion,
  }) {
    // Batch admission has already claimed this revision in its transaction.
    // Compare editable fields only. Creation and profile consent are separate.
    const editable = ({ project, goal, steps }) => ({
      project: project.trim(),
      goal: goal.trim(),
      // Drafts keep incomplete lines and indentation. Compare exactly the
      // fields used by the launch parser after dropping empty criteria.
      steps: steps.map(step => normalizeStep({
        ...step, criteria: step.criteria.filter(line => line.trim()),
      })),
    });
    checkRevision(
      "plan/" + batch,
      planVersion,
      (value) =>
        value.sourceVersion === sourceVersion &&
        (sourceVersion === undefined || value.project === sourceProject) &&
        isDeepStrictEqual(value.tasks.map(editable), tasks.map(editable)),
    );
  }

  function put(input, now) {
    fields(input, ["key", "version", "value"]);
    const { key, version, value } = input;
    check(typeof key === "string" && key.length <= 180);
    const parts = key.split("/");
    const [kind, target, wf, task] = parts;
    check(
      (kind === "home" &&
        parts.length === 2 &&
        (target === "" || hasProject(target))) ||
        (kind === "step" &&
          parts.length === 4 &&
          hasProject(target) &&
          id(wf) &&
          id(task)) ||
        (kind === "plan" &&
          parts.length === 2 &&
          id(target) &&
          target.length <= 39),
    );
    if (value !== null) validate(kind, value);
    const saved = db
      .prepare("SELECT version FROM drafts WHERE scope=? AND key=?")
      .get(scope, key);
    if ((saved?.version ?? null) !== version)
      throw Error(
        "Draft changed or expired. Compare both copies in Drafts before saving.",
      );
    if (value === null) {
      db.prepare("DELETE FROM drafts WHERE scope=? AND key=?").run(scope, key);
      return { version: null };
    }
    const body = JSON.stringify(value);
    const bytes = Buffer.byteLength(body);
    const other = db
      .prepare(
        `SELECT count(*) AS n,
      coalesce(sum(length(CAST(value AS BLOB))),0) AS bytes
      FROM drafts WHERE scope=? AND key<>?`,
      )
      .get(scope, key);
    if (
      bytes > 240000 ||
      other.n >= 128 ||
      other.bytes + bytes > 2 * 1024 * 1024
    )
      throw Error(
        "Draft limit reached. Shorten the draft or remove another saved draft.",
      );
    const next = randomUUID();
    db.prepare(
      "INSERT OR REPLACE INTO drafts(scope,key,version,at,value) VALUES(?,?,?,?,?)",
    ).run(scope, key, next, now, body);
    return { version: next };
  }
  function act(op, input, now) {
    if (op === "launch.preferences")
      return Object.keys(input).length ? savePreferences(input) : preferences();
    expire.run(now);
    if (op === "drafts.put" || op === "drafts.settings") {
      if (input?.retentionVersion !== retentionVersion())
        throw Error(
          "Draft settings changed. Review the current settings in Drafts.",
        );
      const { retentionVersion: _, ...rest } = input;
      input = rest;
    }
    if (op === "drafts.settings") {
      fields(input, ["days", "reviewed"]);
      check([0, 1, 7, 30].includes(input.days));
      // Changing the lifetime applies to every saved copy, including ones
      // created in another tab. Compare the whole view inside this transaction.
      const current = db
        .prepare("SELECT version FROM drafts WHERE scope=?")
        .all(scope)
        .map((row) => row.version)
        .sort();
      if (
        !Array.isArray(input.reviewed) ||
        !isDeepStrictEqual(input.reviewed.toSorted(), current)
      )
        throw Error("Draft list changed. Review the saved copies in Drafts.");
      db.prepare("UPDATE retention_revisions SET version=? WHERE scope=?").run(
        randomUUID(),
        scope,
      );
      if (input.days === 0) {
        db.prepare("DELETE FROM retention WHERE scope=?").run(scope);
      } else {
        db.prepare(
          `INSERT INTO retention(scope,days) VALUES(?,?)
          ON CONFLICT(scope) DO UPDATE SET days=excluded.days`,
        ).run(scope, input.days);
        expire.run(now);
      }
    }
    const days =
      db.prepare("SELECT days FROM retention WHERE scope=?").get(scope)?.days ??
      0;
    if (op === "drafts.put") {
      if (!days) throw Error("Draft saving is disabled.");
      return put(input, now);
    }
    check(op === "drafts.settings" || op === "drafts.list");
    const items = db
      .prepare(
        "SELECT key,version,at,value FROM drafts WHERE scope=? ORDER BY at DESC,rowid DESC",
      )
      .all(scope)
      .filter(({ key, version }) => {
        if (!submitted(source(key, version))) return true;
        // Admission and its draft claims committed before a possible crash.
        retire(key, version);
        return false;
      })
      .map((row) => ({ ...row, value: JSON.parse(row.value) }));
    return { days, items, retentionVersion: retentionVersion() };
  }
  return {
    close: () => db.close(),
    preferences,
    source,
    checkSource,
    matchesMessage,
    checkPlan,
    retire,
    execute(op, input) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = act(op, input, Date.now());
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
