import test from "node:test";
import assert from "node:assert/strict";
import { cascadeStop, stopRecord } from "../dist/automation/stop-record.js";
import { questions, schedulingState } from "../dist/automation/report-projection.js";
import {
  publicText,
  publicChecks,
} from "../dist/automation/public-evidence.js";
import * as studio from "../studio/evidence.mjs";

function snapshot() {
  return {
    workflow: {
      definition: { id: "w", maxQcRounds: 2 },
      amendments: [],
      tasks: {
        writer: {
          spec: {
            id: "writer",
            title: "Reader",
            description: "Read bytes",
            acceptanceCriteria: ["Keep order"],
          },
          status: "ready",
          attempts: 1,
          qcRounds: 1,
        },
      },
    },
    approvals: [],
    auto: {
      enabled: false,
      status: "Paused by operator",
      config: { maxAttempts: 3 },
    },
  };
}
const ids = (post) => post.options.map((o) => o.id);

test("Public evidence distinguishes words from sensitive names and checks beyond the excerpt", () => {
  for (const text of ["Tokenizer drops spaces.", "Read tokenizer.ts", "The secretary's task-scheduler", "Tokenization"]) {
    assert.equal(publicText(text), text);
  }
  for (const marker of [
    "token", "Secrets", "mySecret", "accessToken", "TOKEN_VALUE", "secretKey", "secretkey", "tokenId",
    "token123", "client_secret=hidden", "tokenizer = hidden", '"secretary": "hidden"',
    "Authorization: Basic hidden", "Bearer hidden", "api-key: hidden", "credentials", "privateDiagnostic",
    "sk-abcdefgh", "key=sk-12345678", "_sk-abcdefgh", "値sk-abcdefgh", "ghp_test", "github_pat_test",
    "a@b.test", "x".repeat(32),
  ]) {
    assert.equal(publicText(`Tokenizer works. ${marker}`, 4), "[withheld]", marker);
  }
});

test("Project only pending local approvals with their exact subjects and no private fields", () => {
  const state = snapshot();
  const approval = {
    id: "gate",
    workflowId: "w",
    taskId: "writer",
    action: "git.commit",
    state: "pending",
    runId: "impl-writer-2",
    target: "linked",
    headSha: "pre-commit",
    fingerprint: "NEVER_INCLUDE",
  };
  state.approvals = [
    approval,
    { ...approval, state: "stale" },
    { ...approval, action: "git.push" },
    {
      ...approval,
      id: "integration",
      action: "git.integrate",
      headSha: "a".repeat(40),
      target: JSON.stringify(["reader", "linked", "b".repeat(40)]),
    },
  ];
  state.workflow.tasks.writer.spec.title = "Authorization NEVER_INCLUDE";
  state.workflow.tasks.writer.spec.description =
    "privateDiagnostic NEVER_INCLUDE";
  state.workflow.tasks.writer.spec.acceptanceCriteria.push(
    "token NEVER_INCLUDE",
  );
  const before = structuredClone(state);
  const posts = questions(state);
  assert.deepEqual(state, before);
  assert.equal(posts.length, 2);
  assert.deepEqual(
    posts.map((p) => p.kind),
    ["permission", "permission"],
  );
  assert.deepEqual(ids(posts[0]), ["approved", "rejected"]);
  assert.equal(posts[0].approval.target, "linked");
  assert.deepEqual(posts[0].criteria, ["Keep order", "[withheld]"]);
  assert.equal(posts[1].approval.headSha, "a".repeat(40));
  assert.match(posts[1].question, /reader/);
  assert.doesNotMatch(JSON.stringify(posts), /NEVER_INCLUDE/);
});

