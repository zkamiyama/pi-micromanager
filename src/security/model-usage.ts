/** One host-admitted model request per row. Never store provider payloads,
 * credentials, prompts, response IDs, tool outputs or reasoning. */
import type {AssistantMessage} from "@earendil-works/pi-ai";
import type {DatabaseSync} from "node:sqlite";

export interface UsageScope {
  projectId:string; orchestraWorkspaceId:string; workflowId:string;
  seat:string; kind:string; provider:string; model:string;
}
export type ObserveUsage = (reply:AssistantMessage)=>void;

export function installUsage(db:DatabaseSync):void{
  db.exec(`CREATE TABLE IF NOT EXISTS model_usage(
    run_key TEXT NOT NULL, ordinal INTEGER NOT NULL,
    project TEXT NOT NULL, workspace TEXT NOT NULL, workflow TEXT NOT NULL,
    seat TEXT NOT NULL, kind TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
    input INTEGER, output INTEGER, cache_read INTEGER, cache_write INTEGER, usd REAL,
    PRIMARY KEY(run_key,ordinal)) WITHOUT ROWID`);
}

/** Called in the admission transaction. Lost replies and unsupported request
 * kinds leave a visible gap, even after a restart. */
export function reserveUsage(db:DatabaseSync,key:string,ordinal:number,scope:UsageScope):ObserveUsage{
  const {projectId,orchestraWorkspaceId,workflowId,seat,kind,provider,model}=scope;
  db.prepare(`INSERT INTO model_usage
    (run_key,ordinal,project,workspace,workflow,seat,kind,provider,model) VALUES(?,?,?,?,?,?,?,?,?)`)
    .run(key,ordinal,projectId,orchestraWorkspaceId,workflowId,seat,kind,provider,model);
  return reply=>{
    if(reply?.role!=="assistant"||reply.provider!==provider||reply.model!==model||
       reply.stopReason==="deferred"||reply.stopReason==="pending")return;
    const usage=reply.usage;
    if(!usage)return;
    const buckets=["input","output","cacheRead","cacheWrite"] as const;
    // Empty usage is the SDK's placeholder for many interrupted requests.
    if(!buckets.every(k=>Number.isSafeInteger(usage[k])&&usage[k]>=0)||
       !buckets.some(k=>usage[k]>0))return;
    // Use the SDK's request-time estimate. A zero price can be an absent
    // catalog rate. Never turn partial pricing into a complete estimate.
    const cost=usage.cost;
    // Pi can report a fallback or alias while retaining the configured
    // model's rates. Keep the tokens but leave that estimate unknown.
    const sameModel=reply.responseModel===undefined||reply.responseModel===model;
    const priced=sameModel&&cost&&buckets.every(k=>Number.isFinite(cost[k])&&
      (usage[k]>0?cost[k]>0:cost[k]===0));
    const subtotal=priced?buckets.reduce((n,k)=>n+cost[k],0):0;
    const usd=priced&&Number.isFinite(subtotal)&&Number.isFinite(cost.total)&&
      Math.abs(subtotal-cost.total)<=subtotal*1e-9?subtotal:null;
    db.prepare(`UPDATE model_usage SET input=?,output=?,cache_read=?,cache_write=?,usd=?
      WHERE run_key=? AND ordinal=? AND input IS NULL`)
      .run(usage.input,usage.output,usage.cacheRead,usage.cacheWrite,
        usd,key,ordinal);
  };
}

export function usageSummary(db:DatabaseSync,source:"durable"|"studio-routing"="durable"){
  // One snapshot for both the denominator and the per-model breakdown.
  db.exec("BEGIN");
  try{
    const rows=db.prepare(`SELECT project,workspace,workflow,seat,kind,provider,model,
      count(*) AS requests,count(input) AS measured,count(usd) AS priced,
      sum(input) AS knownInput,sum(output) AS knownOutput,
      sum(cache_read) AS knownCacheRead,sum(cache_write) AS knownCacheWrite,
      sum(usd) AS knownEstimatedUsd,
      CASE WHEN count(usd)=count(*) THEN sum(usd) END AS estimatedUsd
      FROM model_usage GROUP BY project,workspace,workflow,seat,kind,provider,model
      ORDER BY project,workspace,workflow,seat,kind,provider,model`).all() as
      {requests:number;measured:number;priced:number;knownEstimatedUsd:number|null}[];
    const tracked=rows.reduce((n,r)=>n+r.requests,0);
    const requests=source==="studio-routing"?tracked:
      (db.prepare("SELECT coalesce(sum(requests),0) AS requests FROM safety_runs")
        .get() as {requests:number}).requests;
    if(tracked>requests)throw Error("Inconsistent model usage inventory");
    const measured=rows.reduce((n,r)=>n+r.measured,0);
    const priced=rows.reduce((n,r)=>n+r.priced,0);
    const estimatedUsd=priced===requests?rows.reduce((n,r)=>n+(r.knownEstimatedUsd??0),0):null;
    return {source,requests,unattributed:requests-tracked,measured,priced,estimatedUsd,rows};
  }finally{db.exec("ROLLBACK");}
}
