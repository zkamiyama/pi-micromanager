import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { reviewOwnerReply } from "../dist/security/clarification.js";
import {
  canContinueInput,
  failureRoute,
  maySuggestSearch,
  mayRelayFact, mayDelegateInput, screenBeforeHome, mayReviewGap, mayExplainRefusal, mayRecheckMove,
} from "../dist/core/clarification.js";
const rows = execFileSync("lean", ["--run", "Clarification.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");
assert.equal(rows.length, 32 + 16 + 32 + 64 + 64 + 64);
for (const [i, row] of rows.slice(0, 32).entries()) {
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
for (const [i, row] of rows.slice(32, 48).entries()) {
  const text = "https://github.com/example/renderer/tree/development/main/modules " + "1a".repeat(20);
  const value = (i & 2 ? text : "") + (i & 4 ? "" : " ".repeat(701));
  const raw = i & 1 ? (i & 2 && !(i & 8) ? value + "\0" : value) : null;
  const result = reviewOwnerReply(raw);
  assert.equal(row, `reply ${i} ${result.ok ? "allow" : result.reason}`);
  if (result.ok) assert.equal(result.answer, raw);
}
for (const [i, row] of rows.slice(48,80).entries()) {
  const flags = Array.from({length:5}, (_, k) => !!(i & (1 << k)));
  assert.equal(row, `fact ${i} ${mayRelayFact(...flags)} ${mayDelegateInput(...flags)}`);
}
for (const [i, row] of rows.slice(80,144).entries()) {
  const flags = Array.from({length:6}, (_, k) => !!(i & (1 << k)));
  assert.equal(row, `screen ${i} ${screenBeforeHome(...flags)} ${mayReviewGap(...flags)}`);
}
for (const [i, row] of rows.slice(144,208).entries()) {
  const flags = Array.from({length:6}, (_, k) => !!(i & (1 << k)));
  assert.equal(row, `deny ${i} ${mayExplainRefusal(...flags)}`);
}
for (const [i, row] of rows.slice(208).entries()) {
  const flags = Array.from({length:6}, (_, k) => !!(i & (1 << k)));
  assert.equal(row, `move ${i} ${mayRecheckMove(...flags)}`);
}
console.log("64 local refusal and 64 reviewed movement gates matched Lean");
console.log("Supervisor-first: 64 Home deferral + 64 evidence consultation checks");
console.log("Clarification and retry gates: 32 Lean rows, 16 owner reply checks, 32 technical reply and 32 managed follow-up checks");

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