test("A pending approval includes the entire step contract and only its own candidate approach", () => {
  const state = snapshot();
  const spec = state.workflow.tasks.writer.spec;
  spec.description = "条".repeat(3999) + "末";
  spec.acceptanceCriteria = ["検".repeat(499) + "末"];
  const approach = "案".repeat(499) + "末";
  state.workflow.contests = [{ target: "writer", candidates: [
    { id: "other", approach: "Do not show this candidate" },
    { id: "writer", approach },
  ] }];
  state.approvals = [{ state: "pending", action: "git.commit", taskId: "writer" }];
  const [post] = questions(state);
  assert.equal(post.requirements, spec.description);
  assert.deepEqual(post.criteria, spec.acceptanceCriteria);
  assert.equal(post.approach, approach);
  state.workflow.contests[0].candidates[1].approach = "privateDiagnostic NEVER_INCLUDE";
  assert.equal(questions(state)[0].approach, "[withheld]");
});

test("Result reports contain only selected evidence fields, and a pause alone is never completion", () => {
  const state = snapshot();
  assert.equal(questions(state)[0].kind, "paused");
  assert.equal(questions({ ...state, unverified: true })[0].kind, "review");
  const result = {
    taskId: "writer",
    runId: "qc-writer-1",
    headSha: "a".repeat(40),
    summary: "Reviewed",
  };
  const [post] = questions({
    ...state,
    results: [{ ...result, raw: "NEVER_INCLUDE" }],
  });
  assert.equal(post.kind, "complete");
  assert.deepEqual(post.results, [result]);
  assert.deepEqual(ids(post), []);
});

test("Only unblocked verified candidates can be selected, with bounded public evidence", () => {
  assert.equal(studio.publicText, publicText);
  assert.equal(studio.publicChecks, publicChecks);
  const state = snapshot();
  const check = {
    id: 1,
    verdict: "pass",
    file: ".env",
    line: 1,
    evidence: "safe",
    private: "NEVER_INCLUDE",
  };
  const candidate = {
    id: "writer",
    verified: true,
    status: "passed",
    approach: "Stream",
    summary: "ok",
    checks: Array(5).fill(check),
  };
  state.comparisons = [
    {
      target: "writer",
      candidates: [
        candidate,
        { ...candidate, id: "alt", blocked: "Checkout changed" },
        { ...candidate, id: "other", verified: false },
      ],
    },
  ];
  const [post] = questions(state);
  assert.deepEqual(ids(post), ["select/writer"]);
  assert.equal(post.candidates[0].checks.length, 3);
  assert.equal(post.candidates[0].checks[0].file, "[withheld]");
  assert.doesNotMatch(JSON.stringify(post), /NEVER_INCLUDE/);
});

test("Only host stop records, not words in advice, limit Resume or retirement", () => {
  const mayResume = status => schedulingState({ enabled: false, status }).canResume;
  assert.equal(mayResume(undefined), false);
  for (const status of [
    "Paused for supervisor review of writer. Run x requires manual reconciliation (uncertain)",
    "Paused after supervisor review of writer. Main task exceeded 8 attempts.",
    "Paused after supervisor review of writer. Quote this error; manual reconciliation required",
    "Operator requested zero-input Run recovery: How does manual reconciliation work?",
    "Paused safely: Error: Formatter exceeded 3 attempts to parse the example",
  ]) {
    assert.equal(stopRecord(status).reason, undefined);
    assert.equal(mayResume(status), true);
  }
  for (const status of [
    "Manual reconciliation required",
    "Paused safely: Error: Durable Run needs manual reconciliation",
    "Paused on restart: Error: Run impl-1 requires manual reconciliation (uncertain)",
    "Recovery paused safely: Error: Unproved model-only checkpoint; manual reconciliation required",
    "Automatic dependent Git integration denied by owner; manual reconciliation required",
    "Automatic dependent Git integration denied by Workflow policy; manual reconciliation required QC report missing for writer.",
    "Paused safely: Error: Uncommitted files in writer-3; manual reconciliation required",
    "Paused safely: Error: Publication target changed after operation reservation; manual reconciliation required",
  ]) {
    assert.equal(stopRecord(status).reason, "reconcile");
    assert.equal(mayResume(status), false);
  }
  assert.equal(mayResume("Paused safely: Error: Task writer exceeded 4 implementation attempts; human review required"), false);
  assert.equal(mayResume("Paused safely: Error: Task writer exceeded 4 implementation attempts; human review required Run x was interrupted, not completed"), false);
  assert.equal(mayResume("Implementation permission denied for writer"), false);
});

