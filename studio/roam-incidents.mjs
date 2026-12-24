import { publicText } from "../dist/automation/public-evidence.js";
import { digest } from "../dist/automation/quality.js";

// A run is a search key, never proof of causation. Only attach a child
// to its immutable receipt, review token or exact failed operation.
export function incidentPage({errors,reviews,owner,approvals=[]}, before="", run=""){
  const groups=new Map(),parents=new Map(),answers=new Map();
  const key=id=>digest(id).slice(0,20);
  function group(id,row){
    const item={id:key(id),task:publicText(row.taskId??"",64),run:publicText(row.runId??"",128),
      ref:row.runId?key(JSON.stringify([row.taskId,row.runId])):"",steps:[],at:0};
    groups.set(id,item);
    return item;
  }
  function add(item,at,event,detail="",parent){
    item.at=Math.max(item.at,at);
    return item.steps.push({at,event,detail:publicText(detail,120),...(parent?{parent}:{})});
  }
  for(const e of errors){
    const cause=e.incident==="stall"&&e.reviewId&&!groups.has(e.reviewId)?e.reviewId:undefined;
    const item=group(cause??"error:"+e.seq,e);
    const root=add(item,e.at,e.incident||"error",[e.seat,e.tool].filter(Boolean).join(" · "));
    if(cause)parents.set(cause,root);
    if(e.incident==="tool"&&e.recovered!=null)add(item,e.recovered,"recovered",e.tool,root);
  }
  for(const r of reviews){
    const id=r.token.split(":")[0];
    const item=r.event==="nudge"?group(r.token,r):groups.get(id)??group(id,r);
    const parent=r.event==="nudge"?undefined:parents.get(id);
    const n=add(item,r.at,r.event,[r.role,r.reason].filter(Boolean).join(" · "),parent);
    if(r.event!=="nudge")parents.set(id,n);
  }
  for(const a of approvals){
    const item=group("approval:"+a.id,a);
    const root=add(item,a.at,"permission",a.action);
    if(a.answered!=null)add(item,a.answered,"decision",a.label,root);
  }
  for(const p of owner?.rows??[]){
    if(p.kind==="permission"&&groups.has("approval:"+p.approvalId))continue;
    const review=groups.get(p.reviewId);
    const linked=review&&review.task===p.taskId&&review.ref===(p.runId?key(JSON.stringify([p.taskId,p.runId])):"");
    const item=linked?review:group("post:"+p.id,p);
    const n=p.kind==="legacy"?undefined:add(item,p.at,p.kind,p.current&&!p.answered?"current":"",linked?parents.get(p.reviewId):undefined);
    if(p.answered!=null){
      const decision=add(item,p.answered,"decision",p.label,n);
      if(p.label==="resume")answers.set(p.id,{item,decision});
    }
  }
  for(const s of owner?.starts??[]){
    const link=answers.get(s.reply);
    add(link?.item??group("start:"+s.generation,{}),s.at,link?"started":"enabled","g"+s.generation,link?.decision);
  }
  const sorted=[...groups.values()].filter(x=>!run||x.ref===run)
    .sort((a,b)=>b.at-a.at||a.id.localeCompare(b.id));
  const offset=before?sorted.findIndex(x=>x.id===before)+1:0;
  if(before&&!offset)throw Error("Refresh incident history");
  const items=sorted.slice(offset,offset+24);
  return {items,more:offset+items.length<sorted.length};
}
