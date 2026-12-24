import {test} from "node:test";
import assert from "node:assert/strict";
import {incidentPage} from "../studio/roam-incidents.mjs";

test("one observed stall through review, escalation, receipt and scheduler restart",()=>{
 const run={taskId:"alpha",runId:"r"};
 const data={errors:[{...run,seq:1,at:1,incident:"stall",reviewId:"h"},{...run,seq:2,at:2,incident:"tool",tool:"read",recovered:9}],
  reviews:[{...run,at:2,token:"h",event:"review",reason:"silent"},{...run,at:3,token:"h:decision",event:"pause"}],
  owner:{rows:[{...run,at:4,id:"a",kind:"recovery",reviewId:"h",label:"resume",answered:5}],
    starts:[{at:6,generation:2,reply:"a"}]}};
 const {items}=incidentPage(data);
 assert.equal(items.length,2);
 assert.deepEqual(items[0].steps.map(s=>s.event),["tool","recovered"]);
 assert.deepEqual(items[1].steps.map(s=>s.event),["stall","review","pause","recovery","decision","started"]);
 assert.deepEqual(items[1].steps.map(s=>s.parent),[undefined,1,2,3,4,5]);
 assert.equal(incidentPage(data,"",items[0].ref).items.length,2);
});

test("paged history never exposes private fields or merges adjacent failures",()=>{
 const data={errors:Array.from({length:55},(_,seq)=>({seq,at:1,runId:"one",text:"private",tool:"secret",incident:"tool"})),reviews:[]};
 const ids=[];
 let before="";
 for(;;){
  const {items,more}=incidentPage(data,before);
  assert.doesNotMatch(JSON.stringify(items),/secret|private/);
  ids.push(...items.map(x=>x.id));
  if(!more)break;
  before=items.at(-1).id;
 }
 assert.equal(new Set(ids).size,55);
 assert.equal(ids.length,55);
});
