import type {RebuildPlan} from "../core/workflow.js";
import type {AutopilotConfig} from "./ledger.js";

// The model selects complete host profiles. Never accept arbitrary endpoints,
// effort strings, task IDs, commands, permissions or dependency edits.
export const profiles=(c:AutopilotConfig)=>[c.models.implementer,c.models.architect,c.models.planner,c.models.qc]
  .filter(m=>m.provider!=="agy");
export function parseRebuild(text:string,c:AutopilotConfig):RebuildPlan {
  const x=JSON.parse(text);
  const valid=(s:unknown,n:number):s is string=>typeof s==="string"&&!!s.trim()&&s.length<=n&&!/[\x00-\x1f]/.test(s);
  if(!x||!valid(x.direction,1200)||!Number.isSafeInteger(x.profile)||!profiles(c)[x.profile]||
    !Array.isArray(x.investigations)||x.investigations.length<1||x.investigations.length>2)
    throw Error("Invalid Supervisor proposal");
  const agents=x.investigations.map((title:unknown,i:number)=>{
    if(!valid(title,200))throw Error("Invalid investigation");
    const m=i?c.models.qc:c.models.architect;
    return {id:"review-"+i,title,role:i?"reviewer" as const:"architect" as const,model:m.provider+"/"+m.model};
  });
  return {direction:x.direction,model:profiles(c)[x.profile]!,agents};
}
