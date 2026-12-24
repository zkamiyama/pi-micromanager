import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { acceptsEffort } from "../studio/role-effort.mjs";
const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "RoleEffort.lean"], {
  cwd: new URL(".", import.meta.url), encoding: "utf8",
}).trim().split("\n");
const names = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
let i = 0;
for (let mask = 0; mask < 128; mask++) {
  const levels = [names.filter((_, bit) => mask & (1 << bit)), []];
  for (const model of [null, 0, 1])
    for (const effort of [null, ...names])
      assert.equal(String(acceptsEffort(levels, model, effort)), rows[i++]);
}
assert.equal(i, rows.length);
console.log(i, "role effort selections matched Lean");
