import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { digest } from "../dist/automation/quality.js";

const hash = value => digest(JSON.stringify(value));
const valid = limit => Number.isSafeInteger(limit) && limit >= 1 && limit <= 10;
function check(ok) {
  if (!ok) throw Error("Invalid or stale project attempt limit");
}

// A preference for *new* profiles. No workflow identifier or run control is
// accepted here. The owner file, not a project checkout, supplies the defaults.
export function attemptLimits(state, roots, initial, profile) {
  const path = join(state, "attempt-limits.json");
  let entries = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  check(entries && typeof entries === "object" && !Array.isArray(entries));
  for (const [key, row] of Object.entries(entries)) {
    check(/^[a-f0-9]{64}$/.test(key) && row && Object.keys(row).length === 2 &&
      (row.limit === null || valid(row.limit)) && typeof row.revision === "string" &&
      /^[a-f0-9-]{36}$/.test(row.revision));
  }

  function key(project) {
    check(typeof project === "string" && roots.has(project));
    return hash([project, roots.get(project), initial.defaults, initial.profiles?.[project]]);
  }
  function withLimit(base, id, limit) {
    return { ...base, profiles: { ...base.profiles, [id]: { ...base.profiles?.[id], attempts: limit } } };
  }
  function apply(base) {
    let result = base;
    for (const id of roots.keys()) {
      const limit = entries[key(id)]?.limit;
      if (limit != null) {
        result = withLimit(result, id, limit);
        profile(result, id); // Revalidate persisted settings with the same parser as admission.
      }
    }
    return result;
  }
  function read(project, base) {
    const id = key(project);
    const row = entries[id];
    const inherited = profile(base, project);
    const fixed = base.profiles?.[project]?.cascade ?? base.defaults?.cascade;
    const min = Array.isArray(fixed) ? (inherited.recovery.architectAfter ?? 3) + fixed.length + 1 : 1;
    const choices = [];
    for (let attempts = min; attempts <= 10; attempts++) {
      const { recovery } = profile(withLimit(base, project, attempts), project);
      const stop = recovery?.cascade ? (recovery.architectAfter ?? 3) + recovery.cascade.length + 1 : null;
      choices.push({ attempts, qcRounds: recovery ? attempts : 3, stop });
    }
    return { project, inherited: inherited.maxAttempts, limit: row?.limit ?? null, choices,
      version: hash([id, inherited.quality.version, row ?? null]) };
  }
  // Keep the revision on reset: an old open editor or queued send must not
  // become current again after an intervening change and reset.
  function routing(project) {
    const ids = project ? [project] : [...roots.keys()].sort();
    const pins = ids.flatMap(id => {
      if (!roots.has(id)) return [];
      const row = entries[key(id)];
      return row ? [[id, row.revision]] : [];
    });
    return pins.length ? ["project-attempts-v1", hash(pins)] : [];
  }
  function change(input, base) {
    const { project, version, limit } = input;
    const current = read(project, base);
    check(Object.keys(input).length === 3 && version === current.version &&
      (limit === null || current.choices.some(c => c.attempts === limit)));
    const next = { ...entries, [key(project)]: { limit, revision: randomUUID() } };
    const tmp = path + "." + randomUUID();
    try {
      writeFileSync(tmp, JSON.stringify(next), { flag: "wx", mode: 0o600, flush: true });
      renameSync(tmp, path);
    } finally {
      rmSync(tmp, { force: true });
    }
    entries = next;
    return read(project, base);
  }
  return { read, change, apply, routing, overridden: id => roots.has(id) && entries[key(id)]?.limit != null };
}
