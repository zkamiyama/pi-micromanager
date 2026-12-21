import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mayRecall, sweep } from "../dist/core/memory.js";
const rows = execFileSync("lean", ["--run", "Memory.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");
for (const row of rows) {
  const [kind, a, b, c, out] = row.split(" ");
  const result =
    kind === "recall"
      ? mayRecall(a === "true", b === "true", c === "true")
      : sweep(a === "true", Number(b), Number(c));
  assert.equal(String(result), out, row);
}
assert.equal(new Set(rows).size, 520);
console.log("Memory policy:", rows.length, "Lean cases");
