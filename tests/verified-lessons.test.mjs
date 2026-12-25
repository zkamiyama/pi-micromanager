import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {homeDesk} from "../application/home.mjs";
import {projectMemory} from "../studio/project-memory.mjs";

const text="送料は3000円以上で無料となり、2999円では500円になる。";
const qc={taskId:"ship",runId:"qc-ship-1",headSha:"a".repeat(40),summary:text};
const wf="wk-cart",project="demo";
function setup(t,choice,{follow=true,stale=false,kind="complete"}={}){
 const state=mkdtempSync(join(tmpdir(),"lessons-"));
 t.after(()=>rmSync(state,{recursive:true,force:true}));
 const roots=new Map([[project,state],["other","elsewhere"]]);
 const status={auto:{generation:1,config:{}},workflow:{definition:{id:wf},revision:1},delivered:1};
 const calls=[];
 const host={request:async op=>op==="auto.permissions"?{errors:[],owner:{rows:Array(10).fill({
  taskId:"ship",kind:"clarification",label:"clarify",answered:42,body:"private"})}}:status};
 const hosts=new Map([[project,host],["other",host]]);
 const memory=projectMemory(state,roots,hosts);
 const open=()=>homeDesk({state,roots,hosts,remember:memory.remember,available:()=>true,notify(){},
  consult:async(payload,tool)=>{
   calls.push({payload,tool});
   if(stale)status.delivered++;
   return {message:"Done",recommend:"none",lesson:choice};
  }});
 const home=open();
 const origin=home.origin("Calculate shipping",{provider:"model",model:"home"});
 home.prepare("batch",[{project,def:{id:wf}}],{origin,follow,tasks:[{goal:"Calculate shipping"}]},()=>state)();
 const receiver=home.receiver(project);
 const packet={...receiver.origin(wf),reportTo:"home",workflowId:wf,history:[],sequence:1,revision:1,generation:1,
  posts:[{id:"done",kind,revision:1,generation:1,options:[],results:[qc]}]};
 receiver.deliver(packet);receiver.deliver(packet);
 return {home,open,memory,calls,packet,status,list:()=>memory.execute("memory.list",{project})};
}

test("one verified automatic Home lesson, retained on restart, scoped, editable and forgettable",async t=>{
 const x=setup(t,{taskId:"ship",text});
 await x.home.drain();
 assert.equal(x.calls.length,1);
 assert.deepEqual(x.calls[0].payload.incidentOutcomes,[{taskId:"ship",retried:false,clarified:true}]);
 assert.doesNotMatch(JSON.stringify(x.calls),/private/);
 assert.deepEqual(x.calls[0].tool.parameters.properties.lesson.properties.taskId.enum,["","ship"]);
 assert.deepEqual(x.home.present(project,x.status).posts[0].brief,{message:"Done",recommend:"none"});
 x.home.close();
 const notes=await x.list();
 assert.equal(notes.items.length,1);
 const note=notes.items[0];
 assert.equal(note.text,text);
 assert.equal(note.pinned,false);
 assert.match(note.source,/Planner.*wk-cart.*qc-ship/);
 assert.equal((await x.memory.recall(project,"送料")).hints[0].text,text);
 assert.equal((await x.memory.recall("other","送料")).hints.length,0);
 const edited=await x.memory.execute("memory.save",{project,revision:notes.revision,id:note.id,pinned:true,text:"訂正された送料"});
 assert.equal(await x.memory.remember(project,note.source,text,()=>true),false);
 await x.memory.execute("memory.forget",{project,revision:edited.revision,id:note.id});
 const next=x.open();
 next.receiver(project).deliver({...x.packet,sequence:++x.status.delivered});
 await next.drain();next.close();
 assert.equal(x.calls.length,1);
 assert.equal((await x.list()).items.length,0);
});
for(const [name,lesson,opts] of [
 ["disabled",{taskId:"ship",text},{follow:false}],
 ["pending",{taskId:"ship",text},{kind:"clarification"}],
 ["stale",{taskId:"ship",text},{stale:true}],
 ["declined",{taskId:"",text:""}],
 ["other task",{taskId:"foreign",text}],
 ["sensitive",{taskId:"ship",text:"Bearer secret"}],
 ["extra field",{taskId:"ship",text,project:"other"}],
 ["too long",{taskId:"ship",text:"a ".repeat(150)}],
])test("skips automatic memory when "+name,async t=>{
 const x=setup(t,lesson,opts);
 await x.home.drain();x.home.close();
 assert.equal((await x.list()).items.length,0);
 if(name==="disabled"||name==="pending")assert.equal(x.calls.length,0);
});