test("An Architect stop retains the correct finding and warns about appended settlement errors", () => {
  const state = snapshot();
  state.auto.status = "Review architect advice before resuming writer Missing or changed project-v1 evidence. Investigate the original job; do not replay.";
  const decision = {event:"pause",role:"architect",taskId:"writer",summary:"Choose an input source",reviewId:"review"};
  state.auto.recoveryHistory = [
    {...decision,taskId:"elsewhere",summary:"wrong step"},
    {...decision,role:"supervisor",summary:"wrong consultation"},decision,
  ];
  const [post]=questions(state);
  assert.equal(post.kind,"recovery");
  assert.equal(post.taskId,"writer");
  assert.equal(post.reviewId,"review");
  assert.match(post.question,/architect/);
  assert.match(post.advice,/settlement.*Choose an input source/);
  assert.doesNotMatch(JSON.stringify(post),/wrong/);
  assert.deepEqual(ids(post),["resume"]);
  decision.summary="private diagnostic: password";
  assert.doesNotMatch(JSON.stringify(questions(state)),/password/);
  state.auto.settling=true;
  assert.deepEqual(ids(questions(state)[0]),[]);
});

test("Recovery advice is tied to the stopped step and cannot add choices", () => {
  const state = snapshot();
  state.workflow.tasks.elsewhere = {
    spec: { id: "elsewhere", title: "Alternative" },
    status: "ready",
  };
  state.auto.status =
    "Paused after supervisor review of writer. Check elsewhere for manual reconciliation.";
  const last = {
    event: "pause",
    taskId: "writer",
    role: "supervisor",
    summary: "Inspect output",
    options: [{ id: "approved" }],
  };
  state.auto.recoveryHistory = [
    { ...last, taskId: "elsewhere", summary: "NEVER_INCLUDE" },
    last,
  ];
  const [post] = questions(state);
  assert.equal(post.report.summary, "Inspect output");
  assert.deepEqual(ids(post), ["resume"]);
  assert.doesNotMatch(JSON.stringify(post), /approved|NEVER_INCLUDE/);
  state.auto.status =
    "Paused safely: Error: Run x requires manual reconciliation";
  assert.deepEqual(ids(questions(state)[0]), []);
  state.auto.enabled = true;
  assert.deepEqual(questions(state), []);
});

test("exhaustion requires a scoped owner decision, never extend, accept or unbounded resume",()=>{
  const state=snapshot();
  state.canExtend=true;
  Object.assign(state.workflow.tasks.writer,{status:"needs_human",cascade:{limit:1,ceiling:3},qcRounds:1});
  const [post]=questions(state);
  assert.deepEqual(ids(post),["continue","reset-qc","reset-all","rethink"]);
  assert.match(post.question,/cascade/i);
  state.workflow.tasks.writer.attempts=3;
  assert.deepEqual(ids(questions(state)[0]),["rethink"]);
});

