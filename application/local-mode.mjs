import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, renameSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { digest } from "../dist/automation/quality.js";

// Bind owner preferences to both the project and its canonical workspace root.
// A changed server policy or a different checkout cannot inherit a prior grant.
export function localMode(state, roots, initial) {
  const file = join(state, "local-mode.json");
  const saved = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const entries = new Map();
  function key(id) {
    return digest(JSON.stringify([id, roots.get(id), initial.profiles?.[id]?.localYolo ?? null]));
  }
  function read(id) {
    if (!roots.has(id)) throw Error("Unknown project");
    if (!entries.has(id)) {
      const prior = saved[key(id)];
      const enabled = typeof prior === "boolean" ? prior : initial.profiles?.[id]?.localYolo === true;
      entries.set(id, { project: id, enabled, version: randomUUID() });
    }
    return entries.get(id);
  }
  function apply(base) {
    const profiles = { ...base.profiles };
    for (const id of roots.keys()) {
      const { enabled } = read(id);
      if (enabled || profiles[id]?.localYolo)
        profiles[id] = { ...profiles[id], localYolo: enabled };
    }
    return { ...base, profiles };
  }
  function change(input) {
    const { project, enabled, version } = input;
    if (Object.keys(input).length !== 3 || typeof enabled !== "boolean" || read(project).version !== version)
      throw Error("Project settings changed");
    const data = Object.fromEntries([...roots.keys()].map(id => [key(id), id === project ? enabled : read(id).enabled]));
    const tmp = file + "." + randomUUID();
    try {
      writeFileSync(tmp, JSON.stringify(data), { flag: "wx", mode: 0o600 });
      renameSync(tmp, file);
    } finally { rmSync(tmp, { force: true }); }
    entries.set(project, { project, enabled, version: randomUUID() });
    return read(project);
  }
  return { apply, change, read };
}
