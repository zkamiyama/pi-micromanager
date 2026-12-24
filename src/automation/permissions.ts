/** Durable, exact-subject approvals for autonomous publication.
 * These records authorize one QC commit+destination, never arbitrary shell access. */
import {canPropagate,publicationSource} from "../core/future-plan.js";
import {internalRunId} from "../core/identifiers.js";
import {randomUUID,createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {mkdirSync} from "node:fs";
import {dirname} from "node:path";
import type {WorkflowInstance} from "../core/workflow.js";
import type {WorkflowStore} from "../core/store.js";
import {permissionDecision,type PermissionAction} from "../core/permissions.js";
import type {AutopilotLedger,PublicationConfig} from "./ledger.js";
import {automationScope} from "./ledger.js";
import type {AgentRegistry} from "../runtime/registry.js";
import {precedingFailure,failureReason} from "./approval-rework.js";

export type ApprovalState="pending"|"approved"|"rejected"|"stale";
export interface ApprovalRequest {
  id:string;workflowId:string;taskId:string;
  action:PermissionAction;runId:string;headSha:string;
  target:string;state:ApprovalState;createdAt:string;updatedAt:string;
  rejectedAtCurrentRevision?:true;
  rework?: {attempt:number;reason:string};
}
export interface PermissionOutcome {
  decision:"allow"|"ask"|"deny";approval?:ApprovalRequest;
}
interface ApprovalRow extends ApprovalRequest {scope:string;fingerprint:string;declinedPlan?:number|null}
function blocksAttempt(row:ApprovalRow,g:WorkflowInstance):boolean{
  if(row.state!=="rejected"||row.action!=="git.commit")return false;
  // Pre-upgrade decisions only identify their original Workflow revision.
  if(row.declinedPlan==null)return commitSubject(row.taskId,row.runId,g.revision,row.target)===row.fingerprint;
  const task=g.tasks[row.taskId];
  return !!task&&row.runId===internalRunId("impl",row.taskId,task.attempts+1)&&
    row.declinedPlan===(g.changes?.at(-1)?.revision??0);
}
const ROWS="id,scope,workflow_id AS workflowId,task_id AS taskId,"+
  "action,run_id AS runId,head_sha AS headSha,target,state,fingerprint,"+
  "created_at AS createdAt,updated_at AS updatedAt";
const DECISION_ROWS=ROWS+",(SELECT plan_revision FROM declined_attempts WHERE approval_id=id) AS declinedPlan";
const supported=new Set<PermissionAction>(["git.push","github.pr.create","github.pr.merge"]);
/** An exact host-resolved publication destination; never authorize a remote alias alone. */
export interface PublicationTarget {
  repository:string; sourceBranch:string; pushUrl:string;
}
function publicationTarget(raw:unknown):PublicationTarget {
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw new Error("Invalid publication target");
  const p=raw as Record<string,unknown>;
  if(typeof p.repository!=="string"||!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(p.repository)||
     typeof p.sourceBranch!=="string"||!p.sourceBranch||
     typeof p.pushUrl!=="string"||!p.pushUrl)
    throw new Error("Invalid publication target");
  return {repository:p.repository,sourceBranch:p.sourceBranch,pushUrl:p.pushUrl};
}
function commitSubject(taskId:string,runId:string,revision:number,workspaceId:string):string{
  return createHash("sha256").update(JSON.stringify([
    "git.commit",taskId,runId,revision,workspaceId])).digest("hex");
}
/** Leave historical decisions intact. Derive stale requests on read so existing
 * ledgers need no migration and a read never writes a decision for the owner. */
function approvalState(row:ApprovalRow,revision:number):ApprovalState{
  if(row.state==="pending"&&row.action==="git.commit"&&
    commitSubject(row.taskId,row.runId,revision,row.target)!==row.fingerprint)return "stale";
  return row.state;
}
function integrationSubject(sourceId:string,runId:string,sha:string,
  targetTaskId:string,targetWorkspaceId:string,targetHead:string,branch?:string):string{
  return createHash("sha256").update(JSON.stringify([
    "git.integrate",sourceId,runId,sha,targetTaskId,targetWorkspaceId,targetHead,...(branch?[branch]:[])]))
    .digest("hex");
}
function subject(action:PermissionAction,taskId:string,runId:string,
  sha:string,pub:PublicationConfig,target:PublicationTarget):string{
  return createHash("sha256").update(JSON.stringify([
    action,taskId,runId,sha,pub.remote,pub.baseBranch,pub.draft,
    target.repository,target.sourceBranch,target.pushUrl])).digest("hex");
}
export class PermissionLedger {
  private readonly db:DatabaseSync;
  constructor(private readonly path:string,private readonly workflows:WorkflowStore,
    private readonly settings:AutopilotLedger){
    mkdirSync(dirname(path),{recursive:true,mode:0o700});
    this.db=new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS workflow_approvals(
        id TEXT PRIMARY KEY,scope TEXT NOT NULL,workflow_id TEXT NOT NULL,
        task_id TEXT NOT NULL,action TEXT NOT NULL,run_id TEXT NOT NULL,
        head_sha TEXT NOT NULL,target TEXT NOT NULL,fingerprint TEXT NOT NULL,
        state TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
        UNIQUE(scope,workflow_id,task_id,action,fingerprint));
      CREATE TABLE IF NOT EXISTS declined_attempts(
        approval_id TEXT PRIMARY KEY, plan_revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS permission_notices(seq INTEGER PRIMARY KEY AUTOINCREMENT,
        scope TEXT,workflow TEXT,receipt TEXT,state TEXT, UNIQUE(receipt,state));
      CREATE TABLE IF NOT EXISTS spoken_states(scope TEXT,workflow TEXT,notice TEXT,PRIMARY KEY(scope,workflow,notice));
      CREATE TABLE IF NOT EXISTS spoken_approvals(receipt TEXT PRIMARY KEY);
      CREATE INDEX IF NOT EXISTS permission_notice_scope ON permission_notices(scope,workflow,seq);
      CREATE TRIGGER IF NOT EXISTS notice_request AFTER INSERT ON workflow_approvals
      BEGIN INSERT OR IGNORE INTO permission_notices(scope,workflow,receipt,state)
        VALUES(NEW.scope,NEW.workflow_id,NEW.id,NEW.state); END;
      CREATE TRIGGER IF NOT EXISTS notice_resolution AFTER UPDATE OF state ON workflow_approvals
      WHEN OLD.state!=NEW.state BEGIN INSERT OR IGNORE INTO permission_notices(scope,workflow,receipt,state)
        VALUES(NEW.scope,NEW.workflow_id,NEW.id,NEW.state); END;
      INSERT OR IGNORE INTO permission_notices(scope,workflow,receipt,state)
        SELECT scope,workflow_id,id,state FROM workflow_approvals WHERE state='pending'
          AND NOT EXISTS(SELECT 1 FROM permission_notices WHERE receipt=workflow_approvals.id AND state='pending');
      UPDATE workflow_approvals SET state='stale'
        WHERE action='git.integrate' AND state='pending' AND json_array_length(target)=3;`);
  }
  close():void{this.db.close();}
  hasPendingTarget(p:string,o:string,w:string,taskId:string):boolean {
    return !!this.db.prepare("SELECT 1 FROM workflow_approvals WHERE scope=? AND workflow_id=? "+
      "AND action='git.integrate' AND state='pending' AND json_extract(target,'$[0]')=? LIMIT 1")
      .get(automationScope(p,o),w,taskId);
  }
  /** Retention must not miss an older approval outside the public 100-row page. */
  hasPending(p:string,o:string,workflowId:string):boolean{
    const {revision}=this.workflows.get(p,o,workflowId);
    const pending=this.db.prepare("SELECT "+ROWS+" FROM workflow_approvals"+
      " WHERE scope=? AND workflow_id=? AND state='pending'")
      .iterate(automationScope(p,o),workflowId);
    for(const row of pending)
      if(approvalState(row as unknown as ApprovalRow,revision)==="pending")return true;
    return false;
  }
  /** Count every current approval, including those beyond the display page. */
  pendingCounts(p:string,o:string,revisions:Map<string,number>){
    const counts=new Map<string,number>();
    const pending=this.db.prepare("SELECT "+ROWS+" FROM workflow_approvals"+
      " WHERE scope=? AND state='pending' AND workflow_id IN (SELECT value FROM json_each(?))")
      .iterate(automationScope(p,o),JSON.stringify([...revisions.keys()]));
    for(const item of pending){
      const row=item as unknown as ApprovalRow;
      const revision=revisions.get(row.workflowId);
      if(revision!==undefined&&approvalState(row,revision)==="pending")
        counts.set(row.workflowId,(counts.get(row.workflowId)??0)+1);
    }
    return counts;
  }
  claimState(p:string,o:string,w:string,notice:string):boolean {
    return this.db.prepare("INSERT OR IGNORE INTO spoken_states(scope,workflow,notice) VALUES(?,?,?)")
      .run(automationScope(p,o),w,notice).changes===1;
  }
  unspokenApprovals(p:string,o:string,w:string){
    const scope=automationScope(p,o);
    const pending=new Map(this.list(p,o,w,true).filter(a=>a.state==="pending").map(a=>[a.id,a]));
    const graph=this.workflows.get(p,o,w);
    const items=[];
    for(const row of this.db.prepare(`SELECT n.seq,n.receipt FROM permission_notices n
      JOIN workflow_approvals a ON a.id=n.receipt
      WHERE n.scope=? AND n.workflow=? AND n.state='pending' AND a.state='pending'
      AND NOT EXISTS(SELECT 1 FROM spoken_approvals s WHERE s.receipt=n.receipt)
      ORDER BY n.seq`).iterate(scope,w)){
      const a=pending.get(String(row.receipt));
      if(!a||!graph.tasks[a.taskId]||graph.retiredTaskIds?.includes(a.taskId))continue;
      items.push({seq:row.seq,id:a.id,taskId:a.taskId,runId:a.runId,action:a.action,state:a.state,event:"pending"});
      if(items.length===64)break;
    }
    return items;
  }
  claimApproval(p:string,o:string,w:string,receipt:string):boolean {
    if(!this.unspokenApprovals(p,o,w).some(a=>a.id===receipt))return false;
    return this.db.prepare(`INSERT OR IGNORE INTO spoken_approvals(receipt)
      SELECT id FROM workflow_approvals WHERE scope=? AND workflow_id=? AND id=? AND state='pending'`)
      .run(automationScope(p,o),w,receipt).changes===1;
  }
  notices(p:string,o:string,w:string,after:number,check:string){
    const scope=automationScope(p,o),g=this.workflows.get(p,o,w);
    const read=(key:string)=>this.db.prepare("SELECT "+ROWS+" FROM workflow_approvals WHERE scope=? AND workflow_id=? AND id=?").get(scope,w,key) as unknown as ApprovalRow|undefined;
    const status=(row:ApprovalRow)=>g.tasks[row.taskId]&&!g.retiredTaskIds?.includes(row.taskId)?approvalState(row,g.revision):"stale";
    const row=check?read(check):undefined;
    const approvals=this.db.prepare("SELECT seq,receipt,state FROM permission_notices WHERE scope=? AND workflow=? AND seq>? ORDER BY seq LIMIT 64")
      .all(scope,w,after).map(e=>{
        const a=read(String(e.receipt));
        if(!a)throw Error("Missing approval receipt");
        return {seq:e.seq,event:e.state,id:a.id,taskId:a.taskId,runId:a.runId,action:a.action,state:status(a)};
      });
    return {approvals,pending:!!row&&status(row)==="pending"};
  }
  list(p:string,o:string,workflowId:string,includePending=false,reviewAgents?:AgentRegistry):ApprovalRequest[]{
    const workflow=this.workflows.get(p,o,workflowId),{revision}=workflow;
    const rows=this.db.prepare("SELECT "+DECISION_ROWS+" FROM workflow_approvals"+
      " WHERE scope=? AND workflow_id=? ORDER BY created_at DESC,rowid DESC LIMIT 100")
      .all(automationScope(p,o),workflowId) as unknown as ApprovalRow[];
    if(includePending&&rows.length===100){
      const seen=new Set(rows.map(a=>a.id));
      const pending=this.db.prepare("SELECT "+DECISION_ROWS+" FROM workflow_approvals"+
        " WHERE scope=? AND workflow_id=? AND (state='pending' OR (action='git.commit' AND state='rejected'))")
        .iterate(automationScope(p,o),workflowId);
      for(const a of pending){
        const row=a as unknown as ApprovalRow;
        if(!seen.has(row.id)&&(approvalState(row,revision)==="pending"||blocksAttempt(row,workflow)))rows.push(row);
      }
    }
    // Worker progress cannot substitute for an owner-reviewed plan change.
    return rows.map(row=>{
      const {declinedPlan:_,...request}=row;
      const item:ApprovalRequest={...request,state:approvalState(row,revision),
        ...(blocksAttempt(row,workflow)?{rejectedAtCurrentRevision:true as const}:{})};
      const prior=reviewAgents&&precedingFailure(workflow,item);
      if(prior&&reviewAgents)item.rework={attempt:prior.attempt+1,
        reason:failureReason(p,o,item,prior,reviewAgents,this.settings,this.workflows)};
      return item;
    });
  }
  /** The commit permission is admitted before a fresh implementation attempt,
   * not after code has already been changed. A newer Workflow revision
   * invalidates the approval and requires an exact new decision. */
  ensureCommit(p:string,o:string,workflowId:string,taskId:string,
    nextAttempt:number,workspaceId:string):PermissionOutcome{
    const workflow=this.workflows.get(p,o,workflowId),task=workflow.tasks[taskId];
    if(!task||task.spec.kind!=="implementation"||task.status!=="ready"||
      nextAttempt!==task.attempts+1||
      (task.spec.systemPurpose==="final-integration"?
        this.settings.get(p,o,workflowId)?.config.finalization?.workspaceId:
        this.settings.get(p,o,workflowId)?.config.workspaces[taskId])!==workspaceId)
      throw new Error("Git commit approval must reference a ready implementation attempt");
    const decision=permissionDecision(workflow.definition.permissions,"git.commit");
    if(decision!=="ask")return {decision};
    const scope=automationScope(p,o),runId=internalRunId("impl",taskId,nextAttempt);
    const refusal=this.db.prepare("SELECT "+ROWS+" FROM workflow_approvals "+
      "WHERE scope=? AND workflow_id=? AND task_id=? AND run_id=? AND target=? AND state='rejected' "+
      "AND action='git.commit' AND id IN (SELECT approval_id FROM declined_attempts WHERE plan_revision=?) LIMIT 1")
      .get(scope,workflowId,taskId,runId,workspaceId,workflow.changes?.at(-1)?.revision??0) as ApprovalRow|undefined;
    if(refusal)return {decision:"deny",approval:refusal};
    const mark=commitSubject(taskId,runId,workflow.revision,workspaceId);
    const current=this.db.prepare("SELECT "+ROWS+" FROM workflow_approvals"+
      " WHERE scope=? AND workflow_id=? AND task_id=? AND action='git.commit'"+
      " AND fingerprint=?").get(scope,workflowId,taskId,mark) as ApprovalRow|undefined;
    if(current)return {decision:current.state==="approved"?"allow":
      current.state==="rejected"?"deny":"ask",approval:current};
    const id=randomUUID(),at=new Date().toISOString();
    this.db.prepare(`INSERT INTO workflow_approvals(
      id,scope,workflow_id,task_id,action,run_id,head_sha,target,
      fingerprint,state,created_at,updated_at)
      VALUES(?,?,? ,?,'git.commit',?,'pre-commit',?,?,'pending',?,?)
      ON CONFLICT(scope,workflow_id,task_id,action,fingerprint) DO NOTHING`)
      .run(id,scope,workflowId,taskId,runId,workspaceId,mark,at,at);
    const row=this.db.prepare("SELECT "+ROWS+" FROM workflow_approvals"+
      " WHERE scope=? AND workflow_id=? AND task_id=? AND action='git.commit'"+
      " AND fingerprint=?").get(scope,workflowId,taskId,mark) as unknown as ApprovalRow;
    return {decision:row.state==="approved"?"allow":
      row.state==="rejected"?"deny":"ask",approval:row};
  }
  /** Only a QC-passed upstream commit may fast-forward a yet-unstarted
   * dependent worker Worktree. An 'ask' approval binds BOTH exact SHAs and
   * the destination Task, Workspace and branch. */
  ensureIntegration(p:string,o:string,workflowId:string,sourceTaskId:string,
    runId:string,sourceSha:string,targetTaskId:string,
    targetWorkspaceId:string,targetHead:string,branch:string):PermissionOutcome{
    const workflow=this.workflows.get(p,o,workflowId);
    const parent=workflow.tasks[sourceTaskId],child=workflow.tasks[targetTaskId];
    const configured=this.settings.get(p,o,workflowId)?.config.workspaces[targetTaskId];
    if(!canPropagate(workflow,sourceTaskId)||!parent||parent.spec.kind!=="implementation"||
      !["passed","integrated"].includes(parent.status)||
      parent.lastQc?.verdict!=="pass"||
      parent.lastQc.runId!==runId||parent.lastQc.headSha!==sourceSha||
      !child||child.spec.kind!=="implementation"||
      !child.spec.dependsOn.some(d=>d.taskId===sourceTaskId)||
      !["blocked","ready"].includes(child.status)||child.attempts!==0||
      !targetWorkspaceId||configured!==targetWorkspaceId||!branch||
      !/^[0-9a-f]{40,64}$/.test(targetHead))
      throw new Error("Git integration permission requires exact QC and unstarted dependent Workspace");
    const decision=permissionDecision(workflow.definition.permissions,"git.integrate");
    if(decision!=="ask")return {decision};
    const scope=automationScope(p,o);
    const subject=[sourceTaskId,runId,sourceSha,targetTaskId,targetWorkspaceId,targetHead] as const;
    const fingerprint=integrationSubject(...subject,branch);
    // Keep every old question addressable for audit. Retire its unique key so
    // a return to the same baseline requires a new question and confirmation.
    this.db.prepare(`UPDATE workflow_approvals SET state='stale',
        fingerprint='stale:'||id,updated_at=?
      WHERE scope=? AND workflow_id=? AND task_id=? AND action='git.integrate'
        AND state='pending' AND json_extract(target,'$[0]')=? AND fingerprint<>?`)
      .run(new Date().toISOString(),scope,workflowId,sourceTaskId,targetTaskId,fingerprint);
    // A pre-upgrade rejection still blocks this exact workspace and baseline.
    // A historical approval without a branch cannot authorize a new dispatch.
    const lookup=this.db.prepare("SELECT "+ROWS+" FROM workflow_approvals"+
      " WHERE scope=? AND workflow_id=? AND task_id=? AND action='git.integrate'"+
      " AND fingerprint=?");
    const legacy=lookup.get(scope,workflowId,sourceTaskId,integrationSubject(...subject)) as ApprovalRow|undefined;
    if(legacy?.state==="rejected")return {decision:"deny",approval:legacy};
    const existing=lookup.get(scope,workflowId,sourceTaskId,fingerprint) as ApprovalRow|undefined;
    if(existing)return {decision:existing.state==="approved"?"allow":
      existing.state==="rejected"?"deny":"ask",approval:existing};
    const id=randomUUID(),at=new Date().toISOString();
    const target=JSON.stringify([targetTaskId,targetWorkspaceId,targetHead,branch]);
    this.db.prepare(`INSERT INTO workflow_approvals
      (id,scope,workflow_id,task_id,action,run_id,head_sha,target,
      fingerprint,state,created_at,updated_at)
      VALUES(?,?,?,?,'git.integrate',?,?,?,?,'pending',?,?)
      ON CONFLICT(scope,workflow_id,task_id,action,fingerprint) DO NOTHING`)
      .run(id,scope,workflowId,sourceTaskId,runId,sourceSha,target,fingerprint,at,at);
    const row=lookup.get(scope,workflowId,sourceTaskId,fingerprint) as unknown as ApprovalRow;
    return {decision:row.state==="approved"?"allow":
      row.state==="rejected"?"deny":"ask",approval:row};
  }
  ensure(p:string,o:string,workflowId:string,taskId:string,
    action:PermissionAction,runId:string,headSha:string,
    publication:PublicationConfig,target:PublicationTarget):PermissionOutcome{
    if(!supported.has(action))throw new Error("Unsupported autonomously gated operation");
    const workflow=this.workflows.get(p,o,workflowId);
    const task=workflow.tasks[taskId];
    if(!publicationSource(workflow,task)||
      task.lastQc.runId!==runId||
      task.lastQc.headSha!==headSha)
      throw new Error("Approval subject must be the currently QC-passed Task commit");
    const decision=permissionDecision(workflow.definition.permissions,action);
    if(decision!=="ask")return {decision};
    const canonical=publicationTarget(target);
    const scope=automationScope(p,o),fingerprint=subject(action,taskId,runId,headSha,publication,canonical);
    const existing=this.db.prepare("SELECT "+ROWS+" FROM workflow_approvals"+
      " WHERE scope=? AND workflow_id=? AND task_id=? AND action=? AND fingerprint=?")
      .get(scope,workflowId,taskId,action,fingerprint) as ApprovalRow|undefined;
    if(existing)return {decision:existing.state==="approved"?"allow":
      existing.state==="rejected"?"deny":"ask",approval:existing};
    const id=randomUUID(),at=new Date().toISOString();
    const targetText=JSON.stringify(canonical);
    this.db.prepare(`INSERT INTO workflow_approvals(
      id,scope,workflow_id,task_id,action,run_id,head_sha,target,
      fingerprint,state,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,'pending',?,?)
      ON CONFLICT(scope,workflow_id,task_id,action,fingerprint) DO NOTHING`)
      .run(id,scope,workflowId,taskId,action,runId,headSha,targetText,fingerprint,at,at);
    const row=this.db.prepare("SELECT "+ROWS+" FROM workflow_approvals"+
      " WHERE scope=? AND workflow_id=? AND task_id=? AND action=? AND fingerprint=?")
      .get(scope,workflowId,taskId,action,fingerprint) as unknown as ApprovalRow;
    return {decision:row.state==="approved"?"allow":
      row.state==="rejected"?"deny":"ask",approval:row};
  }
  recorded(p:string,o:string,w:string,id:string,decision:string):boolean {
    return !!this.db.prepare("SELECT 1 FROM workflow_approvals WHERE scope=? AND workflow_id=? AND id=? AND state=?")
      .get(automationScope(p,o),w,id,decision);
  }
  decide(p:string,o:string,id:string,decision:"approved"|"rejected",expectedWorkflowId?:string):ApprovalRequest{
    if(!/^[0-9a-f-]{36}$/.test(id))throw new Error("Invalid approval identifier");
    if(decision!=="approved"&&decision!=="rejected")throw new Error("Invalid approval decision");
    const row=this.db.prepare("SELECT "+ROWS+" FROM workflow_approvals"+
      " WHERE id=? AND scope=?").get(id,automationScope(p,o)) as ApprovalRow|undefined;
    if(!row)throw new Error("Approval does not belong to this Orchestra");
    if(expectedWorkflowId!==undefined&&row.workflowId!==expectedWorkflowId)
      throw new Error("Approval does not belong to the selected Workflow");
    if(row.state==="stale")throw new Error("This approval is stale. Review the latest request.");
    const config=this.settings.get(p,o,row.workflowId)?.config;
    if(!config)throw new Error("Workflow is no longer configured");
    const workflow=this.workflows.get(p,o,row.workflowId),task=workflow.tasks[row.taskId];
    if(row.action==="git.commit"){
      if(!task||task.spec.kind!=="implementation"||task.status!=="ready"||
        row.runId!==internalRunId("impl",row.taskId,task.attempts+1)||
        (task.spec.systemPurpose==="final-integration"?
          config.finalization?.workspaceId:
          config.workspaces[row.taskId])!==row.target||row.headSha!=="pre-commit"||
        commitSubject(row.taskId,row.runId,workflow.revision,row.target)!==row.fingerprint)
        throw new Error("Commit approval no longer matches the ready Task/revision/workspace");
    }else if(row.action==="git.integrate"){
      let target:unknown;
      try{target=JSON.parse(row.target);}catch{
        throw new Error("Invalid stored integration approval target");
      }
      if(!Array.isArray(target)||target.length!==4||
        target.some(v=>typeof v!=="string"))
        throw new Error("Invalid stored integration target");
      const [targetTaskId,targetWorkspaceId,targetHead,branch]=target as string[];
      const child=workflow.tasks[targetTaskId!];
      if(!canPropagate(workflow,row.taskId)||!task||task.spec.kind!=="implementation"||
        !["passed","integrated"].includes(task.status)||
        task.lastQc?.verdict!=="pass"||
        task.lastQc.runId!==row.runId||task.lastQc.headSha!==row.headSha||
        !child||child.spec.kind!=="implementation"||
        !child.spec.dependsOn.some(d=>d.taskId===row.taskId)||
        child.attempts!==0||!["blocked","ready"].includes(child.status)||
        config.workspaces[targetTaskId!]!==targetWorkspaceId||!branch||
        integrationSubject(row.taskId,row.runId,row.headSha,targetTaskId!,
          targetWorkspaceId!,targetHead!,branch)!==row.fingerprint)
        throw new Error("Integration approval no longer matches QC and dependent Task/Workspace");
    }else {
      const pub=config.publication;
      if(!pub||!publicationSource(workflow,task)||
        task.lastQc.runId!==row.runId||task.lastQc.headSha!==row.headSha||
        subject(row.action,row.taskId,row.runId,row.headSha,pub,
          publicationTarget(JSON.parse(row.target)))!==row.fingerprint)
        throw new Error("Approval no longer matches the exact Workflow QC commit and publication target");
    }
    if(permissionDecision(workflow.definition.permissions,row.action)!=="ask")
      throw new Error("Workflow no longer requires this authorization");
    if(row.state!=="pending"){
      if(row.state!==decision)throw new Error("An approval decision cannot be changed");
      return row;
    }
    const declineCommit=decision==="rejected"&&row.action==="git.commit";
    // Separate SQLite files: close the admission gate FIRST. Even a crash
    // between these writes leaves the workflow paused and the question open.
    if(declineCommit)this.settings.setStatus(p,o,row.workflowId,false,
      "Implementation permission denied for "+row.taskId,true);
    if(decision==="rejected"&&row.action==="git.integrate")
      this.settings.setStatus(p,o,row.workflowId,false,
        "Automatic dependent Git integration denied by owner; manual reconciliation required",true);
    const updatedAt=new Date().toISOString();
    this.db.exec("BEGIN IMMEDIATE");
    try{
      const updated=this.db.prepare("UPDATE workflow_approvals SET state=?,updated_at=?"+
        " WHERE id=? AND scope=? AND state='pending'")
        .run(decision,updatedAt,id,automationScope(p,o));
      if(updated.changes!==1)throw new Error("Approval changed concurrently");
      if(declineCommit)this.db.prepare("INSERT INTO declined_attempts VALUES (?,?)")
        .run(id,workflow.changes?.at(-1)?.revision??0);
      this.db.exec("COMMIT");
    }catch(error){this.db.exec("ROLLBACK");throw error;}
    return {...row,state:decision,updatedAt};
  }
}
