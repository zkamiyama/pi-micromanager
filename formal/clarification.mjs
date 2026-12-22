import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  canContinueInput,
  failureRoute,
  maySuggestSearch,
} from "../dist/core/clarification.js";
const rows = execFileSync("lean", ["--run", "Clarification.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");
assert.equal(rows.length, 32);
for (const [i, row] of rows.entries()) {
  const bits = Array.from({ length: 5 }, (_, k) => !!(i & (1 << k)));
  const kind = ["auth", "permission", "transient", "unknown"][i % 4];
  assert.equal(
    row,
    [
      i,
      canContinueInput(...bits),
      failureRoute(kind, (i >> 2) % 4, bits[4]),
      maySuggestSearch(...bits),
    ].join(" "),
  );
}
console.log("Clarification and retry gates: 32 Lean rows");

const { impact } = await import("../dist/core/clarification.js");
const counts = execFileSync("lean", ["-DwarningAsError=true", "--run", "Blocked.lean"], {
  cwd: new URL(".", import.meta.url), encoding: "utf8",
}).trim().split("\n");
assert.equal(counts.length, 128);
for (const [i,line] of counts.entries()) {
  const bit = k => Boolean(i & (1 << k));
  const step = (waiting, ...ids) => ({
    status: waiting ? "blocked" : "done", spec: { dependsOn: ids.map(taskId => ({taskId})) }
  });
  const task = bit(1) ? "first" : "other";
  const graph = {
    first: step(false), other: step(false),
    left: step(bit(2), "first"), right: step(bit(3), "first"),
    join: step(bit(4), "left", "right", ...(bit(5) ? ["left"] : [])),
    ...(bit(6) ? { oldDiagnosis: step(false, task) } : {}),
  };
  const comparison = {target:"first",candidates:[{id:"first"},{id:"other"}],
    ...(!bit(0) && {winner:{id:"first"}})};
  assert.equal(line, i + " " + impact(graph,task,[comparison]));
}
console.log(counts.length,"Lean / downstream clarification counts passed");
