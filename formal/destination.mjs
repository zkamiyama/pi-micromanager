import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { folderTarget, sameDestination } from "../application/destination.mjs";
const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "Destination.lean"], {
  cwd: new URL(".", import.meta.url), encoding: "utf8",
}).trim().split("\n");
for (const choice of [null, "1", "2"]) {
  for (const roots of [[], ["1"], ["2"], ["1","2"]]) {
    const target = choice ?? folderTarget("/a/b", roots.map(id => [id, id === "1" ? "/a" : "/a/b"]));
    for (const list of ["","1","2","12","21","11"]) {
      assert.equal(String(sameDestination(target, Array.from(list, project => ({ project })))), rows.shift());
    }
  }
}
assert.equal(rows.length, 0);
