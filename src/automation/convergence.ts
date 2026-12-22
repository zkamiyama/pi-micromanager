/** QC-evidence-gated propagation of upstream commits into dependent Worktrees.
 * Advance only to a verified source or a clean join of approved inputs.
 * Busy workers, unknown Git outcomes and conflicting approvals fail closed. */
import {mayJoin,priorIntegration} from "../core/parallel.js";
import {createHash,randomUUID} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {mkdirSync} from "node:fs";
import {dirname} from "node:path";
import type {WorkspaceResolver} from "../host/contract.js";
import {canPropagate,contestFor} from "../core/future-plan.js";
import type {WorkflowStore} from "../core/store.js";
import type {WorkflowInstance,TaskState} from "../core/workflow.js";
import type {AgentRegistry,AgentBinding} from "../runtime/registry.js";
import type {AutopilotLedger,AutopilotRecord} from "./ledger.js";
import {automationScope} from "./ledger.js";
import {internalCommandId} from "../core/identifiers.js";
import type {PermissionLedger} from "./permissions.js";
import {git,gitSha,gitValue,requireAncestor,requireCleanGit,type GitHost} from "./git.js";

export interface ConvergenceReceipt {
  id:string;workflowId:string;sourceTaskId:string;targetTaskId:string;
  targetWorkspaceId:string;qcRunId:string;sourceSha:string;baselineSha:string;
  resultSha?:string|null;branch:string;state:"reserved"|"completed";createdAt:string;updatedAt:string;
}
interface ConvergenceRow extends ConvergenceReceipt{scope:string;fingerprint:string}
interface ConvergenceOptions {
  path:string;host:GitHost;workflows:WorkflowStore;
  agents:AgentRegistry;ledger:AutopilotLedger;
  permissions:PermissionLedger;workspaces():WorkspaceResolver|undefined;
}
const COLS="id,scope,workflow_id AS workflowId,source_task_id AS sourceTaskId,"+
  "target_task_id AS targetTaskId,target_workspace_id AS targetWorkspaceId,"+
  "qc_run_id AS qcRunId,source_sha AS sourceSha,baseline_sha AS baselineSha,"+
  "branch,result_sha AS resultSha,fingerprint,state,created_at AS createdAt,updated_at AS updatedAt";
