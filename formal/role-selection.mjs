import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { roleConflict } from "../packages/renderer/workspace-state.js";
import { modelChoices } from "../studio/model-choices.mjs";

const rows = execFileSync(
  "lean",
  ["-DwarningAsError=true", "--run", "RoleSelection.lean"],
  {
    cwd: new URL(".", import.meta.url),
    encoding: "utf8",
  },
)
  .trim()
  .split("\n");
const models = ["one", "two", "three", "two"].map((model, i) => ({
  provider: "faux",
  model,
  effort: i === 3 ? "high" : "low",
}));
const initial = {
  implementer: { model: 0 },
  qc: { model: 1 },
  architect: { model: 2 },
  supervisor: { model: 2 },
};
const overrides = [
  {},
  {},
  ...Object.entries(initial).map(([k, v]) => ({ [k]: v })),
  { supervisor: null },
  { architect: { effort: "high" } },
];
const seen = new Set();
const root = mkdtempSync(join(tmpdir(), "role-selection-"));
try {
  let host, last;
  for (const row of rows) {
    const [, k, scope, n, expected] =
      /^([0-3]) ([0-7]) (\d+) (true|false)$/.exec(row);
    const key = k + "/" + scope;
    assert(+n < 128 && !(+scope >= 6 && k & 2), row);
    assert(!seen.has(key + "/" + n), row);
    seen.add(key + "/" + n);
    if (last !== key) {
      const alpha = {
        roles: overrides[scope],
        requireDistinctQc: !!(k & 1),
        cascade: k & 2 ? [{ model: 2 }] : false,
      };
      const defaults = { roles: scope === "7" ? { ...initial, supervisor: null } : initial };
      host = modelChoices(
        { models, defaults, profiles: { alpha } },
        mkdtempSync(join(root, "state-")),
        (id) => id === "alpha",
      );
      last = key;
    }
    const project = scope === "0" ? "alpha" : "";
    const before = host.list(project);
    const roles = {
      ...before.roles,
      implementer: n & 3,
      qc: (n >> 2) & 3,
      architect: (n >> 4) & 3,
      supervisor: n & 64 ? 2 : null,
    };
    // Compare the editor's advice with a genuine save under the same policy.
    assert.equal(
      roleConflict(before, roles) === null,
      expected === "true",
      row,
    );
    const save = () => host.save({ project, roles, revision: before.revision });
    if (expected === "true") assert.deepEqual(save().roles, roles, row);
    else {
      assert.throws(save, /quality profile|Architect different/, row);
      assert.deepEqual(host.list(project), before, row);
    }
  }
  assert.equal(seen.size, 28 * 128);
  console.log(seen.size, "Lean / model editor and host role selections passed");
} finally {
  rmSync(root, { recursive: true, force: true });
}
