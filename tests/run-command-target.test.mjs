import test from "node:test";
import assert from "node:assert/strict";
import { commandTarget } from "../studio/command-target.mjs";

const run = { workflowId: "wf", taskId: "a", runId: "qc-a-1", sessionId: "durable:qc", phase: "running" };
test("Studio matches one exact active run within its mounted project", () => {
  assert.equal(commandTarget([run], run), run);
  for (const key of ["workflowId", "taskId", "runId", "sessionId"]) {
    assert.equal(commandTarget([{ ...run, [key]: "other" }], run), undefined);
    assert.equal(commandTarget([run], { ...run, [key]: "" }), undefined);
  }
});
test("Studio refuses inactive and ambiguous commands", () => {
  for (const phase of ["settled","sealed","failed","uncertain","blocked","reserved","created","connected","configured"])
    assert.equal(commandTarget([{...run, phase}], run), undefined);
  // A Durable session can reconnect after restart. The host rechecks admission.
  const recovering = {...run,connected:false};
  assert.equal(commandTarget([recovering], run), recovering);
  assert.equal(commandTarget([run,run], run), undefined);
  assert.equal(commandTarget([], run), undefined);
});

test("A parked or stopping run cannot receive steering messages", () => {
  for (const state of [{ inputState: "waiting" }, { inputState: "queued" }, { abortRequested: 1 }])
    assert.equal(commandTarget([{ ...run, ...state }], run), undefined);
});
