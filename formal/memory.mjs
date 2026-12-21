import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mayRecall, sweep, continuePi } from "../dist/core/memory.js";
const rows = execFileSync("lean", ["--run", "Memory.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");
for (const row of rows) {
  const [kind, a, b, c, out] = row.split(" ");
  if (kind === "pi") {
    const bits = row
      .split(" ")
      .slice(1)
      .map((x) => x === "true");
    assert.equal(continuePi(...bits.slice(0, 5)), bits[5]);
    continue;
  }
  const result =
    kind === "recall"
      ? mayRecall(a === "true", b === "true", c === "true")
      : sweep(a === "true", Number(b), Number(c));
  assert.equal(String(result), out, row);
}
assert.equal(new Set(rows).size, 552);
console.log("Memory policy:", rows.length, "Lean cases");
