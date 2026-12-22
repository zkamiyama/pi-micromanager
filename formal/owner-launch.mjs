import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { observeLaunch } from "../tests/owner-launch.mjs";

const expected = execFileSync("lean", ["--run", "OwnerLaunch.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n")
  .map((line) => {
    const [name, first, retry] = line.split(" ");
    assert.match(line, /^OwnerLaunch\.Action\.\w+ (true|false) (true|false)$/);
    return {
      action: name.split(".").at(-1),
      first: Number(first === "true"),
      retry: Number(retry === "true"),
    };
  });
const actions = expected.map((row) => row.action);
assert.equal(new Set(actions).size, 7);
assert.deepEqual(await observeLaunch(actions), expected);
console.log(
  `${actions.length} Lean / Chromium preview approval scenarios passed`,
);
