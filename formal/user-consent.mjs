import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { permissionDecision } from "../dist/core/permissions.js";
import { permissionSummary } from "../dist/core/ui-admission.js";
import {
  parseQuickProfile,
  quickProfileVersion,
  QuickLaunchLedger,
} from "../dist/automation/quick-launch.js";

const rows = execFileSync(
  "lean",
  ["-DwarningAsError=true", "--run", "UserConsent.lean"],
  {
    cwd: new URL(".", import.meta.url),
    encoding: "utf8",
  },
)
  .trim()
  .split("\n");

const first = JSON.parse(
  readFileSync(
    new URL("../examples/trial.one-command.json", import.meta.url),
    "utf8",
  ),
);
const second = structuredClone(first);
second.permissions.actions["github.pr.merge"] = "allow";
const third = structuredClone(first);
third.config.publication.baseBranch = "release";
const profiles = [first, second, third].map(parseQuickProfile);
const version = profiles.map(quickProfileVersion);
assert.equal(new Set(version).size, profiles.length);
const id = "e4623b20-1f78-42bb-8194-afbc5ad9d62e";
const root = mkdtempSync(join(tmpdir(), "user-consent-"));
const book = new QuickLaunchLedger(join(root, "goals.sqlite"));
const cases = new Set();
const counts = { policy: 0, admit: 0 };
try {
  for (const row of rows) {
    const fields = row.split(" ");
    assert.equal(fields.length, 5);
    const [kind, a, b, c, expected] = fields;
    const key = fields.slice(0, 4).join(" ");
    assert(!cases.has(key), row);
    cases.add(key);
    if (kind === "policy") {
      const policy = {};
      if (b !== "-") policy.default = b;
      if (c !== "-") policy.actions = { [a]: c };
      // This formatter feeds both the quick setup and resume confirmations.
      const entries = permissionSummary(policy)
        .split("　/　")
        .map((x) => x.split("　"));
      assert.equal(entries.filter(([name]) => name === a).length, 1, row);
      assert.equal(Object.fromEntries(entries)[a], expected, row);
      assert.equal(permissionDecision(policy, a), expected, row);
    } else if (kind === "admit") {
      // One live SQLite store and isolated project per history. Vary both
      // effective permissions and the destination for identical permissions.
      const scope = ["project-" + cases.size, "owner"];
      const begin = (seen) =>
        book.begin(...scope, "Update docs", id, version[seen]);
      if (b !== "-") {
        book.saveProfile(...scope, profiles[b]);
        begin(b);
      }
      book.saveProfile(...scope, profiles[a]);
      const before = book.list(...scope);
      if (expected === "-") {
        assert.throws(() => begin(c), /settings changed/, row);
        assert.deepEqual(book.list(...scope), before, row);
      } else {
        const receipt = begin(c);
        assert.equal(
          quickProfileVersion(receipt.profile),
          version[expected],
          row,
        );
        assert.deepEqual(book.list(...scope), [receipt], row);
        if (b !== "-") assert.deepEqual([receipt], before, row);
      }
    } else throw Error(row);
    counts[kind]++;
  }
  assert.deepEqual(counts, { policy: 96, admit: 48 });
  console.log(
    rows.length + " Lean / consent display and SQLite admission cases passed",
  );
} finally {
  book.close();
  rmSync(root, { recursive: true, force: true });
}
