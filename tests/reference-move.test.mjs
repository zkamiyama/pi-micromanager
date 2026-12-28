import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Clarifications } from "../dist/security/clarification.js";
import { movedTarget, moveScope } from "../dist/runtime/reference-move.js";
import { referenceNote } from "../dist/automation/verification-issue.js";
import { digest } from "../dist/automation/quality.js";

const pixel = "tests/stage_c_pixel_layout_contract.cpp",
  target = "tests/stage_c_added_contract.cpp";
const before = `const s = readFileSync(new URL('../${pixel}', import.meta.url));\nassert.ok(s.length);`;
const after = before.replace(pixel, target);
test("Exactly one relative literal can move; the assertion, whitespace and every other reference are fixed", () => {
  assert.equal(movedTarget(before, after), target);
  for (const changed of [
    after + "\n",
    after.replace("s.length", "true"),
    before,
    after.replace("new URL", "new URI"),
    after.replace(target, "tests/../other_contract.cpp"),
    after.replace(target, "tests/engine_lifecycle_test_adapter.cpp"),
    after.replace(target, "tests/other.cpp"),
  ])
    assert.equal(movedTarget(before, changed), undefined);
  assert.equal(movedTarget(before + before, after + before), undefined);
  assert.equal(movedTarget(before + "\0", after + "\0"), undefined);
  const b = { projectId: "p", orchestraWorkspaceId: "o", workflowId: "w", taskId: "task" };
  for (const k of Object.keys(b)) assert.notEqual(moveScope({ ...b, [k]: "other" }, 3), moveScope(b, 3));
  assert.notEqual(moveScope(b, 4), moveScope(b, 3));
});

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

test("Only exact, structured historical facts enter independent review and they are not QC credit", () => {
  const sha = "1".repeat(40),
    history = { generation: 4, ticket: digest("job"), manifest: digest("manifest"), sha };
  const details = JSON.stringify({ passed: true, reference: { review: digest("pin"), history } });
  assert.match(referenceNote(details, sha), /generation 4.*Not a current-generation receipt/);
  assert.doesNotMatch(referenceNote(details, "2".repeat(40)), /1\/1/);
  assert.doesNotMatch(referenceNote(details.replace(history.ticket, "untrusted"), sha), /untrusted|1\/1/);
  assert.equal(referenceNote("Prior regression failed at attempt 1", sha), "");
});

import { registerHooks } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { failureProof } from "../dist/automation/counsel.js";
import { regressionPath } from "../dist/automation/quality.js";
import { managedBranch } from "../dist/core/identifiers.js";
import { stageCTestPins, stageCEntryPins } from "../dist/security/stage-c.js";

