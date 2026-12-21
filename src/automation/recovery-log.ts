import type { DatabaseSync } from "node:sqlite";
import type { AutopilotRecord } from "./ledger.js";
import type { WorkflowInstance } from "../core/workflow.js";
import type { AgentBinding } from "../runtime/registry.js";
import { digest } from "./quality.js";
import type { Incident, RecoveryPlan } from "./recovery-plan.js";

type Scope=Pick<AutopilotRecord,"projectId"|"orchestraWorkspaceId"|"workflowId">;
interface Entry {
  at:number; role:"host"|Incident["role"]; taskId:string; runId?:string;
  event:"nudge"|"review"|"failed"|"stale"|"progress"|RecoveryPlan["action"];
  summary:string;
}
interface Receipt {
  generation:number; status:RecoveryPlan["action"]|"pending"|"failed"|"stale";
  advice:string;
}
const scope=(r:Scope)=>JSON.stringify([r.projectId,r.orchestraWorkspaceId,r.workflowId]);
export function incidentId(r:AutopilotRecord,i:Incident) {
  // No mutable progress text, tick time, generation, or unrelated DAG revision.
  return digest(JSON.stringify([scope(r),r.config,i]));
}
const run=(i:Incident)=>i.reason==="rework"?i.failures.at(-1)?.runId:i.runId;

/** Claims are separate from display history. No restart or API retry may
 * replay an ambiguous provider call, even if its response was never saved. */
export class RecoveryLog {
  constructor(private readonly db:DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS recovery_calls(
        id TEXT PRIMARY KEY, scope TEXT NOT NULL, fault TEXT NOT NULL, progress TEXT NOT NULL,
        role TEXT NOT NULL, generation INTEGER NOT NULL, status TEXT NOT NULL, advice TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS recovery_by_scope ON recovery_calls(scope);
      CREATE TABLE IF NOT EXISTS recovery_events(
        scope TEXT NOT NULL, token TEXT NOT NULL, entry TEXT NOT NULL, PRIMARY KEY(scope,token));
    `);
  }
  private transaction<T>(fn:()=>T):T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const result=fn(); this.db.exec("COMMIT"); return result; }
    catch(e) { this.db.exec("ROLLBACK"); throw e; }
  }
  private add(r:Scope,token:string,entry:Entry) {
    this.db.prepare("INSERT OR IGNORE INTO recovery_events VALUES (?,?,?)")
      .run(scope(r),token,JSON.stringify(entry));
  }
  history(r:Scope):Entry[] {
    return (this.db.prepare("SELECT entry FROM recovery_events WHERE scope=? ORDER BY rowid DESC")
      .all(scope(r)) as {entry:string}[]).map(x=>JSON.parse(x.entry) as Entry);
  }
  reminder(b:AgentBinding,n:number) {
    if(n!==1&&n!==2)throw Error("Invalid reminder count");
    this.add(b,"nudge:"+b.runId+":"+n,{role:"host",taskId:b.taskId,runId:b.runId,at:Date.now(),
      event:"nudge",summary:"Queued reminder "+n+" of 2. Awaiting evidence of progress."});
  }
  lookup(r:AutopilotRecord,i:Incident):Receipt|undefined {
    return this.db.prepare("SELECT status,advice,generation FROM recovery_calls WHERE scope=? AND id=?")
      .get(scope(r),incidentId(r,i)) as Receipt|undefined;
  }
  claim(r:AutopilotRecord,g:WorkflowInstance,i:Incident):string {
    return this.transaction(()=>{
      const key=scope(r),id=incidentId(r,i),runId=run(i);
      const fault=digest(JSON.stringify([i.reason,i.taskId,i.role,
        ...(i.reason==="rework"&&i.level!==undefined?[i.level]:[])]));
      const progress=digest(JSON.stringify(Object.values(g.tasks)
        .filter(t=>t.lastQc?.verdict==="pass"&&["passed","integrated"].includes(t.status))
        .map(t=>[t.spec.id,t.lastQc?.runId]).sort()));
      if(this.lookup(r,i))throw Error("Recovery consultation already claimed");
      const count=this.db.prepare("SELECT count(*) AS n FROM recovery_calls WHERE scope=? AND fault=?")
        .get(key,fault) as {n:number};
      const recent=this.db.prepare("SELECT role,progress FROM recovery_calls WHERE scope=? ORDER BY rowid DESC LIMIT 3")
        .all(key) as {role:string;progress:string}[];
      if(count.n>=3 || (i.role==="supervisor" && recent.length===3 &&
        recent.every(x=>x.role==="supervisor"&&x.progress===progress)))
        throw Error("Recovery limit reached. Human review required");
      this.db.prepare("INSERT INTO recovery_calls VALUES(?,?,?,?,?,?,'pending','')")
        .run(id,key,fault,progress,i.role,r.generation);
      this.add(r,id,{role:i.role,taskId:i.taskId,...(runId?{runId}:{}),at:Date.now(),event:"review",
        summary:"Read-only review requested for "+i.reason+
          (i.reason==="rework"&&i.level!==undefined?" at tier "+i.level+" ("+(i.phase??"decision")+")":"")+"."});
      return id;
    });
  }
  finish(r:AutopilotRecord,i:Incident,result:RecoveryPlan|"failed"|"stale") {
    this.transaction(()=>{
      const id=incidentId(r,i),runId=run(i);
      const event=typeof result==="string"?result:result.action;
      const summary=result==="failed"?"Review unavailable or invalid. Check configuration and evidence.":
        result==="stale"?"Discarded the review after the observed state changed.":result.advice;
      if(this.db.prepare("UPDATE recovery_calls SET status=?,advice=? WHERE id=? AND scope=? AND generation=? AND status='pending'")
        .run(event,summary,id,scope(r),r.generation).changes!==1)throw Error("Recovery claim changed");
      this.add(r,id+":decision",{taskId:i.taskId,...(runId?{runId}:{}),role:i.role,at:Date.now(),event,summary});
    });
  }
  observation(r:AutopilotRecord,i:Incident,progress:boolean) {
    const runId=run(i);
    this.add(r,incidentId(r,i)+":observation",{role:"host",taskId:i.taskId,...(runId?{runId}:{}),
      event:progress?"progress":"pause",at:Date.now(),summary:progress?
        "Observed activity after review. Completion and QC still require proof.":
        "No progress in the final observation window. Check the live worker."});
  }
  /** Never leave a reviewed live stall silently unattended after a crash. */
  interrupted(r:AutopilotRecord):boolean {
    const rows=this.db.prepare("SELECT id,status FROM recovery_calls WHERE scope=? AND generation=? AND status IN ('pending','wait','failed','pause')")
      .all(scope(r),r.generation) as {id:string;status:string}[];
    return rows.some(row=>row.status!=="wait"||!this.db.prepare("SELECT 1 FROM recovery_events WHERE scope=? AND token=? AND json_extract(entry,'$.event')='progress'")
      .get(scope(r),row.id+":observation"));
  }
}
