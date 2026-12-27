import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { verifyHarness } from "../application/windows-source.mjs";

test("local Windows trust still refuses a project-selected PID supervisor", (t) => {
  const root = mkdtempSync(join(tmpdir(), "mm-hyb-pin-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "scripts"));
  writeFileSync(join(root, "scripts", "hyb_compare.mjs"), "untrusted");
  assert.throws(() => verifyHarness(root, true), /Unreviewed harness: scripts\/hyb_compare.mjs/);
});
