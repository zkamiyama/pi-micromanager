/** Host-owned run limits and terminal facts. Never a model's own verdict. */
import {Clarifications} from "./clarification.js";
import {installUsage,reserveUsage,type UsageScope,type ObserveUsage} from "./model-usage.js";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {mkdirSync,chmodSync,lstatSync} from "node:fs";
import {dirname} from "node:path";
export interface RunLimits {
  maxModelRequests:number;maxToolCalls:number;maxRunMs:number;maxConcurrentRuns:number;
  maxRepeatedToolErrors?:number;
  idleWarningMs?:number;
  maxWorkflowModelRequests?:number;
}
export const DEFAULT_LIMITS:Readonly<RunLimits>=Object.freeze({
  maxWorkflowModelRequests:0,idleWarningMs:0,
  maxModelRequests:120,maxToolCalls:500,maxRunMs:60*60_000,maxConcurrentRuns:32,maxRepeatedToolErrors:0,
});
export type RunOutcome="completed"|"aborted"|"failed"|"uncertain";
export interface RunSafetyRecord {
  key:string;fingerprint:string;deadline:number;requests:number;tools:number;
  outcome:RunOutcome|null;limits:RunLimits;
}
export type WorkflowBudget={limit:number;members:()=>readonly string[];usage?:UsageScope};
type WorkflowScope=Pick<UsageScope,"projectId"|"orchestraWorkspaceId"|"workflowId">;
const digest=(s:string)=>createHash("sha256").update(s).digest("hex");
// Distinct from the hexadecimal Durable session namespace. The shared prefix
// keeps membership available even when a response (and its usage) was lost.
function advicePrefix(scope:WorkflowScope):string{
  return "advice:"+digest(JSON.stringify([scope.projectId,scope.orchestraWorkspaceId,scope.workflowId]))+":";
}
export function adviceKey(scope:WorkflowScope,incidentId:string):string{
  return advicePrefix(scope)+digest(incidentId);
}
export function validateRunLimits(v:RunLimits):RunLimits{
  for(const [k,min,max] of [["maxModelRequests",1,500],["maxToolCalls",1,2000],
    ["maxRunMs",1000,14_400_000],["maxConcurrentRuns",1,32]] as const){
    if(!Number.isSafeInteger(v[k])||v[k]<min||v[k]>max)throw new Error("Invalid run budget: "+k);
  }
  const idle=v.idleWarningMs;
  if(idle!==undefined&&idle!==0&&(!Number.isSafeInteger(idle)||idle<1000||idle>3_600_000))
    throw new Error("Invalid run budget: idleWarningMs");
  const total=v.maxWorkflowModelRequests;
  if(total!==undefined&&(!Number.isSafeInteger(total)||total<0||total>1_000_000))
    throw new Error("Invalid run budget: maxWorkflowModelRequests");
  const repeat=v.maxRepeatedToolErrors;
  if(repeat!==undefined&&repeat!==0&&(!Number.isSafeInteger(repeat)||repeat<4||repeat>64))
    throw new Error("Invalid run budget: maxRepeatedToolErrors");
  return {...v};
}
export class RunSafetyLedger {
  readonly questions:Clarifications;
  private readonly db:DatabaseSync;
  constructor(path:string){
    mkdirSync(dirname(path),{recursive:true,mode:0o700});
    try{const s=lstatSync(path);if(!s.isFile()||s.nlink!==1)throw new Error("Unsafe run-safety database");}
    catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;}
    this.db=new DatabaseSync(path);chmodSync(path,0o600);
    this.db.exec(`PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS safety_runs(key TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,
        deadline INTEGER NOT NULL,requests INTEGER NOT NULL DEFAULT 0,tools INTEGER NOT NULL DEFAULT 0,
        outcome TEXT,limits_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS generation_segments(
        key TEXT PRIMARY KEY, proof TEXT NOT NULL, stopped INTEGER NOT NULL, admitted INTEGER NOT NULL,
        requests INTEGER NOT NULL, tools INTEGER NOT NULL, deadline INTEGER NOT NULL, outcome TEXT);
      CREATE TEMP VIEW current_runs AS
        SELECT r.key,r.fingerprint,coalesce(g.deadline,r.deadline) deadline,r.requests,r.tools,
          CASE WHEN g.key IS NULL THEN r.outcome ELSE g.outcome END outcome,r.limits_json
          FROM safety_runs r LEFT JOIN generation_segments g ON g.key=r.key;
      CREATE TABLE IF NOT EXISTS retired_runs(key TEXT PRIMARY KEY,evidenceRef TEXT NOT NULL,artifactId TEXT NOT NULL,state TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS safety_inputs(run_key TEXT NOT NULL,request_id TEXT NOT NULL,
        PRIMARY KEY(run_key,request_id));`);
    installUsage(this.db);
    this.questions=new Clarifications(this.db);
  }
  get(key:string):RunSafetyRecord|undefined{
    const row=this.db.prepare("SELECT * FROM current_runs WHERE key=?")
      .get(key) as Omit<RunSafetyRecord,"limits">&{limits_json:string}|undefined;
    if(!row)return;
    const {limits_json,...rest}=row;return {...rest,limits:validateRunLimits(JSON.parse(limits_json))};
  }
  /** A missing Run or price must never turn a partial estimate into a total. */
  usage(keys:readonly string[]){
    const row=this.db.prepare(`WITH chosen AS (SELECT DISTINCT value FROM json_each(?))
      SELECT count(*) AS found, coalesce(sum(requests),0) AS requests,
      (SELECT count(usd) FROM model_usage WHERE run_key IN chosen) AS priced,
      (SELECT sum(usd) FROM model_usage WHERE run_key IN chosen) AS usd
      FROM safety_runs WHERE key IN chosen`).get(JSON.stringify(keys)) as
      {found:number;requests:number;priced:number;usd:number|null};
    if(row.found!==keys.length)return {requests:null,estimatedUsd:null};
    return {requests:row.requests,estimatedUsd:row.priced===row.requests?row.usd:null};
  }
  retirement(key:string):{evidenceRef:string;artifactId:string;state:string}|undefined{
    return this.db.prepare("SELECT evidenceRef,artifactId,state FROM retired_runs WHERE key=?").get(key) as {evidenceRef:string;artifactId:string;state:string}|undefined;
  }
  reserveRetirement(key:string,evidenceRef:string,artifactId:string):void{
    if(this.get(key)?.outcome!=="completed"||!/^sha256:[a-f0-9]{64}$/.test(evidenceRef)||!/^[a-f0-9]{64}$/.test(artifactId))
      throw new Error("Only proved successful owned Run data may retire");
    if(this.retirement(key))throw new Error("Run retirement already reserved; no replay");
    this.db.prepare("INSERT INTO retired_runs VALUES(?,?,?,'reserved')").run(key,evidenceRef,artifactId);
  }
  completeRetirement(key:string):void{
    if(this.db.prepare("UPDATE retired_runs SET state='completed' WHERE key=? AND state='reserved'").run(key).changes!==1)
      throw new Error("Run retirement receipt missing");
  }
  reserve(key:string,fingerprint:string,limits:RunLimits,startedAt:number):RunSafetyRecord{
    if(this.retirement(key))throw new Error("Run has a retirement tombstone; never recreate or replay");
    validateRunLimits(limits);
    if(!/^[a-f0-9]{64}$/.test(key)||!fingerprint||fingerprint.length>128||!Number.isSafeInteger(startedAt)||startedAt<0)
      throw new Error("Invalid run-safety identity");
    return this.reserveSlot(key,fingerprint,limits,startedAt);
  }
  /** One paid, non-replayable consultation. It cannot become a Durable proof. */
  reserveAdvice(scope:WorkflowScope,incidentId:string,limits:RunLimits,native=false):RunSafetyRecord{
    if(!incidentId.trim()||incidentId.length>512)throw Error("Invalid recovery incident");
    const key=adviceKey(scope,incidentId);
    return this.reserveSlot(key,"advice",validateRunLimits({...limits,maxModelRequests:native?Math.min(2,limits.maxModelRequests):1}),Date.now());
  }
  private reserveSlot(key:string,fingerprint:string,limits:RunLimits,startedAt:number):RunSafetyRecord{
    this.db.exec("BEGIN IMMEDIATE");
    try{
      const existing=this.get(key);
      if(existing&&key.startsWith("advice:"))throw Error("Recovery request already reserved");
      if(existing){if(existing.fingerprint!==fingerprint)throw new Error("Frozen runtime contract changed");
        this.db.exec("COMMIT");return existing;}
      if(!this.hasCapacity(limits))throw new Error("Host-wide run admission budget exhausted");
      this.db.prepare("INSERT INTO safety_runs(key,fingerprint,deadline,limits_json) VALUES(?,?,?,?)")
        .run(key,fingerprint,startedAt+limits.maxRunMs,JSON.stringify(limits));
      this.db.exec("COMMIT");return this.get(key)!;
    }catch(error){this.db.exec("ROLLBACK");throw error;}
  }
  hasCapacity(limits:RunLimits):boolean{
    validateRunLimits(limits);
    return this.occupied()<limits.maxConcurrentRuns;
  }
  occupied():number{
    const {running,uncertain}=this.runCounts();
    return running+uncertain;
  }
  runCounts():{running:number;uncertain:number}{
    // A crashed tool-free request cannot mutate a checkout or resume. Only its
    // concurrency lease expires. Its claim and all spent requests stay charged.
    const row=this.db.prepare(`SELECT COUNT(*)-COUNT(outcome) AS running, COUNT(outcome) AS uncertain
      FROM current_runs safety_runs WHERE outcome='uncertain'
      OR (outcome IS NULL AND NOT EXISTS(SELECT 1 FROM owner_questions WHERE run_key=safety_runs.key AND parked IS NOT NULL AND spent=0) AND (key NOT GLOB 'advice:*' OR deadline>?))`).get(Date.now()) as {running:number;uncertain:number};
    return {running:row.running,uncertain:row.uncertain};
  }
  assertActive(key:string,now=Date.now()):RunSafetyRecord{
    const r=this.get(key);if(!r)throw new Error("Missing frozen runtime contract");
    if(r.outcome)throw new Error("Run has a terminal runtime outcome: "+r.outcome);
    if(this.questions.current(key)?.parked)throw Error("Waiting for Home");
    if(now>=r.deadline)throw new Error("Run wall-clock budget exhausted");
    return r;
  }
  private workflowBlock(r:RunSafetyRecord,workflow?:WorkflowBudget,queued=0):"inventory"|"budget"|undefined{
    const frozen=r.limits.maxWorkflowModelRequests??0,live=workflow?.limit??0;
    const limit=frozen&&live?Math.min(frozen,live):frozen||live;
    if(!limit)return;
    const members=new Set(workflow?.members()??[]);
    if(workflow?.usage){
      const advice=this.db.prepare("SELECT key FROM safety_runs WHERE key GLOB ?")
        .all(advicePrefix(workflow.usage)+"*") as {key:string}[];
      for(const item of advice)members.add(item.key);
    }
    const keys=[...members];
    const usage=this.db.prepare(`SELECT count(*) AS runs, coalesce(sum(requests),0) AS used
      FROM safety_runs WHERE key IN (SELECT value FROM json_each(?))`)
      .get(JSON.stringify(keys)) as {runs:number;used:number};
    if(!members.has(r.key)||usage.runs!==keys.length)return "inventory";
    if(usage.used+queued>=limit)return "budget";
    return;
  }
  /** A non-charging preflight. A sibling could still claim capacity before
   * the queued input is processed, so consume() rechecks under a writer lock. */
  reminderBlock(r:RunSafetyRecord,workflow:WorkflowBudget,queued:number):"inventory"|"budget"|undefined{
    if(r.requests+queued>=r.limits.maxModelRequests)return "budget";
    return this.workflowBlock(r,workflow,queued);
  }
  consume(key:string,kind:"model"|"tool",now=Date.now(),workflow?:WorkflowBudget):ObserveUsage|undefined{
    let observe:ObserveUsage|undefined;
    this.db.exec("BEGIN IMMEDIATE");
    let exhausted=false,reason="Run "+kind+" budget exhausted";
    try{
      const r=this.assertActive(key,now),column=kind==="model"?"requests":"tools";
      const max=kind==="model"?r.limits.maxModelRequests:r.limits.maxToolCalls;
      exhausted=r[column]>=max;
      if(kind==="model"&&!exhausted){
        // Count admitted requests, including failed attempts. Read membership
        // under the same writer lock as the increment so siblings cannot both
        // claim the last request. A tighter current host cap also applies on reopen.
        const block=this.workflowBlock(r,workflow);
        if(block){
          exhausted=true;
          reason=block==="inventory"?"Workflow request inventory is incomplete":"Workflow model request budget exhausted";
        }
      }
      if(exhausted){
        // A rejected tool can be followed by a nominally successful model
        // response. Latch failure before returning the error to the SDK so a
        // provisional report cannot become authoritative after exhaustion.
        this.finish(key,"failed");
      }else{
        this.db.prepare("UPDATE safety_runs SET "+column+"="+column+"+1 WHERE key=?").run(key);
        if(kind==="model"&&workflow?.usage)
          observe=reserveUsage(this.db,key,r.requests+1,workflow.usage);
      }
      this.db.exec("COMMIT");
    }catch(error){this.db.exec("ROLLBACK");throw error;}
    if(exhausted)throw new Error(reason);
    return observe;
  }
  trackInput(key:string,requestId:string):void{
    this.assertActive(key);
    if(!requestId.trim()||requestId.length>128||requestId.includes("\0"))throw new Error("Invalid runtime input identity");
    const old=this.inputs(key);if(old.includes(requestId))return;
    if(old.length>=256)throw new Error("Run input budget exhausted");
    this.db.prepare("INSERT INTO safety_inputs(run_key,request_id) VALUES(?,?)").run(key,requestId);
  }
  inputs(key:string):string[]{
    return (this.db.prepare("SELECT request_id FROM safety_inputs WHERE run_key=? ORDER BY request_id")
      .all(key) as {request_id:string}[]).map(x=>x.request_id);
  }
  hasSegment(key:string):boolean{
    return !!this.db.prepare("SELECT 1 FROM generation_segments WHERE key=?").get(key);
  }
  /** Append one model-only segment. The original terminal row remains uncertain.
   * Charge the lost request and every prior tool. Only host downtime is excluded. */
  continueGeneration(key:string,proof:string,stopped:number,now=Date.now()):RunSafetyRecord{
    this.db.exec("BEGIN IMMEDIATE");
    try{
      const old=this.get(key),inputs=this.inputs(key);
      if(!old||old.outcome!=="uncertain"||this.hasSegment(key)||this.retirement(key)||
        !/^[a-f0-9]{64}$/.test(proof)||inputs.length!==1||inputs[0]!=="mm:"+key||this.questions.current(key)||
        !Number.isSafeInteger(stopped)||stopped<old.deadline-old.limits.maxRunMs||stopped>now||
        stopped>=old.deadline||old.requests>=old.limits.maxModelRequests||old.tools>=old.limits.maxToolCalls)
        throw Error("Model continuation not eligible");
      this.db.prepare("INSERT INTO generation_segments VALUES(?,?,?,?,?,?,?,NULL)")
        .run(key,proof,stopped,now,old.requests,old.tools,now+(old.deadline-stopped));
      this.db.exec("COMMIT");
    }catch(e){this.db.exec("ROLLBACK");throw e;}
    return this.assertActive(key,now);
  }
  finish(key:string,outcome:RunOutcome):void{
    if(!["completed","aborted","failed","uncertain"].includes(outcome))throw new Error("Invalid terminal outcome");
    const r=this.get(key);if(!r)throw new Error("Missing run-safety record");
    if(r.outcome&&r.outcome!==outcome)throw new Error("Terminal runtime outcome is immutable");
    if(this.hasSegment(key))this.db.prepare("UPDATE generation_segments SET outcome=? WHERE key=? AND outcome IS NULL").run(outcome,key);
    else this.db.prepare("UPDATE safety_runs SET outcome=? WHERE key=? AND outcome IS NULL").run(outcome,key);
  }
  close():void{this.db.close();}
}
/** Pure classification accepts only explicit success of every tracked input. */
export function classifyInputOutcomes(inputs:readonly unknown[],aborted:boolean):RunOutcome{
  if(aborted)return "aborted";
  if(!inputs.length)return "uncertain";
  const records=inputs.filter((x):x is {type?:unknown;status?:unknown}=>!!x&&typeof x==="object");
  if(records.some(x=>x.type==="input"&&x.status==="unanswered"))return "failed";
  return records.length===inputs.length&&records.every(x=>x.type==="input"&&x.status==="done")?
    "completed":"uncertain";
}