function operationKey(row:Omit<ConvergenceReceipt,"id"|"state"|"createdAt"|"updatedAt">):string{
  return createHash("sha256").update(JSON.stringify([
    row.workflowId,row.sourceTaskId,row.targetTaskId,row.targetWorkspaceId,
    row.qcRunId,row.sourceSha,row.baselineSha,row.branch,...(row.resultSha?[row.resultSha]:[])])).digest("hex");
}
function safeBranch(branch:string):boolean{
  return /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,118}$/.test(branch)&&
    !branch.includes("..")&&!branch.includes("//")&&!branch.includes("@{")&&
    !branch.endsWith("/")&&!branch.endsWith(".")&&!branch.endsWith(".lock")&&
    !/^(main|master|develop|production|stable|release)(\/|$)/i.test(branch);
}
export class AutomaticIntegrator {
  private readonly db:DatabaseSync;
  /** One host-owned Git convergence operation at a time, even when several
   * independently ticked Workflows reference the same linked Worktree. */
  private operationQueue:Promise<void>=Promise.resolve();
  constructor(private readonly opt:ConvergenceOptions){
    mkdirSync(dirname(opt.path),{recursive:true,mode:0o700});
    this.db=new DatabaseSync(opt.path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS auto_git_convergence(
        id TEXT PRIMARY KEY,scope TEXT NOT NULL,workflow_id TEXT NOT NULL,
        source_task_id TEXT NOT NULL,target_task_id TEXT NOT NULL,
        target_workspace_id TEXT NOT NULL,qc_run_id TEXT NOT NULL,
        source_sha TEXT NOT NULL,baseline_sha TEXT NOT NULL,
        branch TEXT NOT NULL,fingerprint TEXT NOT NULL,
        state TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
        UNIQUE(scope,workflow_id,source_task_id,target_task_id,qc_run_id));`);
    const columns=this.db.prepare("PRAGMA table_info(auto_git_convergence)").all();
    if(!columns.some(c=>c.name==="result_sha"))
      this.db.exec("ALTER TABLE auto_git_convergence ADD COLUMN result_sha TEXT");
  }
  close():void{this.db.close();}
  hasTarget(p:string,o:string,w:string,taskId:string):boolean {
    return !!this.db.prepare("SELECT 1 FROM auto_git_convergence WHERE scope=? AND workflow_id=? AND target_task_id=? LIMIT 1")
      .get(automationScope(p,o),w,taskId);
  }
  // A later edit can add consumers of a previously integrated source.
  // Only visit new edges. Never take a lease on an existing active writer.
  private targets(r:AutopilotRecord,g:WorkflowInstance,s:TaskState) {
    if(s.spec.kind!=="implementation"||!["passed","integrated"].includes(s.status)||!canPropagate(g,s.spec.id))return [];
    return Object.values(g.tasks).filter(t=>
      t.spec.kind==="implementation"&&!t.spec.systemPurpose&&t.spec.dependsOn.some(d=>d.taskId===s.spec.id)&&
      !t.spec.dependsOn.some(d=>{const c=contestFor(g,d.taskId);return c&&!c.winner;})&&
      (s.status==="passed"||(g.changes?.length&&t.attempts===0&&s.lastQc&&
        this.get(r.projectId,r.orchestraWorkspaceId,r.workflowId,s.spec.id,t.spec.id,s.lastQc.runId)?.state!=="completed")));
  }
  blockedTargets(r:AutopilotRecord,g:WorkflowInstance):Set<string>{
    const blocked=new Set<string>();
    for(const source of Object.values(g.tasks))
      for(const target of this.targets(r,g,source))blocked.add(target.spec.id);
    return blocked;
  }
  list(p:string,o:string,workflowId:string):ConvergenceReceipt[]{
    this.opt.workflows.get(p,o,workflowId);
    return this.db.prepare("SELECT "+COLS+" FROM auto_git_convergence"+
      " WHERE scope=? AND workflow_id=? ORDER BY created_at DESC LIMIT 100")
      .all(automationScope(p,o),workflowId) as unknown as ConvergenceReceipt[];
  }
  private get(p:string,o:string,w:string,sourceId:string,targetId:string,runId:string):
    ConvergenceRow|undefined {
    return this.db.prepare("SELECT "+COLS+" FROM auto_git_convergence"+
      " WHERE scope=? AND workflow_id=? AND source_task_id=?"+
      " AND target_task_id=? AND qc_run_id=?")
      .get(automationScope(p,o),w,sourceId,targetId,runId) as ConvergenceRow|undefined;
  }
  private reserve(p:string,o:string,w:string,
    record:Omit<ConvergenceReceipt,"id"|"state"|"createdAt"|"updatedAt">):ConvergenceRow{
    const fingerprint=operationKey(record);
    const existing=this.get(p,o,w,record.sourceTaskId,record.targetTaskId,record.qcRunId);
    if(existing){
      if(existing.fingerprint!==fingerprint)
        throw new Error("Git convergence target changed after the first attempt; manual reconciliation required");
      return existing;
    }
    const at=new Date().toISOString(),id=randomUUID();
    this.db.prepare(`INSERT INTO auto_git_convergence(
      id,scope,workflow_id,source_task_id,target_task_id,
      target_workspace_id,qc_run_id,source_sha,baseline_sha,branch,
      result_sha,fingerprint,state,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'reserved',?,?)
      ON CONFLICT(scope,workflow_id,source_task_id,target_task_id,qc_run_id) DO NOTHING`)
      .run(id,automationScope(p,o),w,record.sourceTaskId,record.targetTaskId,
        record.targetWorkspaceId,record.qcRunId,record.sourceSha,record.baselineSha,
        record.branch,record.resultSha??null,fingerprint,at,at);
    const row=this.get(p,o,w,record.sourceTaskId,record.targetTaskId,record.qcRunId);
    if(!row||row.fingerprint!==fingerprint)
      throw new Error("Conflicting Git convergence reservation");
    return row;
  }
  private complete(row:ConvergenceRow):void{
    this.db.prepare("UPDATE auto_git_convergence SET state='completed',updated_at=?"+
      " WHERE id=? AND state='reserved'").run(new Date().toISOString(),row.id);
  }
  private source(record:AutopilotRecord,workflow:WorkflowInstance,task:TaskState):AgentBinding{
    const p=record.projectId,o=record.orchestraWorkspaceId,w=record.workflowId;
    const qc=task.lastQc;
    if(!["passed","integrated"].includes(task.status)||!canPropagate(workflow,task.spec.id)||task.spec.kind!=="implementation"||
      qc?.verdict!=="pass"||!gitSha(qc.headSha))
      throw new Error("Automatic integration requires a current QC PASS");
    const binding=this.opt.agents.getRun(p,o,w,qc.runId);
    if(!binding||binding.taskId!==task.spec.id||binding.seat!=="qc"||
      binding.phase!=="sealed"||!binding.sessionId||!binding.evidenceRef||
      !binding.requestId.startsWith("auto:"))
      throw new Error("Automatic integration QC Run is not sealed");
    const receipt=this.opt.ledger.evidence(binding);
    if(!receipt||receipt.ref!==binding.evidenceRef||
      receipt.sessionId!==binding.sessionId)
      throw new Error("Automatic integration QC evidence mismatch");
    // A QC hold never permits modifying a downstream task. The Workflow
    // state machine returns status 'held', so this source check rejects it.
    return binding;
  }
  // A parent can already be marked integrated when the next one arrives.
  // Check even a clean fast-forward before offering consent or changing Git.
  private async checkPriorInputs(record:AutopilotRecord,workflow:WorkflowInstance,
    target:string,workspace:string,checkout:{path:string;head:string;branch:string}):Promise<boolean>{
    const {projectId:p,orchestraWorkspaceId:o,workflowId:w}=record;
    const rows=this.db.prepare("SELECT "+COLS+" FROM auto_git_convergence"+
      " WHERE scope=? AND workflow_id=? AND target_task_id=? AND state='completed'")
      .all(automationScope(p,o),w,target) as unknown as ConvergenceRow[];
    let tracked=false;
    for(const row of rows){
      const kind=priorIntegration(workflow,target,workspace,checkout.branch,checkout.head,row);
      if(kind==="changed"||row.fingerprint!==operationKey(row))
        throw new Error("Dependent branch or QC evidence changed since a prior integration");
      this.source(record,workflow,workflow.tasks[row.sourceTaskId]!);
      await requireAncestor(this.opt.host,checkout.path,row.sourceSha,checkout.head);
      if(kind==="baseline")tracked=true;
    }
    return tracked;
  }
  private ensureCurrent(record:AutopilotRecord,sourceId:string,runId:string,
    sourceSha:string,targetId:string):void{
    this.opt.host.lifetimeSignal.throwIfAborted();
    const p=record.projectId,o=record.orchestraWorkspaceId,w=record.workflowId;
    const current=this.opt.ledger.get(p,o,w);
    if(!current?.enabled||current.generation!==record.generation||JSON.stringify(current.config.workspaces)!==
      JSON.stringify(record.config.workspaces))
      throw new Error("Autopilot stopped or Task Worktree assignments changed");
    const workflow=this.opt.workflows.get(p,o,w);
    const source=workflow.tasks[sourceId],target=workflow.tasks[targetId];
    if(!source||!["passed","integrated"].includes(source.status)||!canPropagate(workflow,sourceId)||
      source.lastQc?.runId!==runId||source.lastQc.headSha!==sourceSha||
      !target||target.spec.kind!=="implementation"||
      target.attempts!==0||!["ready","blocked"].includes(target.status)||
      !target.spec.dependsOn.some(d=>d.taskId===sourceId))
      throw new Error("Integration source or dependent Task changed during admission");
  }
  private async resolveTarget(projectId:string,workspaceId:string){
    const api=this.opt.workspaces();
    if(!api)throw new Error("Workspace resolver unavailable");
    const authority=await api.resolve({projectId,workspaceId});
    const ws=authority.workspace;
    if(authority.project.id!==projectId||ws.id!==workspaceId||
      ws.projectId!==projectId||ws.isMain||
      ws.provider?.metadata?.isGitWorktree!==true)
      throw new Error("Dependent checkout must be an existing linked non-main Git Worktree");
    if(this.opt.agents.hasUnsealedWorkspace(projectId,workspaceId))
      throw new Error("Dependent Worktree has a pending or active Pi Run");
    const head=await requireCleanGit(this.opt.host,ws.path);
    const branch=await gitValue(this.opt.host,ws.path,
      ["symbolic-ref","--quiet","--short","HEAD"]);
    if(!safeBranch(branch))
      throw new Error("Refusing automatic integration into a protected or detached branch");
    return {path:ws.path,head,branch};
  }
  /** Serialize Git mutations from concurrent Workflow ticks in this process
   * only. Independent daemon roots do not share a lock. */
  async step(record:AutopilotRecord,workflow:WorkflowInstance):
    Promise<"acted"|"waiting"|"denied"|"none">{
    const preceding=this.operationQueue;
    let release:()=>void=()=>{};
    this.operationQueue=new Promise<void>(resolve=>{release=resolve;});
    const p=record.projectId,o=record.orchestraWorkspaceId,w=record.workflowId;
    const owner="git-convergence:"+createHash("sha256").update(automationScope(p,o)+w).digest("hex");
    const acquired:string[]=[];
    const physicalKeys=new Map<string,string>();
    try{
      await preceding;
      const targets=new Set<string>();
      for(const source of Object.values(workflow.tasks)){
        for(const child of this.targets(record,workflow,source)){
          const id=record.config.workspaces[child.spec.id];if(id)targets.add(id);
        }
      }
      for(const id of [...targets].sort()){
        const authority=await this.opt.workspaces()?.resolve({projectId:p,workspaceId:id});
        if(!authority||authority.project.id!==p||authority.workspace.id!==id||authority.workspace.projectId!==p)
          throw new Error("Convergence Workspace authority changed");
        physicalKeys.set(id,this.opt.agents.registerWorkspacePath(p,id,authority.workspace.path));
        this.opt.agents.acquireWorkspaceOperation(p,id,owner);acquired.push(id);
      }
      return await this.stepOne(record,workflow);
    }finally{
      const retained=new Set<string>();
      for(const id of acquired){
        const uncertain=this.db.prepare("SELECT 1 FROM auto_git_convergence WHERE scope=? AND workflow_id=? AND target_workspace_id=? AND state='reserved' LIMIT 1")
          .get(automationScope(p,o),w,id);
        if(uncertain)retained.add(physicalKeys.get(id)!);
      }
      for(const id of acquired)if(!retained.has(physicalKeys.get(id)!))
        this.opt.agents.releaseWorkspaceOperation(p,id,owner);
      release();
    }
  }
  /** One deterministic action per scheduler tick. No Git merge except ff-only. */
  private async stepOne(record:AutopilotRecord,workflow:WorkflowInstance):
    Promise<"acted"|"waiting"|"denied"|"none">{
    const p=record.projectId,o=record.orchestraWorkspaceId,w=record.workflowId;
    // Reconcile a lost acknowledgement before the next edge. A sibling may
    // have passed QC during the interruption and appear first in DAG order.
    const pending=this.db.prepare("SELECT "+COLS+" FROM auto_git_convergence"+
      " WHERE scope=? AND workflow_id=? AND state='reserved' ORDER BY rowid LIMIT 1")
      .get(automationScope(p,o),w) as ConvergenceRow|undefined;
    for(const source of Object.values(workflow.tasks)){
      if(pending&&source.spec.id!==pending.sourceTaskId)continue;
      const targets=this.targets(record,workflow,source)
        .filter(t=>!pending||t.spec.id===pending.targetTaskId);
      if(!targets.length)continue;
      const binding=this.source(record,workflow,source);
      const qc=source.lastQc!;
      for(const target of targets){
        if(target.attempts!==0||!["ready","blocked"].includes(target.status))
          throw new Error("Dependent Task "+target.spec.id+
            " already started; no automatic Git history rewrite is permitted");
        const workspaceId=record.config.workspaces[target.spec.id];
        const sourceWorkspaceId=record.config.workspaces[source.spec.id];
        if(!workspaceId||workspaceId===sourceWorkspaceId||
          workspaceId===binding.workspaceId)
          throw new Error("Dependent Task requires a separate real Git Worktree");
        this.ensureCurrent(record,source.spec.id,qc.runId,qc.headSha,target.spec.id);
        const checkout=await this.resolveTarget(p,workspaceId);
        const head=checkout.head,branch=checkout.branch;
        const old=this.get(p,o,w,source.spec.id,target.spec.id,qc.runId);
        if(pending&&old?.id!==pending.id)
          throw new Error("Uncertain Git fast-forward: reserved QC Run changed");
        if(old&&(old.fingerprint!==operationKey(old)||old.sourceSha!==qc.headSha||
          old.targetWorkspaceId!==workspaceId||old.branch!==branch))
          throw new Error("Dependent Git branch or QC snapshot changed after convergence reservation");
        if(old?.state==="completed"){
          await requireAncestor(this.opt.host,checkout.path,qc.headSha,head);
          continue;
        }
        const tracked=await this.checkPriorInputs(record,workflow,target.spec.id,workspaceId,checkout);
        this.ensureCurrent(record,source.spec.id,qc.runId,qc.headSha,target.spec.id);
        if(old?.state==="reserved"){
          // The original git merge --ff-only may have succeeded before its
          // result was persisted. Only the *exact* source SHA proves success.
          if(head!==(old.resultSha??qc.headSha))
            throw new Error("Uncertain Git fast-forward: target HEAD does not match reserved QC SHA; inspect manually");
          this.complete(old);
          return "acted";
        }
        const approval=this.opt.permissions.ensureIntegration(p,o,w,
          source.spec.id,qc.runId,qc.headSha,target.spec.id,workspaceId,head,branch);
        if(approval.decision==="deny")return "denied";
        if(approval.decision==="ask")return "waiting";
        if(head===qc.headSha){
          const row=this.reserve(p,o,w,{workflowId:w,
            sourceTaskId:source.spec.id,targetTaskId:target.spec.id,
            targetWorkspaceId:workspaceId,qcRunId:qc.runId,
            sourceSha:qc.headSha,baselineSha:head,branch});
          this.complete(row);
          return "acted";
        }
        const already=await git(this.opt.host,checkout.path,
          ["merge-base","--is-ancestor",qc.headSha,head]);
        if(already.exitCode===0){
          const row=this.reserve(p,o,w,{workflowId:w,
            sourceTaskId:source.spec.id,targetTaskId:target.spec.id,
            targetWorkspaceId:workspaceId,qcRunId:qc.runId,
            sourceSha:qc.headSha,baselineSha:head,branch});
          this.complete(row);
          return "acted";
        }
        if(already.exitCode!==1)
          throw new Error("Git ancestry check unavailable; refusing to integrate");
        const canFastForward=await git(this.opt.host,checkout.path,
          ["merge-base","--is-ancestor",head,qc.headSha]);
        let resultSha=qc.headSha;
        if(canFastForward.exitCode!==0){
          // Never absorb arbitrary local commits. The baseline must itself be
          // the recorded output of another, still approved incoming edge.
          if(!mayJoin(record.config.convergenceMode==="parallel",approval.decision==="allow",
              binding.phase==="sealed",canFastForward.exitCode===1,tracked))
            throw new Error("Dependent branch diverged from QC commit; safe fast-forward unavailable. Review Git integration manually");
          resultSha=await cleanJoin(this.opt.host,checkout.path,head,qc.headSha);
        }
        // Revalidate the exact submitted approval and checkout immediately
        // before reserving the non-idempotent Git mutation.
        this.ensureCurrent(record,source.spec.id,qc.runId,qc.headSha,target.spec.id);
        const checked=await this.resolveTarget(p,workspaceId);
        if(checked.head!==head||checked.branch!==branch)
          throw new Error("Dependent Git checkout moved during fast-forward preflight");
        if(this.opt.permissions.ensureIntegration(p,o,w,
          source.spec.id,qc.runId,qc.headSha,target.spec.id,workspaceId,head,branch)
          .decision!=="allow")
          return "waiting";
        const row=this.reserve(p,o,w,{workflowId:w,
          sourceTaskId:source.spec.id,targetTaskId:target.spec.id,
          targetWorkspaceId:workspaceId,qcRunId:qc.runId,
          sourceSha:qc.headSha,baselineSha:head,branch,resultSha});
        this.opt.host.lifetimeSignal.throwIfAborted();
        const result=await git(this.opt.host,checkout.path,
          ["merge","--ff-only",resultSha],60000,()=>{
            this.ensureCurrent(record,source.spec.id,qc.runId,qc.headSha,target.spec.id);
            if(this.opt.permissions.ensureIntegration(p,o,w,source.spec.id,qc.runId,
                qc.headSha,target.spec.id,workspaceId,head,branch).decision!=="allow")
              throw Error("Integration approval changed");
          });
        if(result.exitCode!==0)
          throw new Error("Git fast-forward was not confirmed; reconcile the reserved receipt");
        const after=await requireCleanGit(this.opt.host,checkout.path);
        if(after!==resultSha)
          throw new Error("Git fast-forward did not leave the exact QC commit at HEAD");
        this.complete(row);
        return "acted";
      }
      if(source.status==="integrated")continue;
      // Check every completed input on each freshly resolved checkout. A
      // reset after a join can retain this source but drop a previous parent.
      for(const target of targets){
        const workspaceId=record.config.workspaces[target.spec.id];
        if(!workspaceId)throw new Error("Dependent Worktree configuration disappeared");
        this.ensureCurrent(record,source.spec.id,qc.runId,qc.headSha,target.spec.id);
        const latestCheckout=await this.resolveTarget(p,workspaceId);
        await this.checkPriorInputs(record,this.opt.workflows.get(p,o,w),
          target.spec.id,workspaceId,latestCheckout);
      }
      this.ensureCurrent(record,source.spec.id,qc.runId,qc.headSha,targets[0]!.spec.id);
      const latest=this.opt.workflows.get(p,o,w);
      this.opt.workflows.act(p,o,w,latest.revision,
        internalCommandId("auto:integrate:"+source.spec.id+":"+qc.runId),
        {type:"integrate",taskId:source.spec.id});
      return "acted";
    }
    if(pending)throw new Error("Uncertain Git fast-forward: reserved dependency no longer eligible");
    return "none";
  }
}

// Git computes the merge without touching the target index or worktree.
// Only the final ff-only operation advances the branch, after durable reservation.
export async function cleanJoin(host:GitHost,path:string,head:string,source:string):Promise<string>{
  if(![head,source].every(x=>/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(x)))throw Error("Invalid join input");
  const tree=await git(host,path,["merge-tree","--write-tree",head,source],60000);
  if(tree.exitCode!==0||!gitSha(tree.stdout.trim()))
    throw Error("Cannot join reviewed branches cleanly. Inspect conflicts or Git merge-tree support. The checkout was not changed.");
  const result=await gitValue(host,path,["-c","user.name=Studio integration",
    "-c","user.email=studio@localhost","commit-tree",tree.stdout.trim(),"-p",head,
    "-p",source,"-m","Join reviewed DAG dependencies"]);
  if(!gitSha(result))throw Error("Missing integration commit");
  await requireAncestor(host,path,head,result);
  await requireAncestor(host,path,source,result);
  return result;
}
