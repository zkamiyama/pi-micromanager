import test from "node:test";
import assert from "node:assert/strict";
import {
  mayReplace,
  mayAnswer,
  mayComplete,
} from "../dist/core/report-routing.js";

const version = (revision, generation) => ({ revision, generation });
const current = version(2, 5);

test("Report replacement allows changes at the same version and rejects rollback on either axis", () => {
  assert.equal(mayReplace(undefined, version(0, 0)), true);
  assert.equal(mayReplace(current, { ...current }), true);
  assert.equal(mayReplace(current, version(2, 6)), true);
  assert.equal(mayReplace(current, version(3, 5)), true);
  assert.equal(mayReplace(current, version(1, 6)), false);
  assert.equal(mayReplace(current, version(3, 4)), false);
});

test("An answer needs the current route, question, both versions and an offered pending choice", () => {
  const answer = (v) => mayAnswer(current, v, true, true, true, true);
  assert.equal(answer({ ...current }), true);
  for (const other of [
    version(1, 5),
    version(3, 5),
    version(2, 4),
    version(2, 6),
  ]) {
    assert.equal(answer(other), false);
  }
  for (let guard = 0; guard < 4; guard++) {
    const flags = [true, true, true, true];
    flags[guard] = false;
    assert.equal(mayAnswer(current, current, ...flags), false);
    flags[guard] = "false";
    assert.equal(mayAnswer(current, current, ...flags), false);
  }
});

test("Only a nonempty verified selection in an unblocked stopped workflow is complete", () => {
  assert.equal(mayComplete(2, 2, true, false), true);
  assert.equal(mayComplete(0, 0, true, false), false);
  assert.equal(mayComplete(2, 1, true, false), false);
  assert.equal(mayComplete(2, 3, true, false), false);
  assert.equal(mayComplete(2, 2, false, false), false);
  assert.equal(mayComplete(2, 2, true, true), false);
  assert.equal(mayComplete(2, 2, true, undefined), false);
});

test("The JavaScript boundary rejects values outside the Lean natural number domain", () => {
  const high = Number.MAX_SAFE_INTEGER;
  assert.equal(mayReplace(current, version(high, high)), true);
  for (const n of [-1, 0.5, high + 1, Infinity, NaN, "1", undefined, null]) {
    assert.equal(mayComplete(n, n, true, false), false);
    for (const bad of [version(0, n), version(n, 0)]) {
      assert.equal(mayReplace(undefined, bad), false);
      assert.equal(mayReplace(bad, current), false);
      assert.equal(mayAnswer(bad, bad, true, true, true, true), false);
    }
  }
});
