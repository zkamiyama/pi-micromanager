import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { draftStore } from "../studio/drafts.mjs";

const rows = execFileSync(
  "lean",
  ["-DwarningAsError=true", "--run", "DraftRetention.lean"],
  { cwd: new URL(".", import.meta.url), encoding: "utf8" },
)
  .trim()
  .split("\n");
const state = mkdtempSync(join(tmpdir(), "retention-"));
const open = () => draftStore({ state, projects: {} }, () => false);
let store = open();
const seen = new Set();
const view = () => store.execute("drafts.list", {});
const change = ({ items, retentionVersion }, days) =>
  store.execute("drafts.settings", {
    retentionVersion,
    reviewed: items.map((d) => d.version),
    days,
  });
const edit = ({ items, retentionVersion }) =>
  store.execute("drafts.put", {
    retentionVersion,
    key: "home/",
    version: items[0]?.version ?? null,
    value: { text: String(Number(items[0]?.value.text ?? 0) + 1) },
  });
try {
  for (const line of rows) {
    const [, trace, expected] = /^([0-6]{4}) ((?:[01][0-4x]){4})$/.exec(line);
    assert(!seen.has(trace), trace);
    seen.add(trace);
    let current = change(change(view(), 0), 7);
    let tab = current;
    let observed = "";
    for (const [i, event] of [...trace].entries()) {
      if (i === 2) {
        store.close();
        store = open();
        assert.deepEqual(view(), current, trace);
      }
      try {
        switch (event) {
          case "0":
            tab = view();
            break;
          case "1":
            edit(current);
            break;
          case "2":
            change(current, 0);
            break;
          case "3":
            change(current, 7);
            break;
          case "4":
            edit(tab);
            break;
          case "5":
            change(tab, 0);
            break;
          case "6":
            change(tab, 7);
            break;
        }
        observed += "1";
      } catch (error) {
        assert.match(
          error.message,
          /^Draft (settings changed|list changed|changed or expired|saving is disabled)/,
        );
        assert.deepEqual(view(), current, trace);
        observed += "0";
      }
      current = view();
      if (!current.days) assert.deepEqual(current.items, [], trace);
      observed += current.days ? (current.items[0]?.value.text ?? "0") : "x";
    }
    assert.equal(observed, expected, trace);
  }
  assert.equal(seen.size, 7 ** 4);
  console.log(
    seen.size,
    "Lean / SQLite draft retention histories with restart passed",
  );
} finally {
  store.close();
  rmSync(state, { recursive: true, force: true });
}