test("Real linked Git history: a scoped review covers exactly one restored reference for writer and QC", async (t) => {
  // Replace only the five synthetic fixture blob hashes, never the Git
  // validator, production exports or on-disk sources. No Windows job.
  const stub = (pins) => Object.fromEntries(Object.keys(pins).map((name) => [name, digest(name)]));
  const source = `export const stageCTestPins=${JSON.stringify(stub(stageCTestPins))};export const stageCEntryPins=${JSON.stringify(stub(stageCEntryPins))};`;
  const hooks = registerHooks({
    resolve(spec, context, next) {
      if (context.parentURL?.endsWith("reference-move.js?fixture") && spec === "../security/stage-c.js")
        return { url: "data:text/javascript," + encodeURIComponent(source), shortCircuit: true };
      return next(spec, context);
    },
  });
  const { inspectMove, reviewedMove } = await import("../dist/runtime/reference-move.js?fixture").finally(
    () => hooks.deregister(),
  );
  const dir = mkdtempSync(join(tmpdir(), "mm-review-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const projectId = "proj",
    orchestraWorkspaceId = "main",
    workflowId = "wf",
    taskId = "task",
    workspaceId = "git";
  const group = digest(JSON.stringify([projectId, orchestraWorkspaceId])).slice(0, 16);
  const root = join(dir, group, workflowId, taskId),
    spec = { projectId, orchestraWorkspaceId, workflowId, taskId, workspaceId };
  const git = (cwd, ...args) =>
    execFileSync("/usr/bin/git", ["-c", "user.name=Test", "-c", "user.email=test@localhost", ...args], {
      cwd,
      stdio: "pipe",
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin", HOME: dir, GIT_CONFIG_NOSYSTEM: "1" },
    }).trim();
  git(dir, "init", "-q", "-b", "main");
  git(dir, "commit", "--allow-empty", "-qm", "empty");
  git(dir, "worktree", "add", "-q", "-b", managedBranch(group, workflowId, taskId), root);
  function write(name, bytes) {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  }
  function commit(name) {
    git(root, "add", "-A");
    git(root, "commit", "-qm", name);
    return git(root, "rev-parse", "HEAD");
  }
  for (const name of Object.keys({ ...stageCTestPins, ...stageCEntryPins })) write(name, name);
  commit("baseline");
  const file = regressionPath("node", workflowId, taskId, 1),
    guard = "static bool testContract() {\n  return false;\n}\n  if (!testContract()) return 19;\n";
  write(pixel, pixel + "\n" + guard);
  write(file, before);
  const rejected = commit("rejected");
  write(pixel, pixel);
  write(target, guard);
  write(file, after);
  const fixed = commit("restored");
  write("implementation", "candidate");
  const head = commit("implementation");
  function agent(runId, seat, phase) {
    return {
      ...spec,
      runId,
      seat,
      phase,
      requestId: "auto:" + runId,
      sessionId: "durable:" + digest(JSON.stringify([projectId, orchestraWorkspaceId, workflowId, runId])),
    };
  }
  const prior = { ...agent("impl-task-1", "implementer", "sealed"), evidenceRef: "sealed" },
    writer = agent("impl-task-2", "implementer", "settled"),
    qc = agent("qc-task-2", "qc", "settled");
  const contract = {
    attempt: 2,
    version: "v1",
    tdd: "node",
    testFile: regressionPath("node", workflowId, taskId, 2),
  };
  const change = { attempt: 1, original: digest(before), moved: digest(after) };
  const action = { type: "implementation_finished", taskId, testsPassed: false, headSha: fixed },
    details = "sealed quality failure";
  const receipts = {
    red: change.original,
    verification: JSON.stringify({ suite: true, red: false, green: false, passed: false }),
    "rework-failure-v1": failureProof(prior, 1, action, details),
  };
  const ledger = {
    findLaunch: (b) => ({
      ...spec,
      runId: b.runId,
      seat: b.seat,
      kind: b.seat === "qc" ? "qc" : "implementation",
      headSha: head,
      contract: b === prior ? { ...contract, attempt: 1, testFile: file } : contract,
    }),
    qualityReceipt: (b, k) => (b === prior ? receipts[k] : undefined),
    preparedTransition: () => ({ kind: "implementation", action, details }),
    evidence: () => ({ ref: "sealed", kind: "implementation", text: details, sessionId: prior.sessionId }),
  };
  const review = { id: "approved-conflict", scope: moveScope(writer, 1), generation: 3 };
  const broker = {
    stageC: true,
    stageCRefusal: (_dir, key, run) => (key.sha === rejected && run === prior.runId ? [pixel] : undefined),
  };
  const ctx = {
    ledger,
    contract,
    broker,
    root,
    agents: { getRun: () => prior },
    dataDirectory: dir,
    limits: { maxWorkspaceBytes: 1e6 },
    binding: writer,
    decision: () => digest("consumed"),
    applied: () => true,
  };
  const signal = AbortSignal.timeout(30000),
    inspect = () => inspectMove(ctx, change, review, signal);
  const candidate = await inspect();
  assert.equal(candidate.fixed, fixed);
  assert.equal(candidate.current.sha, head);
  const validate = (patch = {}) => reviewedMove({ ...ctx, ...patch }, change, signal);
  assert.equal(await validate(), undefined);
  broker.stageCReview = { ...review, pin: candidate.pin };
  assert.equal((await validate()).targetHash, digest(guard));
  assert.equal((await validate({ binding: qc })).review, candidate.pin);
  for (const patch of [
    { applied: () => false },
    { decision: () => digest("other") },
    { binding: { ...qc, sessionId: writer.sessionId } },
    { broker: { ...broker, stageCRefusal: () => [pixel, "other"] } },
    { broker: { ...broker, stageCReview: { ...broker.stageCReview, scope: moveScope(writer, 2) } } },
    { ledger: { ...ledger, findLaunch: (b) => ({ ...ledger.findLaunch(b), headSha: fixed }) } },
  ])
    assert.equal(await validate(patch), undefined);
  const saved = receipts.red;
  delete receipts.red;
  assert.equal(await validate(), undefined);
  receipts.red = saved;
  for (const name of [...Object.keys(stageCEntryPins), target]) {
    write(name, "altered");
    commit("altered");
    assert.equal(await inspect(), undefined);
    write(name, name === target ? guard : name);
    commit("restore");
    assert.equal((await validate()).review, candidate.pin);
    assert.equal(await validate({ binding: qc }), undefined, "reviewer must not follow a moved HEAD");
  }
});
