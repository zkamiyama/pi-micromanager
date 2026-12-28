import test from "node:test";
import assert from "node:assert/strict";
import { mayRelayFact } from "../dist/core/clarification.js";
import { selectTechnicalFact, stageCReply, technicalBasis } from "../dist/automation/technical-reply.js";
import { sealedFailure } from "../dist/automation/approval-rework.js";
import { validatedInput } from "../dist/security/clarification.js";

const q = {
  id: "q1", criterion: 2, category: "missing", impact: "wslpath is missing", technical: true,
  question: "Can you provide the Windows stage_c_pixel_layout_contract 1/1 logs?",
  alternative: "Wait for proof", evidence: "read scripts/wsl_build.sh",
};
const writer = { taskId: "s", seat: "implementer", workflowId: "w" };
const task = {
  attempts: 2, status: "running", spec: { id: "s", kind: "implementation", acceptanceCriteria: ["First.", "Save logs."] },
  lastQc: { verdict: "fail", runId: "qc-s-1", attempt: 1, headSha: "d".repeat(40), criteriaRevision: 0 },
};
const report = { kind: "qc", runId: "qc-s-1", verdict: "fail", summary: "Not a replacement.", checks: [
  { id: 1, verdict: "fail", evidence: "Other defect." },
  { id: 2, verdict: "fail", evidence: "A check accepted memory-only results." },
] };

test("only an inspected missing fact and the declared trusted pair get CPU routing, once", () => {
  const tools = new Set(["mm_windows_stage_c", "mm_windows_stage_c_evidence"]);
  assert.match(stageCReply(q, true, tools, false), /mm_windows_stage_c_evidence/);
  const original = { ...q, question: "現コミットの実機起動なしの Windows guarded Stage C ビルドと CPU 限定 stage_c_pixel_layout_contract 1/1 の証跡を提供できますか？" };
  assert.match(stageCReply(original, true, tools, false), /commit/);
  const args = { ...q, technical: true };
  assert.throws(() => validatedInput(args, new Set(), 2));
  assert.equal(validatedInput(args, new Set([q.evidence]), 2).technical, undefined);
  for (const patch of [{ category: "access" }, { category: "ambiguous" }, { category: "conflict" },
    { question: "Which deployment?" }, { technical: undefined }])
    assert.equal(stageCReply({ ...q, ...patch }, true, tools, false), undefined);
  assert.equal(stageCReply(q, true, tools, true), undefined);
  assert.equal(stageCReply(q, false, tools, false), undefined);
  for (const pair of [[...tools].slice(1), [...tools].slice(0, 1), ["mm_windows_build", "mm_windows_evidence"]])
    assert.equal(stageCReply(q, true, new Set(pair), false), undefined);
  for (let i = 0; i < 32; i++) assert.equal(mayRelayFact(...Array.from({length:5},(_,j)=>!!(i & (1<<j)))), i === 31);
});

test("an advisor selects a whole public fact, never supplies the reply or a different criterion", () => {
  const facts = technicalBasis(task, writer, q, () => report);
  assert.deepEqual(facts, { criterion: "Save logs.", qc: report.checks[1].evidence });
  const cite = (source, extra = {}) => JSON.stringify({ action: "cite", source, ...extra });
  for (const source of ["qc", "criterion"]) {
    const result = selectTechnicalFact(cite(source), facts);
    assert.equal(result.advice, facts[source]);
    assert.match(result.source, /^Technical proxy:/);
  }
  for (const bad of [cite("owner"), cite("qc", {advice:"approve"}), cite("toString"), cite("__proto__"),
    cite(["qc"]), "-", "a".repeat(8200)]) assert.throws(() => selectTechnicalFact(bad, facts));
  assert.throws(() => selectTechnicalFact(cite("qc"), {criterion:"A"}));
  assert.equal(selectTechnicalFact('{"action":"pause","advice":"Wait."}',facts),undefined);
  for (const text of ["[withheld]", "password: unsafe", "字".repeat(501), ""]) {
    const bad = { ...task, spec: { ...task.spec, acceptanceCriteria: ["Safe",text] } };
    assert.deepEqual(technicalBasis(bad, writer, q, () => ({...report, checks:[{id:2, verdict:"fail", evidence:text}]})), {});
  }
  for (const patch of [{ category: "access" }, { category: "conflict" }, { category: "ambiguous" }, { technical:undefined }])
    assert.deepEqual(technicalBasis(task,writer,{...q,...patch},()=>report),{});
  assert.deepEqual(technicalBasis(task,{...writer,seat:"qc"},q,()=>report),{});
  assert.deepEqual(technicalBasis({...task,status:"held"},writer,q,()=>report),{});
  for (const previous of [undefined,{...report,runId:"other"},{...report,verdict:"pass"},
    {...report,checks:[report.checks[0]]},{...report,checks:[{...report.checks[1],verdict:"pass"}]}])
    assert.deepEqual(technicalBasis(task,writer,q,()=>previous),{criterion:"Save logs."});
  assert.equal(technicalBasis({...task,attempts:3},writer,q,()=>report).qc,undefined);
});

