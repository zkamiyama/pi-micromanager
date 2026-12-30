import test from "node:test";
import assert from "node:assert/strict";
import { ROOT_CONVERSATION_ID as conversationId } from "@earendil-works/pi-durable";
import { StaleControlError } from "../dist/automation/ledger.js";
import { projectAdmission, refusedBeforeRequest } from "../dist/runtime/project-admission.js";

function turn() {
  const x = { key:"key", inputs:["mm:key"], tools:1, requests:2, changed:true, siblingPause:100 };
  const call = { type:"toolCall", name:"mm_project_check", id:"c" };
  const diagnostic = { severity:"error", code:"tool_error", message:new StaleControlError().message };
  const tool = { role:"toolResult", toolName:call.name, toolCallId:call.id, isError:true };
  const items = [
    { id:10, kind:"pi.user", model:[{ role:"user" }] },
    { id:12, kind:"pi.assistant", byTaskId:2, model:[{ role:"assistant", stopReason:"toolUse", content:[call] }] },
    { id:14, kind:"pi.tool-result", byTaskId:3, model:[tool], data:{ diagnostics:[diagnostic] } },
    { id:16, kind:"pi.assistant", byTaskId:4, model:[{ role:"assistant", stopReason:"stop", content:[] }] },
  ].map(e => ({ ...e, conversationId }));
  const tasks = new Map([2,3,4].map(id => [id,{
    id, conversationId, kind:id===3?"pi.tool":"pi.generation", background:false, abortRequested:false,
    startedAt:101, endedAt:103, owner:2, input:{ assistant:12, callId:"c" },
    state:{ status:"terminal", outcome:{ status:id===3?"failed":"completed", result:{entryId:14} } },
  }]));
  const s = { type:"input", status:"done", entry:10, answer:16, requestId:"mm:key", conversationId };
  const page = { items }, view={ scheduling:"paused", tasks:[], submissions:[] };
  const tx = { submissionByRequest:()=>s, scanEntries:()=>page, task:id=>tasks.get(id) };
  const h = { inspect:()=>view, commit:fn=>fn(tx) };
  return { run:()=>projectAdmission(h,x), x, items, page, s, view, call, tool, diagnostic, task:tasks.get(3) };
}

test("Interruption review requires one matching failed check, never an unissued call",async()=>{
  const sample=()=>{
    const y=turn();
    y.x.interruptedEntry="run.sh";
    y.call.arguments={entry:"run.sh"};
    y.diagnostic.message="check stopped";
    return y;
  };
  assert.match(await sample().run(),/^[a-f0-9]{64}$/);
  for(const invalidate of [
    y=>y.call.arguments.entry="other.sh",y=>y.call.arguments.extra=1,
    y=>y.task.abortRequested=true,y=>y.diagnostic.message=refusedBeforeRequest,
    y=>y.call.name=y.tool.toolName="read",y=>y.task.state.outcome.status="completed",
    y=>y.view.tasks.push(1),y=>y.x.tools=2,
  ]){
    const y=sample();invalidate(y);await assert.rejects(y.run());
  }
});

test("Legacy generation refusal needs a strictly earlier sibling pause and an intact terminal turn",async()=>{
  const legacy=turn();
  assert.match(await legacy.run(),/^[a-f0-9]{64}$/);
  const current=turn();
  delete current.x.siblingPause;
  await assert.rejects(current.run());
  current.diagnostic.message=refusedBeforeRequest;
  assert.notEqual(await legacy.run(),await current.run());
  current.x.changed=false;
  await assert.rejects(current.run());
});

test("A transcript hint, later failure, missing input, interrupted tool or incomplete accounting cannot prove non-admission",async()=>{
  for(const change of [
    y=>y.x.siblingPause=101, y=>y.x.siblingPause=105, y=>y.x.changed=false, y=>y.x.tools++,
    y=>y.x.requests++, y=>y.x.inputs.push("untracked"), y=>y.s.answer=14, y=>y.s.status="unanswered",
    y=>y.view.submissions.push({}), y=>y.view.tasks.push({}), y=>y.page.next=true,
    y=>y.items.pop(), y=>y.items.splice(2,1), y=>y.items[1].model[0].content.push(y.call),
    y=>y.items[2].conversationId="other", y=>y.task.owner=9, y=>y.task.abortRequested=true,
    y=>y.task.state.outcome.result.entryId=12, y=>y.task.state.outcome.status="orphaned",
    y=>y.task.state.status="pending", y=>y.call.id="other", y=>y.tool.toolName="other",
    y=>y.diagnostic.code="interrupted", y=>y.diagnostic.message+=" extra",
    y=>{y.tool.isError=false;y.task.state.outcome.status="completed";},
    y=>{y.tool.content=[{type:"text",text:refusedBeforeRequest}];delete y.items[2].data;},
  ]){
    const sample=turn();
    change(sample);
    await assert.rejects(sample.run(),String(change));
  }
});
