import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { renderMessage } from "@pi-micromanager/renderer";

test("The Studio build and renderer workspace have no PI WEB package or plugin", () => {
  for (const path of [
    "package.json",
    "packages/renderer/package.json",
    "package-lock.json",
  ]) {
    const text = readFileSync(path, "utf8");
    assert.doesNotMatch(text, /@(jmfederico|agegr)\/pi-web/);
    assert.equal(JSON.parse(text).piWeb, undefined);
  }
  assert.equal(typeof renderMessage, "function");
  assert.equal(existsSync("dist/pi-web"), false);
  for (const name of ["home.js", "home.css", "diagram.js"])
    assert.ok(existsSync("dist/renderer/" + name));
});
