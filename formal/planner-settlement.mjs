import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { plannerTransition } from "../dist/automation/intervention-planner.js";

const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "PlannerSettlement.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
}).trim().split("\n");
const modes = {
  active: { enabled: true },
  draining: { enabled: false, settling: true },
  paused: { enabled: false },
};
const phases = ["absent", "reserved", "created", "connected", "configured", "running",
  "settled", "sealed", "failed", "blocked", "uncertain"];
const seen = new Set();
for (const row of rows) {
  const [mode, cancelled, phase, expected] = row.split(" ").map(s => s.split(".").at(-1));
  const key = [mode, cancelled, phase].join("/");
  assert(Object.hasOwn(modes, mode) && ["true", "false"].includes(cancelled) && phases.includes(phase), row);
  assert(!seen.has(key), key);
  seen.add(key);
  assert.equal(
    plannerTransition(modes[mode], cancelled === "true", phase === "absent" ? undefined : phase),
    expected, key,
  );
}
assert.equal(seen.size, Object.keys(modes).length * 2 * phases.length);
console.log(seen.size + " intervention planner states matched Lean");
