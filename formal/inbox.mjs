import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { actionable, disposition } from "../roam/inbox-policy.ts";
const cases = execFileSync("lean", ["-DwarningAsError=true", "--run", "Inbox.lean"], {
  cwd: new URL(".", import.meta.url), encoding: "utf8",
}).trim().split("\n");
assert.equal(new Set(cases).size,88);
for(const row of cases){
  const [kind,needed,active,,answered,expected]=row.split(" ");
  assert.equal(actionable(kind),needed==="true");
  assert.equal(disposition(active==="true",answered==="true"),expected);
}
console.log("88 native Inbox policy cases matched Lean");
