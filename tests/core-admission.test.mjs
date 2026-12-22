import assert from "node:assert/strict";
import test from "node:test";
import { canDecide, editTest } from "../dist/core/ui-admission.js";

test("An empty selection never matches an unbound pending approval", () => {
  for (const workflowId of ["", " ", "\t", undefined]) {
    assert.equal(canDecide(workflowId, { workflowId, state: "pending" }), false);
  }
  assert.equal(canDecide("0", { workflowId: "0", state: "pending" }), true);
  assert.equal(canDecide("a", { workflowId: "b", state: "pending" }), false);
});

test("Changing draft test arguments leaves the last reviewed command intact", () => {
  const profile = {test: {file: "node", args:["--test"], timeoutMs: 10000}};
  const edited = editTest(profile, "npm", profile.test.args);
  edited.test.args[0] = "test";
  assert.deepEqual(profile.test, {file: "node", args:["--test"], timeoutMs: 10000});
  assert.deepEqual(edited.test, {file: "npm", args:["test"], timeoutMs: 10000});
});
