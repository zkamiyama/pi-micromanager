import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { observed } from "../tests/owner-chat.mjs";

const expected = JSON.parse(execFileSync(
  "lean", ["-DwarningAsError=true", "--run", "OwnerChat.lean"],
  { cwd: new URL(".", import.meta.url), encoding: "utf8" },
));
assert.equal(expected.projects.length, 10);
assert.deepEqual(expected.keyboard.map(x => x.length), [16, 16]);
assert.deepEqual(observed, expected);
console.log("PASS Lean / Chromium Home project isolation, Enter, edits and history");
