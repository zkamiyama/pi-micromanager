import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { claimReply, settleReply, evidenceState } from "../roam/draft-state.ts";

const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "RoamContinuity.lean"], {
  cwd: new URL(".", import.meta.url), encoding: "utf8",
}).trim().split("\n");
const inputs = ["", "  東京\n", "Osaka"];
const attempts = [undefined, { phase: "sending", id: "one" }, { phase: "sending", id: "two" },
  ...inputs.slice(1).map(text => ({ phase: "rejected", text })),
  ...inputs.slice(1).map(text => ({ phase: "withheld", text, reason: undefined }))];
const seen = new Set();
for (const row of rows) {
  const [op, a, b, c, d, e] = row.split(" ").map(x => x.split(".").at(-1));
  const key = (op === "claim" ? [op,a,b,c] : op === "finish" ? [op,a,b,c,d] : [op,a]).join("/");
  assert(!seen.has(key), key);
  seen.add(key);
  if (op === "claim") {
    let value = inputs[b];
    const slot = {read: () => value, remove: () => { value = ""; }};
    assert.equal(claimReply(slot, attempts[a], inputs[c]), d === "true", row);
    assert.equal(value, inputs[e], row);
  } else if (op === "finish") {
    assert.deepEqual(settleReply(attempts[a], "one", inputs[c], { status: d }, inputs[b]), attempts[e], row);
  } else {
    assert.equal(op, "evidence");
    const evidence = a & 2 ? { project: a & 8 ? "site" : "other", routing: a & 16 ? "home" : "other" } : undefined;
    assert.equal(evidenceState(!!(a & 1), evidence, "site", a & 4 ? "home" : undefined), b, row);
  }
}
assert.equal(seen.size, 63 + 168 + 32);
console.log(seen.size, "Roam answer and evidence transitions matched Lean");
