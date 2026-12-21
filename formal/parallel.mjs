import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mayDispatch, mayJoin, slots } from "../dist/core/parallel.js";
const rows = execFileSync("lean", ["--run", "Parallel.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");
const fn = { join: mayJoin, dispatch: mayDispatch, slots };
for (const row of rows) {
  const [key, ...args] = row.split(" ");
  const result = args.pop();
  assert.equal(
    String(
      fn[key](...args.map((x) => (key === "slots" ? Number(x) : x === "true"))),
    ),
    result,
    row,
  );
}
assert.equal(new Set(rows).size, 776);
console.log("Parallel scheduling and joins:", rows.length, "Lean cases");
