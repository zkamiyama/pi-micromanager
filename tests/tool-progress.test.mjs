import test from "node:test";
import assert from "node:assert/strict";
import { ToolProgress } from "../dist/runtime/tool-progress.js";
import { parseProductionPolicy } from "../dist/security/policy.js";

test("A batch of repeated calls counts once and changing arguments or errors breaks the streak", () => {
  const progress = new ToolProgress(4);
  const fail = (path, error) => progress.failure("read", { path }, error);
  const next = (path, error) => {
    progress.nextRequest();
    return fail(path, error);
  };
  for (let i = 0; i < 8; i++) assert.equal(fail("foo", "missing"), undefined);
  assert.equal(next("foo", "missing"), undefined);
  assert.equal(next("bar", "missing"), undefined);
  assert.equal(next("bar", "empty"), undefined);
  assert.equal(next("bar", "empty"), undefined);
  assert.equal(next("bar", "empty"), "hint");
  progress.reset();
  assert.equal(next("bar", "empty"), undefined);
  assert.equal(next("bar", "empty"), undefined);
  assert.equal(next("bar", "empty"), "hint");
  assert.equal(next("bar", "empty"), "stop");
});

test("Only the owner may set the repeated-error limit and it leaves time for recovery", () => {
  const parse = limit => parseProductionPolicy({
    mode: "local-owner",
    projectRoots: [process.cwd()],
    models: [{provider:"faux",model:"faux-1"}],
    ...(limit === undefined ? {} : {limits:{maxRepeatedToolErrors:limit}}),
  }).limits.maxRepeatedToolErrors;
  assert.equal(parse(), 0);
  for (const limit of [0,4,64]) assert.equal(parse(limit),limit);
  for (const value of [null,1,3,4.5,65,-2,"5"]) assert.throws(()=>parse(value), /Invalid run budget/);
});

test("Alternating failures warn once per cycle without consuming the identical-error limit", () => {
  for (const pattern of ["ab", "abc"]) {
    const progress = new ToolProgress(4);
    const observations = [];
    for (const file of pattern.repeat(6)) {
      progress.nextRequest();
      observations.push(progress.failure("read", { file }, "missing"));
      assert.equal(progress.failure("read", { file }, "missing"), undefined);
    }
    assert.equal(observations[pattern.length * 3 - 1], "cycle");
    assert.deepEqual(observations.filter(Boolean), ["cycle"]);
  }
});

test("Progress, changed errors, gaps and mixed batches break an alternating cycle", () => {
  for (const change of ["progress", "different", "gap", "mixed"]) {
    const progress = new ToolProgress();
    const step = (file, error = "missing") => {
      progress.nextRequest();
      return progress.failure("read", { file }, error);
    };
    for (const file of "ababa") assert.equal(step(file), undefined);
    if (change === "progress") progress.reset();
    if (change === "mixed") progress.failure("read", { file: "c" }, "missing");
    if (change === "gap") progress.nextRequest();
    assert.equal(step("b", change === "different" ? "empty" : "missing"), undefined);
    progress.reset();
    for (const file of "ababa") assert.equal(step(file), undefined);
    assert.equal(step("b"), "cycle");
  }
});
