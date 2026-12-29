import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Clarifications } from "../dist/security/clarification.js";
import { registerHooks } from "node:module";
import { PriorRegressionChange, verificationFinding } from "../dist/automation/verification-issue.js";
import { digest, regressionPath } from "../dist/automation/quality.js";

test("Consumed conflict identity binds a completed owner reply with its admitted input, not a proxy or a new answer", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`create table current_runs(key text primary key,outcome text); create table safety_inputs(run_key text,request_id text);
    insert into current_runs values('run','completed');`);
  const c = new Clarifications(db),
    file = "test/mm-a.test.mjs",
    q = { id: "question", category: "conflict", evidence: "read " + file };
  const answer = () => c.consumedConflict("run", q.id, file);
  c.draft("run", q);
  db.exec(`update owner_questions set parked=1,spent=1,answer='scoped'`);
  assert.equal(answer(), undefined);
  db.exec(`insert into safety_inputs values('run','mm:answer:question')`);
  const pin = answer();
  assert.equal(pin, digest(JSON.stringify([JSON.stringify(q), "scoped"])));
  for (const [column, value] of [
    ["source", "advisor"],
    ["spent", 0],
    ["parked", null],
    ["answer", null],
    ["body", JSON.stringify({ ...q, category: "missing" })],
  ]) {
    db.exec("begin");
    db.prepare("update owner_questions set " + column + "=?").run(value);
    assert.equal(answer(), undefined);
    db.exec("rollback");
  }
  assert.equal(c.consumedConflict("run", q.id, file + "2"), undefined);
  db.exec(`update owner_questions set answer='different'`);
  assert.notEqual(answer(), pin);
  db.exec(`update current_runs set outcome='uncertain'`);
  assert.equal(answer(), undefined);
});

test("no reviewed reference, owner answer or new green test can substitute for a frozen regression", async () => {
  // Report a clean diff even on a changed prior input to exercise the digest
  // check against committed bytes. The real sandbox is covered separately.
  const fixture = `export const sandboxExec = (root,args,readOnly,limits) => limits.check(args,readOnly);
    export const localGit = () => ({exitCode:0,truncated:false,stderr:""});
    export function assertBrokerCheckout() {}
    export function brokerGit() { throw Error("Unexpected mutation"); }`;
  const hooks = registerHooks({
    resolve(spec, context, next) {
      if (context.parentURL?.endsWith("quality-checks.js?fixture") &&
          ["../security/sandbox.js", "../security/git-broker.js"].includes(spec))
        return { url: "data:text/javascript," + encodeURIComponent(fixture), shortCircuit: true };
      return next(spec, context);
    },
  });
  const { verifyQuality, checkFrozenTest } = await import("../dist/runtime/quality-checks.js?fixture")
    .finally(() => hooks.deregister());
  const scope = { projectId: "p", orchestraWorkspaceId: "main", workflowId: "w", taskId: "step" };
  const file = (n) => regressionPath("node", scope.workflowId, scope.taskId, n);
  const before = `assert.ok(readFileSync("fixtures/input.json").length);`;
  const hashes = new Map([[file(1), digest(before)], [file(2), digest("new test")]]);
  const signal = new AbortController().signal;
  let checks = 0;
  const limits = { check(args, readOnly) {
    assert.equal(readOnly, true);
    if (args[1] === "-e") return { exitCode: 0, stdout: hashes.get(args[3]) };
    checks++;
    return { exitCode: 0, stdout: "pass" };
  } };
  for (const prior of ["red", "coverage"]) for (const seat of ["implementer", "qc"]) {
    const binding = { ...scope, seat, runId: seat === "qc" ? "qc-step-2" : "impl-step-2" };
    const ledger = { qualityReceipt({runId}, stage) {
      if (runId === "impl-step-1" && stage === prior) return digest(before);
      if (runId === "impl-step-2" && stage === "red") return hashes.get(file(2));
    } };
    const env = {
      binding, ledger, limits, root: "/workspace",
      contract: { tdd: "node", attempt: 2, testFile: file(2) },
      // Simulate an obsolete exception supplied by an older caller. No
      // such callback may ever be reached, even for a one-literal change.
      referenceScope: digest(JSON.stringify([...Object.values(scope), 1])),
      reference: () => assert.fail("must not consult a replacement proof"),
    };
    hashes.set(file(1), digest(before));
    const pass = await verifyQuality(env, true, signal);
    assert.equal(pass.passed, true);
    assert.equal(JSON.parse(pass.details).reference, undefined);
    const previous = checks;
    for (const after of [before.replace("input.json", "other.json"), before + " ", "assert.ok(true);"]) {
      hashes.set(file(1), digest(after));
      const mismatch = error => error instanceof PriorRegressionChange && error.priorAttempt === 1 &&
        verificationFinding(error).includes("mismatch at attempt 1");
      await assert.rejects(verifyQuality(env, true, signal), mismatch);
      if (seat === "implementer") await assert.rejects(checkFrozenTest(env, signal), mismatch);
      assert.equal(checks, previous, "a changed reproduction is never executed for credit");
    }
  }
});