test("A settled single cascade permit exposes Start, not another recovery decision", () => {
  const s = snapshot();
  const t = s.workflow.tasks.writer;
  s.canExtend = true;
  s.auto.status = cascadeStop(t.spec.id);
  t.cascade = { limit: 1, ceiling: 2, permit: 2 };
  s.workflow.tasks.peer = { spec: { id: "peer", title: "Independent" }, status: "ready" };
  for (const reset of [undefined, "reset-qc", "reset-all"]) {
    t.cascade.reset = reset;
    const before = structuredClone(s);
    const posts = questions(s);
    assert.deepEqual(posts.map(p => [p.kind, p.taskId, ids(p)]), [["paused", "writer", ["resume"]]]);
    assert.deepEqual(s, before);
  }

  for (const change of [
    x => { delete x.workflow.tasks.writer.cascade.permit; },
    x => { x.workflow.tasks.writer.cascade.permit = 1; },
    x => { x.workflow.tasks.writer.cascade.permit = 3; },
    x => { x.workflow.tasks.writer.cascade.rethink = true; },
    x => { x.workflow.tasks.writer.cascade.limit = 2; },
    x => { x.workflow.tasks.writer.cascade.ceiling = 1; },
    x => { x.auto.config.maxAttempts = 1; },
    x => { x.workflow.tasks.writer.qcRounds = x.workflow.definition.maxQcRounds; },
    x => { x.canExtend = false; },
    x => { x.auto.status = cascadeStop("peer"); },
    x => { x.auto.status += " Missing or changed evidence."; },
    x => { x.auto.status = "Paused for supervisor review of writer. " + cascadeStop("writer"); },
    x => { x.auto.status = "Manual reconciliation required"; },
  ]) {
    const other = structuredClone(s);
    change(other);
    assert.equal(questions(other)[0].kind, "recovery", String(change));
  }
  s.auto.settling = true;
  assert.deepEqual(questions(s).map(ids), [[]]);
  s.auto.settling = false;
  s.auto.enabled = true;
  assert.deepEqual(questions(s), []);
});

test("Home ranks clarification by downstream impact and cannot offer an approval",()=>{
 const s=snapshot();
 s.workflow.tasks.consumer={spec:{id:"consumer",dependsOn:[{taskId:"writer"}]},status:"blocked"};
 s.inputs=["consumer","writer"].map(taskId=>({taskId,id:"q-"+taskId,question:"How long?",impact:"timeout",criterion:1,category:"missing",alternative:"seconds",evidence:"read README"}));
 const p=questions(s);
 assert.equal(p[0].taskId,"writer");
 assert.equal(p[0].blockedCount,1);
 assert.deepEqual(ids(p[0]),["clarify"]);
 assert.match(p[0].advice,/read README/);
 delete s.inputs;
 s.auto.status="Paused safely: Error: Pi Durable provider is not authenticated: fixture";
 assert.match(questions(s)[0].question,/authentication/);
});

test("Home counts work held by any undecided comparison candidate, not completed investigations", () => {
  const s = snapshot();
  const step = (id, status, ...parents) => ({
    spec: { id, title: id, dependsOn: parents.map(taskId => ({taskId})) }, status
  });
  s.workflow.tasks = {
    writer: step("writer", "passed"),
    alternate: step("alternate", "running"),
    prior: step("prior", "done", "alternate"),
    audit: step("audit", "done", "prior"),
    a: step("a", "blocked", "writer"),
    b: step("b", "blocked", "writer"),
    join: step("join", "blocked", "a", "b")
  };
  s.workflow.contests = [{target:"writer", candidates:[{id:"writer"},{id:"alternate"}]}];
  s.inputs = [{taskId:"alternate",id:"q",criterion:1,question:"How long?",impact:"timeout",
    category:"missing",alternative:"seconds",evidence:"read README"}];
  const [question] = questions(s);
  assert.equal(question.blockedCount,3);
  assert.match(question.status,/3 downstream/);
  assert.deepEqual(ids(question),["clarify"]);
  delete s.workflow.contests;
  assert.equal(questions(s)[0].blockedCount,0);
});

test("A restart with unproved work is not an unanswered clarification",()=>{
  const state=snapshot();
  state.auto.status="Paused on restart: Error: Run impl-writer-1 requires manual reconciliation (uncertain)";
  const [post]=questions(state);
  assert.equal(post.kind,"recovery");assert.match(post.advice,/Do not resend/);assert.deepEqual(post.options,[]);
});