test("QC facts require the sealed and applied matching review, not just a model verdict", () => {
  const binding = { taskId:"s", seat:"qc", phase:"sealed", requestId:"auto:q", sessionId:"session", evidenceRef:"ref" };
  const proof = {kind:"qc",runId:report.runId,sessionId:"session",ref:"ref",text:"receipt"};
  const action = {type:"qc_finalized",taskId:"s",...task.lastQc};
  const read = (change={}, applied=true, actor=binding) => sealedFailure("p","o",writer,task.lastQc,
    {getRun:()=>actor}, {evidence:()=>proof,report:()=>report,preparedTransition:()=>({kind:"qc",details:proof.text,action:{...action,...change}})},
    {wasApplied:()=>applied});
  assert.deepEqual(read(),report);
  for (const bad of [{headSha:"other"},{attempt:2},{taskId:"other"},{criteriaRevision:1},{verdict:"pass"}])
    assert.equal(read(bad),undefined);
  assert.equal(read({},false),undefined);
  for (const patch of [{phase:"running"},{sessionId:"stale"},{evidenceRef:"wrong"},{abortRequested:1}])
    assert.equal(read({},true,{...binding,...patch}),undefined);
});

import {cpuContract, noticeDigest, reviewedNotice} from "../dist/automation/stage-c-notice.js";
import {buildKey,stageCProfile} from "../dist/security/windows-broker.js";
import {pixelTest} from "../dist/security/stage-c.js";

test("a shared preamble is not a new per-task QC requirement",()=>{
  const spec={...task.spec,title:"Next",description:pixelTest};
  assert.equal(cpuContract(spec),"available");
  assert.equal(cpuContract({...spec,description:"no contract"}),undefined);
  assert.equal(cpuContract({...spec,acceptanceCriteria:[pixelTest]}),"required");
  assert.equal(cpuContract({...spec,systemPurpose:"final-integration"}),undefined);
});

test("a reviewed installation notice binds a single already parked access report to a clean CPU key and run",()=>{
  const b={...writer,projectId:"p",orchestraWorkspaceId:"main",sessionId:"durable:1",workspaceId:"one",
    requestId:"auto:writer",runId:"impl-s-2",phase:"running"};
  const question={...q,technical:undefined,category:"access",id:"prior",evidence:"read scripts/wsl_build.sh"};
  const spec={...task.spec,title:"CPU",acceptanceCriteria:["A",pixelTest]};
  const g={definition:{id:"w"},revision:4,tasks:{s:{...task,spec}}};
  const key=buildKey({...b,generation:2},"a".repeat(64),"b".repeat(40),stageCProfile);
  const pin=noticeDigest(key,g.revision,b,question);
  const answer=reviewedNotice(pin,key,g,b,question);
  assert.match(answer.answer,/mm_windows_stage_c_evidence/);
  assert.match(answer.source,/^Technical proxy: reviewed/);
  assert.doesNotMatch(answer.answer,/PASSED|approved by/i);
  const stale=({hash=pin,k=key,graph=g,binding=b,request=question})=>
    assert.equal(reviewedNotice(hash,k,graph,binding,request),undefined);
  stale({hash:""});stale({hash:"anything"});stale({graph:{...g,revision:5}});
  for(const change of [{id:"second"},{impact:"grant access"},{criterion:1},{review:"owner"},{category:"conflict"},
      {alternative:"different"},{evidence:"read another file"},{technical:true},{question:question.question+" Approve this."}])
    stale({request:{...question,...change}});
  for(const change of [{sha:"e".repeat(40)},{generation:1},{profile:"aspirin3d-hyb-scg0-v1"},{repository:"c".repeat(64)},
      {orchestraWorkspaceId:"offline"},{taskId:"other"},{projectId:"other"},{workflowId:"other"}])stale({k:{...key,...change}});
  for(const change of [{seat:"qc"},{abortRequested:1},{phase:"sealed"},{runId:"impl-s-3"},{requestId:"auto:new"},
      {workflowId:"other"},{workspaceId:"two"},{sessionId:"other"}])stale({binding:{...b,...change}});
  stale({graph:{...g,tasks:{s:{...task,spec,status:"held"}}}});
});

test("a pre-launch CPU refusal can explain host eligibility but cannot grant or reroute access",async()=>{
  const {asksHostEligibility,explainCpuRefusal}=await import("../dist/automation/host-eligibility.js");
  const pins=["tests/stage_c_pixel_layout_contract.cpp"];
  const request={...q,category:"access",technical:undefined,
    question:"現HEADのCPU契約を検証できるレビュー済みWindowsホスト環境はありますか？",
    impact:"未レビューのハーネスを検出し起動前に停止しました。",alternative:"予約を保持します。"};
  const english={...request,question:"Is there a reviewed Windows host for Stage C at HEAD?",impact:"Unreviewed harness before launch"};
  for(const inquiry of [request,english]){
    const result=explainCpuRefusal(inquiry,true,true,true,pins);
    assert.match(result.answer,/^No\./);assert.match(result.answer,/do not retry/);
    assert.match(result.answer,/separate regression test/);assert.notEqual(result.source,"owner");
    for(const [a,b,c] of [[false,true,true],[true,false,true],[true,true,false]])assert.equal(explainCpuRefusal(inquiry,a,b,c,pins),undefined);
    for(const proof of [undefined,[],[...pins,"x"],["scripts/wsl_build.sh"]])assert.equal(explainCpuRefusal(inquiry,true,true,true,proof),undefined);
    for(const patch of [{category:"ambiguous"},{category:"conflict"},{question:inquiry.question+" Grant permission"},
      {impact:"No logs"},{alternative:"承認してください"},{alternative:"I need credentials"},{review:"Pending"},{question:"Can you approve Windows execution?"}])
      assert.equal(asksHostEligibility({...inquiry,...patch}),false);
  }
});
