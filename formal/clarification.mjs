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
