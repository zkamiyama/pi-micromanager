import {externalAccess,isExternalLane,isProjectLane,selectedLane,validVerification,type ExternalLane} from "../core/verification-lane.js";
import {assertCurrentRequest,windowsSnapshot,windowsEvidence,verifyLocal,ticketFor} from "../security/windows-broker.js";
import {mayRelayFact,maySuggestSearch} from "../core/clarification.js";
import {spentRebuild} from "../automation/exhaustion.js";
import {failureHistory,failureProof} from "../automation/counsel.js";
import {stopRecord} from "../automation/stop-record.js";
import {declinedStep} from "../automation/report-projection.js";
import {automaticInspection,inspectInterruption} from "./project-interruption.js";
import {isDeepStrictEqual} from "node:util";
import {WorkflowReports,type ReportPort,reportCommand} from "../automation/workflow-reports.js";
import {productionPolicy} from "../security/policy.js";
import {requireCleanGit} from "../automation/git.js";
import {Supervision} from "../automation/supervision.js";
import {RecoverySupervisor} from "../automation/recovery-supervisor.js";
import {LocalMaintenance} from "../automation/local-maintenance.js";
import {LOCAL_IMAGE_MAX_BASE64} from "../automation/local-image.js";
import {LocalJournal} from "../automation/local-journal.js";
import {OwnedWorktreeRetention} from "../automation/owned-worktree-retention.js";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import type {
  HostSessions, HostSessionEvents, WorkspaceResolver,
  HostContext, ControlPlane, JsonValue, ControlRequest,
} from "./contract.js";
import { WorkflowStore } from "../core/store.js";
import {internalRunId,sessionDisplayName} from "../core/identifiers.js";
import { WorkflowError, type WorkflowAction, type TaskState } from "../core/workflow.js";
import { AgentRegistry, type AgentBinding, type Reservation, type Seat } from "../runtime/registry.js";
import { PiSessionBridge } from "../runtime/session-bridge.js";
import { type RuntimeActivity, type RuntimeControl } from "../runtime/protocol.js";
import { AutopilotLedger, parseAutopilotConfig } from "../automation/ledger.js";
import { QuickLaunchLedger, quickProfileVersion, type QuickGoal } from "../automation/quick-launch.js";
import {linearizeImplementationDag} from "../automation/dag-linearization.js";
import {assertFinalizationCapacity,validateExecutionPlan} from "../automation/admission.js";
import {newWorkflow,parseDefinition} from "../core/workflow.js";
import {stopReceipt,treeSeal,type ReviewedStop} from "../runtime/generation-checkpoint.js";
import {managedYolo,siblingStart} from "../automation/local-yolo.js";
import { AutopilotEngine,currentInputRun,workerAttempt } from "../automation/engine.js";
import { createHostExecutor } from "../automation/host-port.js";
import { DurableRunHost,isDurableSession,type DurableKind } from "../runtime/durable-runner.js";
import type { AgentRuntime } from "../automation/ledger.js";
import { IntegrationVerifier } from "../automation/integration.js";
import { ManagedWorktreeProvisioner } from "../automation/worktree-provisioner.js";
import { resolveManagedGitWorkspace } from "../automation/workspace-discovery.js";
import { ActivityRetention } from "../automation/retention.js";
import { buildJournal } from "../automation/journal.js";
import { ScreenshotEvidence } from "../automation/screenshots.js";
import { AdrPromotion } from "../automation/adr-promotion.js";
import { PermissionLedger } from "../automation/permissions.js";
import { PublicationManager } from "../automation/publication.js";
import { AutomaticIntegrator } from "../automation/convergence.js";
import { classifyRecoveredRun } from "../automation/recovery.js";
import type { AutopilotRecord } from "../automation/ledger.js";

function object(value:unknown):Record<string,unknown> {
  if(value===null||typeof value!=="object"||Array.isArray(value))
    throw new WorkflowError("invalid_input","Object required");
  return value as Record<string,unknown>;
}
// The version belongs to the save command, never to the persisted profile.
export function quickSettingsEdit(input:unknown) {
  const {expectedProfileVersion,...profile}=object(input);
  return {expectedProfileVersion,profile};
}
function nonempty(value:unknown,max=160):string {
  if(typeof value!=="string"||!value.trim()||value.length>max)
    throw new WorkflowError("invalid_input","Nonempty bounded text required");
  return value;
}
function id(value:unknown):string {return nonempty(value,128);}
function proposalRequestId(input:Record<string,unknown>):string|undefined {
  const value=input.requestId;
  if(value===undefined)return;
  if(typeof value!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value))
    throw Error("A unique proposal requestId is required");
  return value;
}
function proposalTarget(value:unknown,forAcceptance=false) {
  const input=object(value),requestId=proposalRequestId(input);
  // Resolving a lost receipt may use just the UUID. Approving a proposal
  // still needs the explicit workflow and run the owner inspected.
  const inferred=requestId&&!forAcceptance;
  const draftWorkflowId=inferred&&input.draftWorkflowId===undefined?
    "draft-manual-"+requestId:id(input.draftWorkflowId);
  const runId=inferred&&input.runId===undefined?"goal-manual-"+requestId:id(input.runId);
  if(requestId&&(draftWorkflowId!=="draft-manual-"+requestId||runId!=="goal-manual-"+requestId))
    throw Error("Proposal identity mismatch");
  return {draftWorkflowId,runId,requestId};
}
function role(value:unknown):Seat {
  if(value!=="planner"&&value!=="implementer"&&value!=="qc"&&value!=="architect")
    throw new WorkflowError("invalid_seat","Unknown run role");
  return value;
}
function j(value:unknown):JsonValue {return value as JsonValue;}
function plannedRunId(task:TaskState,seat:Seat):string {
  if(seat==="implementer"&&task.spec.kind==="implementation"&&task.status==="running"&&task.attempts>0)
    return internalRunId("impl",task.spec.id,task.attempts);
  if(seat==="qc"&&task.spec.kind==="implementation"&&task.status==="awaiting_qc"&&task.pendingWork)
    return internalRunId("qc",task.spec.id,task.pendingWork.attempt);
  if((seat==="architect"||seat==="planner"||seat==="qc")&&
    (task.spec.kind==="diagnosis"||task.spec.kind==="synthesis")&&task.status==="running"&&task.attempts>0)
    return internalRunId("task",task.spec.id,task.attempts);
  throw new WorkflowError("task_not_dispatchable","The task has no admitted run for this role");
}
type Fanout={scope:string;send:(payload:JsonValue)=>void;close:()=>void};
export interface ControlOptions {
  modelRecovery?:{projectId:string;reviewed?:ReviewedStop&{proof:string}};
  requireVerificationLanes?:boolean;
  localWindowsBuild?:import("../runtime/windows-tools.js").LocalWindowsBuild;
  repositoryFor?:(workflowId:string)=>string;
  workspaces:WorkspaceResolver;
  studioPlans?:boolean;
  pool?:import("../automation/parallel-capacity.js").ParallelCapacity;
  reporting?:ReportPort;
  /** Optional native Pi transport for isolated engine tests. */
  sessions?:HostSessions;
  events?:HostSessionEvents;
}

/** Internal engine. Only secure-control may start it, after validating saved state. */
export function createControlPlane(host:HostContext,options:ControlOptions):ControlPlane & {start():void} {
  const {sessions, events:sessionEvents, workspaces}=options;
  const store=new WorkflowStore(join(host.dataDirectory,"workflows.sqlite"));
  const broker=options.localWindowsBuild;
  const enrolled=options.requireVerificationLanes===true || (!!broker && broker.kind!=="project");
  function requireExternal(workflowId:string,lanes:readonly ExternalLane[]) {
    const policy=productionPolicy(host.dataDirectory);
    // Only the private Roam host supplies project execution. A mode switch,
    // project name or saved Windows policy cannot change the host's tools.
    const owner=broker?.kind==="project";
    if(policy?.mode==="local-owner" && (owner || policy.windowsBuild===true) && options.studioPlans && options.reporting &&
      broker && typeof broker==="object" && typeof broker.execute==="function" && typeof broker.verify==="function" &&
      typeof broker.verificationTrust==="function" && lanes.every(lane=>isProjectLane(lane)===owner && externalAccess(true,lane,broker.profiles))){
      try{
        const source=options.repositoryFor?.(workflowId);
        if(source && broker.verificationReady(source)===true &&
          (!owner || options.reporting.ownerScope?.(workflowId)))return;
      }catch{ /* Never surface a private adapter path in public status. */ }
    }
    throw Error("Trusted local verification unavailable for the selected repository or profile");
  }
  function requireLanes(def:ReturnType<typeof parseDefinition>) {
    const tagged=def.tasks.some(t=>t.verification!==undefined);
    if(def.tasks.some(t=>!validVerification(t,enrolled||tagged)))
      throw Error("Legacy workflow: review a new verification plan before starting");
    const external=def.tasks.map(selectedLane).filter(isExternalLane);
    if(external.length)requireExternal(def.id,external);
  }
  function createWorkflow(p:string,o:string,input:unknown) {
    const def=parseDefinition(input);
    requireLanes(def);
    return store.create(p,o,def);
  }
  const agents=new AgentRegistry(join(host.dataDirectory,"agents.sqlite"));
  const ledger=new AutopilotLedger(join(host.dataDirectory,"autopilot.sqlite"));
  function verificationLane(b:AgentBinding){
    const graph=store.get(b.projectId,b.orchestraWorkspaceId,b.workflowId);
    const task=graph.tasks[b.taskId],frozen=graph.definition.tasks.find(t=>t.id===b.taskId);
    if(!task || !frozen || !validVerification(frozen,enrolled) || !validVerification(task.spec,enrolled) ||
      frozen.verification!==task.spec.verification)throw Error("Verification contract changed");
    const lane=selectedLane(task.spec);
    if(isExternalLane(lane)){
      const job=ledger.launchFor(b);
      if(!workerAttempt(graph,b) || job.verification!==lane || job.contract?.attempt!==task.attempts ||
        (b.seat==="qc" && task.pendingWork?.headSha!==job.headSha))throw Error("Inactive verification attempt");
      requireExternal(b.workflowId,[lane]);
    }
    return lane;
  }
  const quick=new QuickLaunchLedger(join(host.dataDirectory,"quick-launch.sqlite"));
  const permissions=new PermissionLedger(
    join(host.dataDirectory,"workflow-permissions.sqlite"),store,ledger);
  const publisher=new PublicationManager({
    path:join(host.dataDirectory,"publication.sqlite"),host,
    workflows:store,agents,ledger,permissions,
    workspaces:()=>workspaces,
  });
  const convergence=new AutomaticIntegrator({
    path:join(host.dataDirectory,"git-convergence.sqlite"),
    host,workflows:store,agents,ledger,permissions,
    workspaces:()=>workspaces,
  });
  const screenshots=new ScreenshotEvidence({
    path:join(host.dataDirectory,"screenshot-evidence.sqlite"),
    dataDirectory:host.dataDirectory,workflows:store,agents,ledger,host,
    workspaces:()=>workspaces,
  });
  const adr=new AdrPromotion({
    path:join(host.dataDirectory,"adr-drafts.sqlite"),
    workflows:store,agents,ledger,screenshots,host,
    workspaces:()=>workspaces,
  });
  const retention=new ActivityRetention({
    path:join(host.dataDirectory,"activity-retention.sqlite"),
    workflows:store,agents,ledger,
    externallyPinned:(p,o,w)=>ledger.archived(p,o,w)||permissions.hasPending(p,o,w)||publisher.hasIncomplete(p,o,w),
  });
  const provisioner=new ManagedWorktreeProvisioner({
    path:join(host.dataDirectory,"worktree-provisions.sqlite"),
    dataDirectory:host.dataDirectory,host,workflows:store,ledger,
    ...(options.repositoryFor?{repositoryFor:options.repositoryFor}:{}),
  });
  const integration=new IntegrationVerifier({
    path:join(host.dataDirectory,"integration.sqlite"),
    host,workflows:store,agents,ledger,workspaces:()=>workspaces,
  });
  const live=new Map<string,PiSessionBridge>();
  const viewers=new Set<Fanout>();
  let autopilot:AutopilotEngine|undefined;
  let automationTimer:ReturnType<typeof setInterval>|undefined;
  let bootstrap:Promise<void>|undefined;
  let automationReady=false;
  const recoveryFlights=new Map<string,Promise<void>>();
  const quickFlights=new Map<string,Promise<void>>();
  const proposalFlights=new Map<string,{identity:string;result:ReturnType<typeof launchGoalProposal>}>();
  const startFlights=new Map<string,Promise<AutopilotRecord>>();
  const durable=new DurableRunHost({
    ownerInput:!!(options.reporting&&options.studioPlans),
    localInputScope(b){
      const {projectId:p,orchestraWorkspaceId:o,workflowId:w}=b;
      const r=ledger.get(p,o,w);
      if(!r?.enabled||(b.seat!=="implementer"&&b.seat!=="qc")||r.config.workspaces[b.taskId]!==b.workspaceId)return;
      const g=store.get(p,o,w), current=agents.getRun(p,o,w,b.runId);
      if(!current||current.sessionId!==b.sessionId||current.workspaceId!==b.workspaceId||
        current.seat!==b.seat||current.taskId!==b.taskId||
        g.tasks[b.taskId]?.spec.systemPurpose||!localControl(r,g)||!supervisor.canNudge(current))return;
      return {generation:r.generation,revision:g.revision};
    },
    verificationLane,
    ...(options.modelRecovery?{modelStop:(b:AgentBinding,cwd:string)=>{
      try{
        const policy=productionPolicy(host.dataDirectory),r=ledger.get(b.projectId,b.orchestraWorkspaceId,b.workflowId);
        if(policy?.mode!=="local-owner"||!r?.enabled||!r.config.recovery||b.projectId!==options.modelRecovery?.projectId||
          !b.requestId.startsWith("auto:")||b.seat!=="implementer"||ledger.report(b))return;
        const g=store.get(b.projectId,b.orchestraWorkspaceId,b.workflowId);
        const receipt=stopReceipt(b,r.generation,g.revision,treeSeal(cwd,b,policy.maxWorkspaceBytes));
        ledger.recordQuality(b,"host-stop",JSON.stringify(receipt));
      }catch{host.logger.warn("No shutdown proof. Automatic model recovery withheld.");}
    }}:{}),
    ...(broker?{localWindowsBuild:broker}:{}),
    dataDirectory:host.dataDirectory,lifetimeSignal:host.lifetimeSignal,agents,ledger,
    canNudge:binding=>automationReady&&supervisor.canNudge(binding),
    onNudge:(binding,n)=>ledger.recovery.reminder(binding,n),
    onStall:(binding,detail)=>supervisor.stall(binding,detail),
    finalContracts:binding=>{
      const workflow=store.get(binding.projectId,binding.orchestraWorkspaceId,binding.workflowId);
      const final=workflow.tasks[binding.taskId];
      if(final?.spec.systemPurpose!=="final-integration"||
        final.status!=="awaiting_qc")
        throw new Error("Final QC contract request is not bound to an awaiting final Task");
      return Object.values(workflow.tasks).filter(t=>t.spec.kind==="implementation"&&
        t.spec.systemPurpose!=="final-integration").map(t=>{
          if(!t.lastQc||t.lastQc.verdict!=="pass"||
            !["passed","integrated"].includes(t.status))
            throw new Error("Unverified source in final QC contract set");
          return {taskId:t.spec.id,title:t.spec.title,qcSha:t.lastQc.headSha,
            ...(t.spec.description?{description:t.spec.description}:{}),
            ...(t.spec.acceptanceCriteria?{acceptanceCriteria:t.spec.acceptanceCriteria}:{})};
        });
    },
    activity:emit,changed:notifyRun,
    report:(binding,report)=>{
      ledger.recordReport(binding,report);
      scheduleAutopilot(binding.projectId,binding.orchestraWorkspaceId,binding.workflowId);
    },
    wake:binding=>scheduleAutopilot(binding.projectId,binding.orchestraWorkspaceId,
      binding.workflowId),
  });
  let reports:WorkflowReports|undefined;
  const supervisor:RecoverySupervisor=new RecoverySupervisor({ledger,store,agents,permissions,durable,
    localOwner:r=>productionPolicy(host.dataDirectory)?.mode==="local-owner" &&
      !!options.studioPlans && !!reports?.owns(r.projectId,r.orchestraWorkspaceId),
    ownerIntent:w=>!!reports?.hasOwnerIntent(w),
    homeFeedback:(w,p,o)=>reports?.owns(p,o)?reports.feedback(w):[],
    dataDirectory:host.dataDirectory,signal:host.lifetimeSignal});
  const localPolicy=productionPolicy(host.dataDirectory)?.localRetention;
  const localJournal:LocalJournal|undefined=localPolicy?new LocalJournal({dataDirectory:host.dataDirectory,workflows:store,agents,ledger,host,
    policy:localPolicy,workspaces:()=>workspaces,
    externallyPinned:(p,o,w)=>ledger.archived(p,o,w)||permissions.hasPending(p,o,w)||publisher.hasIncomplete(p,o,w),
    retirementPending:(p,o,w)=>durable.hasUnconfirmedRetirement(p,o,w)||worktreeRetention?.hasUnconfirmed(p,o,w)===true}):undefined;
  const maintenance=localJournal?new LocalMaintenance(join(host.dataDirectory,"local-maintenance.sqlite"),host.lifetimeSignal):undefined;
  const maintenanceStatus=(p:string,o:string,w:string)=>maintenance?.latest(p,o,w)??{phase:"not-run",message:"No completion claim"};
  const assertRetirable=(p:string,o:string,w:string,revision?:number,generation?:number)=>{
    host.lifetimeSignal.throwIfAborted();
    if(!localJournal||localJournal.protected(p,o,w))throw new Error("Local retention is blocked by active, unsealed, pending, pinned or uncertain work");
    if(revision!==undefined&&store.get(p,o,w).revision!==revision||generation!==undefined&&ledger.get(p,o,w)?.generation!==generation)
      throw new Error("Local retention authority changed");
  };
  async function archiveFinishedRuns(p:string,o:string,w:string,assertAdmitted:()=>void=()=>{}):Promise<void>{
    assertAdmitted();assertRetirable(p,o,w);
    const revision=store.get(p,o,w).revision,generation=ledger.get(p,o,w)?.generation;
    const check=()=>{assertAdmitted();assertRetirable(p,o,w,revision,generation);};
    const runs=agents.listWorkflow(p,o,w);
    if(runs.length>512)throw new Error("Maintenance Run inventory exceeds its bounded batch");
    for(const b of runs){
      check();if(!isDurableSession(b.sessionId))throw new Error("Native Session lifecycle is human-owned");
      await durable.stopRun(b);check();
      const artifact=localJournal!.archiveRun(b);
      const checkArchive=()=>{
        check();
        if(artifact.state!=="ready")throw new Error("Original Run archive expired before retirement was proved; retain database");
        localJournal!.artifacts.read(p,o,artifact.id);
      };
      await durable.retireCompleted(b,artifact.id,check,checkArchive);
    }
  }
  const worktreeRetention:OwnedWorktreeRetention|undefined=localJournal?new OwnedWorktreeRetention({dataDirectory:host.dataDirectory,host,workflows:store,agents,ledger,
    provisioner,workspaces:()=>workspaces,protected:(p,o,w)=>localJournal.protected(p,o,w),prepareRuns:archiveFinishedRuns}):undefined;
  function maintainLocal(p:string,o:string,w:string,requestId:string){
    if(!localJournal||!worktreeRetention||!maintenance)throw new Error("Explicit local-owner profile required");
    const wf=store.get(p,o,w),generation=ledger.get(p,o,w)?.generation;
    return maintenance.admit(p,o,w,requestId,"collect",{workflowId:w},async check=>{
      check();assertRetirable(p,o,w,wf.revision,generation);
      await archiveFinishedRuns(p,o,w,check);
      if(localPolicy!.autoReclaimWorktrees){
        for(const t of Object.values(store.get(p,o,w).tasks)){
          check();assertRetirable(p,o,w,wf.revision,generation);
          if(t.spec.kind!=="implementation"||!provisioner.find(p,o,w,t.spec.id))continue;
          const preview=await worktreeRetention.preview(p,o,w,t.spec.id);
          if(preview.state!=="completed")await worktreeRetention.confirm(p,o,preview.id,check);
        }
      }
      check();assertRetirable(p,o,w,wf.revision,generation);localJournal.artifacts.collect(p,o);
    });
  }
  function scheduleLocalMaintenance(p:string,o:string,w:string):void{
    if(!localJournal||host.lifetimeSignal.aborted||localJournal.protected(p,o,w))return;
    if(maintenance?.latest(p,o,w))return;
    const wf=store.get(p,o,w),generation=ledger.get(p,o,w)?.generation??0;
    try{maintainLocal(p,o,w,"auto:"+wf.revision+":"+generation);}
    catch{host.logger.warn("Local maintenance retained unresolved Run state",{workflowId:w});}
  }
  function durableKind(binding:AgentBinding):DurableKind{
    if(binding.runId.startsWith("goal-"))return "workflow_plan";
    if(binding.runId.startsWith("plan-"))return "planning";
    const wf=store.get(binding.projectId,binding.orchestraWorkspaceId,binding.workflowId);
    const task=wf.tasks[binding.taskId];
    if(!task)throw new Error("Durable Run Task no longer belongs to its Workflow");
    return binding.seat==="qc"&&task.spec.kind==="implementation"?"qc":
      task.spec.kind==="implementation"?"implementation":task.spec.kind;
  }
  async function durablePath(binding:AgentBinding):Promise<string>{
    const authority=await workspaces.resolve({
      projectId:binding.projectId,workspaceId:binding.workspaceId});
    if(authority.project.id!==binding.projectId||
      authority.workspace.id!==binding.workspaceId||
      authority.workspace.projectId!==binding.projectId)
      throw new Error("Durable workspace authority changed");
    return authority.workspace.path;
  }
  function scheduleAutopilot(projectId:string,workspaceId:string,workflowId:string):void {
    if(host.lifetimeSignal.aborted||!automationReady)return;
    const cfg=ledger.get(projectId,workspaceId,workflowId);
    if((cfg?.enabled||cfg?.settling)&&autopilot)queueMicrotask(()=>{
      if(!host.lifetimeSignal.aborted)void autopilot!.tick(cfg).then(()=>{
        reportChange(projectId,workspaceId,workflowId);
        scheduleLocalMaintenance(projectId,workspaceId,workflowId);
      });
    });
  }
  const orchestraKey=(project:string,orchestraWorkspaceId:string)=>JSON.stringify([project,orchestraWorkspaceId]);
  const bridgeKey=(binding:AgentBinding)=>JSON.stringify([binding.projectId,binding.orchestraWorkspaceId,binding.sessionId]);
  function notifyRun(binding:AgentBinding):void {
    // Engine, one-command and explicit operator sealing all converge here.
    // Release the live Durable watcher/SQLite handle once evidence is sealed;
    // the transcript and host evidence remain on disk for read-only history.
    if(binding.phase==="sealed"&&isDurableSession(binding.sessionId)){
      void durable.stopRun(binding).catch(error=>
        host.logger.error("Sealed Pi Durable Run could not be released",
          {runId:binding.runId,message:String(error).slice(0,400)}));
    }
    const scope=orchestraKey(binding.projectId,binding.orchestraWorkspaceId);
    for(const viewer of viewers){
      if(viewer.scope!==scope)continue;
      try{viewer.send(j({type:"run_changed",workflowId:binding.workflowId,
        runId:binding.runId,phase:binding.phase}));}
      catch{viewer.close();}
    }
  }
  function emit(binding:AgentBinding,event:RuntimeActivity,operation?:string):void {
    agents.record(binding,event,operation);
    if(event.kind==="agent_settled"){
      notifyRun(agents.get(binding.projectId,binding.orchestraWorkspaceId,binding.sessionId!));
      scheduleAutopilot(binding.projectId,binding.orchestraWorkspaceId,binding.workflowId);
    }
    const scope=orchestraKey(binding.projectId,binding.orchestraWorkspaceId);
    for(const viewer of viewers){
      if(viewer.scope!==scope)continue;
      try{viewer.send(j({type:"agent_activity",sessionId:binding.sessionId,runId:binding.runId,event}));}
      catch{viewer.close();}
    }
  }
  async function connect(binding:AgentBinding):Promise<PiSessionBridge>{
    if(!binding.sessionId)throw new Error("Unknown session identity; reconcile uncertain create first");
    if(binding.phase==="settled"||binding.phase==="sealed"||binding.phase==="failed")
      throw new Error("Run has ended; spawn a fresh Pi Session for the next stage");
    const key=bridgeKey(binding);
    const old=live.get(key);
    if(old?.connected)return old;
    if(old){old.stop();live.delete(key);}
    if(!sessionEvents)throw new Error("Native session events are unavailable");
    const conn=await sessionEvents.connect({
      projectId:binding.projectId,workspaceId:binding.workspaceId,sessionId:binding.sessionId});
    const bridge=new PiSessionBridge(conn,event=>emit(binding,event),report=>{
      if(!binding.requestId.startsWith("auto:"))return;
      try{
        ledger.recordReport(binding,report);
        scheduleAutopilot(binding.projectId,binding.orchestraWorkspaceId,binding.workflowId);
      }catch(error){
        try{ledger.setStatus(binding.projectId,binding.orchestraWorkspaceId,binding.workflowId,
          false,"Paused safely: invalid/conflicting Run report: "+String(error).slice(0,750));}
        catch{/* Workflow may not be configured. */}
      }
    });
    live.set(key,bridge);
    conn.signal.addEventListener("abort",()=>{if(live.get(key)===bridge)live.delete(key);},{once:true});
    return bridge;
  }
  /**
   * A settled Run has left the live canvas, but its native Pi Session may
   * contain a structured report whose original event was lost. Reconnect to
   * that SAME session read-only, inspect durable turn state and replay report.
   * A report is not accepted from an unrelated Session or wrong Run identity.
   */
  async function replaySettledReport(binding:AgentBinding):Promise<void>{
    if(binding.phase!=="settled"||!binding.sessionId||
      !binding.requestId.startsWith("auto:"))
      throw new Error("Only a settled automated Pi Run can replay its report");
    if(isDurableSession(binding.sessionId)){
      durable.assertProvedCompleted(binding);
      if(!ledger.report(binding))
        throw new Error("Durable tool result is missing a committed host report; stop safely");
      return;
    }
    if(!sessionEvents)throw new Error("Native session events are unavailable");
    const conn=await sessionEvents.connect({
      projectId:binding.projectId,workspaceId:binding.workspaceId,
      sessionId:binding.sessionId,
    });
    let reportError:unknown;
    const bridge=new PiSessionBridge(conn,()=>{},report=>{
      try{
        if(report.runId!==binding.runId)
          throw new Error("Wrong Run identity in replayed native Pi report");
        ledger.recordReport(binding,report);
      }catch(error){reportError=error;}
    });
    try{
      const inspected=await bridge.send({type:"inspect",requestId:randomUUID()},7000);
      if(reportError)throw reportError;
      if(classifyRecoveredRun(binding.runId,inspected)!=="settled"||
        inspected.hasReport!==true)
        throw new Error("Settled Pi report replay lacks a valid durable turn proof");
      if(!ledger.report(binding))
        throw new Error("Pi inspection confirmed a report, but it was not delivered");
    }finally{bridge.stop();}
  }
  function registered(ctx:ControlRequest,sessionId:string):AgentBinding {
    const binding=agents.get(ctx.project.id,ctx.workspace.id,sessionId);
    ledger.assertMutable(ctx.project.id,ctx.workspace.id,binding.workflowId);
    return binding;
  }
  async function reservation(ctx:ControlRequest,input:Record<string,unknown>):Promise<Reservation> {
    const workflowId=id(input.workflowId),taskId=id(input.taskId);
    const workflow=store.get(ctx.project.id,ctx.workspace.id,workflowId);
    const task=Object.hasOwn(workflow.tasks,taskId)?workflow.tasks[taskId]:undefined;
    if(!task)throw new WorkflowError("unknown_task","Choose an existing Task");
    const seat=role(input.seat);
    const expectedRunId=plannedRunId(task,seat);
    const runId=input.runId===undefined?expectedRunId:id(input.runId);
    if(runId!==expectedRunId)throw new WorkflowError("run_mismatch","Run ID must match the currently admitted attempt/QC");
    const targetWorkspace=input.workspaceId===undefined?ctx.workspace.id:id(input.workspaceId);
    const resolved=await workspaces.resolve({projectId:ctx.project.id,workspaceId:targetWorkspace});
    if(resolved.project.id!==ctx.project.id||resolved.workspace.id!==targetWorkspace)
      throw new Error("Workspace belongs to a different project");
    agents.registerWorkspacePath(ctx.project.id,targetWorkspace,resolved.workspace.path);
    if(seat==="implementer"||seat==="qc"||seat==="architect"){
      if(resolved.workspace.isMain||resolved.workspace.provider?.metadata?.isGitWorktree!==true)
        throw new WorkflowError("worktree_required",
          "Implementation and QC Runs require an isolated linked Git worktree");
    }
    return {
      projectId:ctx.project.id,orchestraWorkspaceId:ctx.workspace.id,
      workspaceId:targetWorkspace,workflowId,taskId,runId,seat,requestId:id(input.requestId),
    };
  }
  async function probe(binding:AgentBinding):Promise<{bridge:PiSessionBridge;status:string}> {
    const bridge=await connect(binding);
    const reply=await bridge.send({type:"probe",requestId:randomUUID()},7000);
    // A live probe cannot prove whether an earlier unacknowledged command ran.
    // Keep uncertain runs fenced until an explicit reconciliation protocol exists.
    agents.update(binding,reply.status==="ok"?
      (binding.phase==="uncertain"?"uncertain":
        binding.phase==="configured"||binding.phase==="running"?binding.phase:"connected"):"uncertain");
    return {bridge,status:reply.status};
  }

  /** Attach to the *same* Pi Session after restart; never replay an uncertain Run. */
  function reconcileWorkflow(record:AutopilotRecord):Promise<void>{
    const key=JSON.stringify([record.projectId,record.orchestraWorkspaceId,record.workflowId]);
    const existing=recoveryFlights.get(key);
    if(existing)return existing;
    const flight=(async()=>{
      const entries=agents.listWorkflow(record.projectId,record.orchestraWorkspaceId,
        record.workflowId,"active").filter(b=>b.requestId.startsWith("auto:"));
      for(const binding of entries){
        if(host.lifetimeSignal.aborted)throw new Error("Studio is shutting down");
        if(binding.phase!=="running"||!binding.sessionId)
          throw new Error("Run "+binding.runId+" requires manual reconciliation ("+binding.phase+")");
        const job=ledger.findLaunch(binding);
        if((job?.kind==="implementation" || job?.kind==="qc") && job.verification!==verificationLane(binding))
          throw Error("Verification profile differs from the frozen Run");
        if(isDurableSession(binding.sessionId)){
          const outcome=await durable.reconnect(binding,await durablePath(binding),
            durableKind(binding));
          if(outcome==="uncertain")
            throw new Error("Durable Run needs manual reconciliation");
          if(outcome==="settled"){
            const current=agents.get(binding.projectId,binding.orchestraWorkspaceId,
              binding.sessionId);
            if(current.phase==="running")emit(current,{kind:"agent_settled",
              sequence:1,at:Date.now(),text:"Agent settled"});
          }
          continue;
        }
        const bridge=await connect(binding);
        const response=await bridge.send({type:"inspect",requestId:randomUUID()},7000);
        const outcome=classifyRecoveredRun(binding.runId,response);
        if(outcome==="uncertain")
          throw new Error("Run "+binding.runId+" has no provable last-turn state; no replay permitted");
        if(outcome==="running")continue;
        const current=agents.get(binding.projectId,binding.orchestraWorkspaceId,binding.sessionId);
        if(current.phase==="running"){
          agents.record(current,{
            kind:"agent_settled",sequence:1,at:Date.now(),
            text:outcome==="aborted"?"Agent interrupted":"Agent settled",
          });
          notifyRun(agents.get(binding.projectId,binding.orchestraWorkspaceId,binding.sessionId));
        }
      }
    })();
    recoveryFlights.set(key,flight);
    void flight.finally(()=>{if(recoveryFlights.get(key)===flight)recoveryFlights.delete(key);})
      .catch(()=>{/* Awaited caller handles failures. */});
    return flight;
  }
  async function restoreStoppedModel(cfg:AutopilotRecord){
    const opt=options.modelRecovery;
    if(!opt||cfg.projectId!==opt.projectId||cfg.orchestraWorkspaceId!=="main"||cfg.settling||
      productionPolicy(host.dataDirectory)?.mode!=="local-owner")return false;
    const scope=[cfg.projectId,cfg.orchestraWorkspaceId,cfg.workflowId] as const;
    const active=agents.listWorkflow(...scope,"active"),b=active[0];
    if(active.length!==1||!b||b.phase!=="uncertain"||b.abortRequested!==1||!isDurableSession(b.sessionId))return false;
    const stored=ledger.qualityReceipt(b,"host-stop");
    const review=opt.reviewed;
    // Legacy stops lack provenance: only an exact externally reviewed checkpoint,
    // never a blanket opt-in or a clicked Resume, can resolve this specific pause.
    if(cfg.enabled?!stored:(!review||stored||review.generation!==cfg.generation||review.workflowId!==cfg.workflowId||
      review.runId!==b.runId||review.sessionId!==b.sessionId||review.updatedAt!==b.updatedAt||
      !/^[0-9a-f]{64}$/.test(review.proof)||cfg.status!=="Paused on restart: Error: Run "+b.runId+" requires manual reconciliation (uncertain)"))return false;
    const {proof,...stop}=cfg.enabled?JSON.parse(stored!):review!;
    const check=(control:AutopilotRecord)=>{
      host.lifetimeSignal.throwIfAborted();ledger.assertCurrent(control,control.enabled);
      const g=store.get(...scope),c=control.config;
      if(stop.generation!==cfg.generation||g.revision!==stop.revision||!c.managedWorktrees||!c.recovery||c.publication||
        c.runtime!=="durable"||c.test.execution!=="sandbox"||c.workspaces[b.taskId]!==b.workspaceId||
        workerAttempt(g,b)!=="implementation"||
        g.amendments.some(a=>!["completed","cancelled"].includes(a.status))||
        permissions.hasPending(...scope)||declinedStep(control,permissions.list(...scope,true))||
        ledger.recovery.interrupted(control)||publisher.hasIncomplete(...scope)||
        agents.listWorkflow(...scope,"active").length!==1)throw Error("Model recovery blocked by current workflow state");
      validateExecutionPlan(g,c);
    };
    check(cfg);
    const cwd=await durablePath(b);
    await durable.continueModel(b,cwd,stop,cfg.enabled?undefined:proof,()=>{
      check(cfg);
      if(!ledger.setProgress(cfg,true,"Continuing a verified interrupted model request; no tool replay"))throw Error("Stale recovery");
      const running=ledger.get(...scope)!;
      return ()=>check(running);
    });
    return true;
  }
  async function restoreStalledReviews(){
    const routes=reports,engine=autopilot;
    if(!engine||!routes||!options.studioPlans||broker?.kind!=="project"||!broker.unissued||
       productionPolicy(host.dataDirectory)?.mode!=="local-owner")return;
    for(const candidate of ledger.listMaintenanceCandidates()){
      const {projectId:p,orchestraWorkspaceId:o,workflowId:w}=candidate;
      if(!routes.owns(p,o)||!agents.hasUnsealedAutomatedRun(p,o,w))continue;
      try{
        const r=ledger.get(p,o,w),g=store.get(p,o,w);
        if(!r||r.enabled||r.settling||r.archive||!automaticInspection(r,g.definition.permissions))continue;
        const card=routes.stalledReview(w,g.revision,r.generation),key=JSON.stringify([p,o,w]);
        if(!card||!g.tasks[card.task]?.cascade)continue;
        const current=()=>!host.lifetimeSignal.aborted&&!startFlights.has(key)&&!recoveryFlights.has(key)&&
          !permissions.hasPending(p,o,w)&&!declinedStep(r,permissions.list(p,o,w,true))&&
          !publisher.hasIncomplete(p,o,w)&&!ledger.recovery.interrupted(r)&&
          isDeepStrictEqual(routes.stalledReview(w,g.revision,r.generation),card);
        if(!current())continue;
        requireLanes(g.definition);
        validateExecutionPlan(g,r.config);
        const t=g.tasks[card.task]!;
        if(failureHistory(r,t,agents.listWorkflow(p,o,w),ledger,store).at(-1)?.attempt!==t.attempts)continue;
        const count=await engine.restoreUnissuedDrain(r,card.task,current);
        // Bound startup to one settlement per writer plus the drain close.
        // On interruption the normal settling fence survives the restart.
        for(let i=0;count&&i<=count&&!host.lifetimeSignal.aborted;i++){
          const next=ledger.get(p,o,w);
          if(!next?.settling||next.enabled||next.generation!==r.generation)break;
          await engine.tick(next);
        }
      }catch{host.logger.error("Stopped workflow settlement could not be verified; review original evidence.");}
    }
  }
  async function restoreEnabledAutopilots():Promise<void>{
    const list=ledger.listEnabled(true),opt=options.modelRecovery;
    if(opt?.reviewed){
      const legacy=ledger.get(opt.projectId,"main",opt.reviewed.workflowId);
      if(legacy&&!legacy.enabled&&!legacy.settling&&legacy.generation===opt.reviewed.generation)list.push(legacy);
    }
    for(const cfg of list){
      try{
        const saved=store.get(cfg.projectId,cfg.orchestraWorkspaceId,cfg.workflowId);
        requireLanes(saved.definition);
        if(saved.definition.tasks.some(t=>t.verification))validateExecutionPlan(saved,cfg.config);
        if(await restoreStoppedModel(cfg)||(!cfg.enabled&&!cfg.settling))continue;
        await reconcileWorkflow(cfg);
        if(cfg.enabled&&cfg.config.recovery&&ledger.recovery.interrupted(cfg))
          ledger.setProgress(cfg,false,"Paused after interrupted recovery review. Inspect the original incident before resuming.");
      }
      catch(error){
        ledger.setStatus(cfg.projectId,cfg.orchestraWorkspaceId,cfg.workflowId,false,
          "Paused on restart: "+String(error).slice(0,800));
      }
    }
  }
  const exclusiveLane="project-exclusive-v1";
  function reviewCheck(b:AgentBinding,r:AutopilotRecord,revision:number,cwd:string){
    const {projectId:p,orchestraWorkspaceId:o,workflowId:w}=b;
    if(!broker || !reports?.owns(p,o))throw Error("No project review authority");
    return inspectInterruption({b,r,cwd,broker,ledger,durable,dataDirectory:host.dataDirectory,
      signal:host.lifetimeSignal,current:()=>{
        const graph=store.get(p,o,w),active=JSON.stringify([p,o,w]);
        return graph.revision===revision && isDeepStrictEqual(agents.getRun(p,o,w,b.runId),b) &&
          workerAttempt(graph,b)==="implementation" && verificationLane(b)===exclusiveLane &&
          !store.wasApplied(p,o,w,"auto:complete:"+b.runId) &&
          (r.enabled || (!startFlights.has(active) && !recoveryFlights.has(active) &&
            !permissions.hasPending(p,o,w) && !stopRecord(r.status).reason));
      }});
  }
  function localControl(r:AutopilotRecord,g:ReturnType<typeof store.get>){
    const {projectId:p,orchestraWorkspaceId:o,workflowId:w}=r;
    const key=JSON.stringify([p,o,w]);
    return !!(automationReady && !r.settling && !r.archive && managedYolo(r,g) &&
      productionPolicy(host.dataDirectory)?.mode==="local-owner" && options.studioPlans &&
      reports?.owns(p,o) && !reports.hasOwnerIntent(w) && !permissions.hasPending(p,o,w) &&
      !declinedStep(r,permissions.list(p,o,w,true)) && !durable.hasUnconfirmedRetirement(p,o,w) &&
      !startFlights.has(key) && !recoveryFlights.has(key));
  }
  function probeEligible(r:AutopilotRecord){
    const {projectId:p,orchestraWorkspaceId:o,workflowId:w}=r;
    const graph=store.get(p,o,w);
    return !!options.studioPlans && !!reports?.owns(p,o) && !reports.hasOwnerIntent(w) &&
      automaticInspection(r,graph.definition.permissions) && !permissions.hasPending(p,o,w) &&
      !declinedStep(r,permissions.list(p,o,w,true)) && !r.settling && !r.archive &&
      !Object.values(graph.tasks).some(t=>t.status==="held" || t.status==="needs_human");
  }
  async function pendingCheck(p:string,o:string,w:string,revision:number,generation:number){
    const r=ledger.get(p,o,w);
    if(!r || r.enabled || r.archive || r.settling || r.generation!==generation ||
       broker?.kind!=="project" || !broker.interrupted || !broker.retire)return;
    const graph=store.get(p,o,w);
    for(const b of agents.listWorkflow(p,o,w,"all")){
      if(b.phase!=="settled" || graph.tasks[b.taskId]?.spec.verification!==exclusiveLane ||
         ledger.qualityReceipt(b,"verification-v1")!==undefined ||
         workerAttempt(graph,b)!=="implementation" || ledger.qualityReceipt(b,"project-retire-owner-v1")!==undefined)continue;
      try {
        const review=await reviewCheck(b,r,revision,await durablePath(b));
        if(broker.inspectResources && probeEligible(r)){
          try {
            await review.inspect(true,()=>probeEligible(r));
            return {b,...review,available:true as const};
          } catch {
            // Decline only the automatic path. Retain the original question
            // after confirming that the paused binding itself is still valid.
            review.recheck();
          }
        }
        // A technical intent interrupted before the rename cannot be
        // replaced with a human decision on the same writer.
        if(!ledger.retirement(b))return {b,...review};
      } catch { /* No offer for incomplete, conflicting or stale evidence. */ }
    }
    return;
  }
  const executor=createHostExecutor({
      host,workflows:store,agents,ledger,durable,
      getRuntime:(p,o,w)=>ledger.get(p,o,w)?.config.runtime??"pi-web",
      getSessions:()=>sessions,getWorkspaces:()=>workspaces,probe,
      validateRun:plannedRunId,notify:notifyRun,
      assertAdmitted:job=>{
        const state=ledger.get(job.projectId,job.orchestraWorkspaceId,job.workflowId);
        if(!state||!state.enabled||state.generation!==job.controlGeneration)
          throw new Error("Autopilot stopped or reconfigured during Run admission");
        if(job.kind==="implementation" || job.kind==="qc"){
          const graph=store.get(job.projectId,job.orchestraWorkspaceId,job.workflowId);
          if(selectedLane(graph.tasks[job.taskId]?.spec)!==job.verification)
            throw Error("Verification profile differs from the frozen Run");
          if(isExternalLane(job.verification))requireExternal(job.workflowId,[job.verification]);
        }
      },
      replaySettledReport,
    });
  let plans:Supervision|undefined;
  options.pool?.register(()=>durable.runCounts(),host.lifetimeSignal);
  autopilot=new AutopilotEngine(store,agents,ledger,{
    ...executor,
    ...(broker?.kind==="project" && options.reporting?.ownerScope ? {ownerScope:options.reporting.ownerScope} : {}),
    async verifyLane(b,r,lane,sha,purpose){
      const policy=productionPolicy(host.dataDirectory);
      const owner=isProjectLane(lane);
      if(!broker || !isExternalLane(lane) || policy?.mode!=="local-owner" ||
        owner!==(broker.kind==="project") || (!owner && policy.windowsBuild!==true) ||
        b.projectId!==r.projectId || b.orchestraWorkspaceId!==r.orchestraWorkspaceId || b.workflowId!==r.workflowId ||
        r.config.runtime!=="durable" || !r.config.managedWorktrees || r.config.workspaces[b.taskId]!==b.workspaceId ||
        b.phase!=="settled" || b.abortRequested || !isDurableSession(b.sessionId) || verificationLane(b)!==lane)return false;
      // Only a negative result can be recovered across a pause, and only
      // for the original prepared writer at its original admission epoch.
      const generation=ledger.verificationEpoch(b);
      const current=r.enabled?r.generation:r.generation-1;
      const old=generation!==current;
      ledger.assertCurrent(r,r.enabled);
      if(old && (!owner || generation>current || b.seat!=="implementer" || !r.enabled ||
         ledger.preparedTransition(b)?.action.type!=="implementation_finished"))return false;
      const job=ledger.launchFor(b);
      if(!job.contract || job.contract.version!==r.config.quality?.version || job.model.provider==="agy" ||
        job.kind!==(b.seat==="qc"?"qc":"implementation") || job.verification!==lane ||
        (b.seat==="qc" && job.headSha!==sha) ||
        (["projectId","orchestraWorkspaceId","workflowId","taskId","seat","workspaceId","runId"] as const)
          .some(k=>job[k]!==b[k]))return false;
      const producer=internalRunId("impl",b.taskId,job.contract.attempt);
      const checkout=await durablePath(b);
      const key=await windowsSnapshot(checkout,{...b,generation},policy,host.lifetimeSignal,lane);
      if(ledger.verificationEpoch(b)!==generation ||
        key.sha!==sha || key.profile!==lane || key.generation!==generation || verificationLane(b)!==lane)return false;
      const trust=broker.verificationTrust(key),root=join(host.dataDirectory,owner?"project-checks":"windows-builds"),proof=windowsEvidence(root,key);
      if(!trust || proof.ticket!==ticketFor(key))return false;
      // The upgrade probe may inspect non-admission only. In particular,
      // never observe/retire a resource or install a successful receipt.
      const preview=purpose==="inspect-unissued";
      if(preview&&(r.enabled||r.settling||!owner||proof.state!=="no request"||!broker.unissued||
          b.seat!=="implementer"||producer!==b.runId))return false;
      const retirement=owner?ledger.retirement(b):undefined;
      if(!retirement || retirement.inspection){
        if(r.enabled && lane===exclusiveLane && b.seat==="implementer" && producer===b.runId &&
            proof.state==="no receipt" && proof.phase==="revoked" && broker.inspectResources && probeEligible(r)){
          const review=await reviewCheck(b,r,store.get(b.projectId,b.orchestraWorkspaceId,b.workflowId).revision,checkout);
          return review.inspect(false,()=>probeEligible(r));
        }
        if(retirement)return false;
      }else{
        if(!r.enabled || !old || lane!==exclusiveLane || producer!==b.runId ||
           proof.state!=="no receipt" || proof.phase!=="revoked")return false;
        const review=await reviewCheck(b,r,store.get(b.projectId,b.orchestraWorkspaceId,b.workflowId).revision,checkout);
        const {taskId,runId,...target}=review.target;
        const authorized=()=>taskId===b.taskId && runId===producer &&
          isDeepStrictEqual(ledger.retirement(b),{state:"retired",...target,decision:retirement.decision}) &&
          reports?.retired(b.workflowId,retirement.decision)===true;
        await review.archive(authorized);
        return retirement;
      }
      if(owner && proof.state==="no request" && broker.unissued && b.seat==="implementer" && b.runId===producer){
        const local=ledger.qualityReceipt(b,"verification"), prepared=ledger.preparedTransition(b);
        if((!r.enabled && !r.settling && !preview) || !local || prepared?.action.type!=="implementation_finished" ||
            prepared.action.headSha!==sha || !prepared.details.includes("implementation "+sha+" quality="+local+" file=") ||
            ledger.qualityReceipt(b,"verification-v1")!==undefined ||
            ledger.qualityReceipt(b,"project-failure-v1")!==undefined ||
            broker.unissued(root,key,trust,producer)!==true)return false;
        const passed:unknown=JSON.parse(local).passed;
        if(typeof passed!=="boolean" || (ledger.qualityReceipt(b,"project-unissued-v1")===undefined &&
            (passed!==prepared.action.testsPassed || !prepared.details.startsWith("implementation "+sha+" quality="))))return false;
        if(!passed && r.config.recovery && ledger.qualityReceipt(b,"rework-failure-v1")!==
            failureProof(b,job.contract.attempt,prepared.action,prepared.details))return false;
        const inventory=await durable.unissuedProjectProof(b,checkout,old);
        if(ticketFor(await windowsSnapshot(checkout,{...b,generation},policy,host.lifetimeSignal,lane))!==proof.ticket ||
           ledger.verificationEpoch(b)!==generation || verificationLane(b)!==lane ||
           broker.verificationTrust(key)!==trust || broker.unissued(root,key,trust,producer)!==true)return false;
        host.lifetimeSignal.throwIfAborted();
        ledger.assertCurrent(r,r.enabled);
        if(!r.enabled && !isDeepStrictEqual(r,ledger.get(r.projectId,r.orchestraWorkspaceId,r.workflowId)))return false;
        return {state:"unissued" as const, ticket:proof.ticket, sha, generation,
          proof:createHash("sha256").update(JSON.stringify([proof.ticket,trust,b.sessionId,inventory,local])).digest("hex")};
      }
      if(ledger.qualityReceipt(b,"project-unissued-v1")!==undefined)return false;
      assertCurrentRequest(root,key,producer);
      if(owner && proof.state==="failed" && broker.failed && b.seat==="implementer" && b.runId===producer &&
         ledger.qualityReceipt(b,"verification-v1")===undefined){
        const failure=broker.failed(root,key,proof.manifest,trust,checkout);
        if(failure.ticket!==proof.ticket || failure.manifest!==proof.manifest || failure.sha!==sha ||
           failure.generation!==generation || broker.verificationTrust(key)!==trust || verificationLane(b)!==lane)
          return false;
        assertCurrentRequest(root,key,producer);
        host.lifetimeSignal.throwIfAborted();
        ledger.assertCurrent(r,r.enabled);
        return failure;
      }
      if(old || proof.state!=="measured" || !proof.manifest || ledger.evidenceGeneration(b)!==generation ||
         ledger.qualityReceipt(b,"project-failure-v1")!==undefined)return false;
      const manifest=proof.manifest;
      // A replacement reviewer needs its own read. Neither that read nor a
      // prepared transition can replace the original producer's manifest.
      if(b.seat==="qc" ? ledger.qualityReceipt(b,"verification-v1")!==manifest ||
          ledger.qualityReceipt({...b,runId:producer},"verification-v1")!==manifest :
        b.seat!=="implementer" || b.runId!==producer)return false;
      if(verifyLocal(root,key,manifest,trust)!==true || broker.verify(root,key,manifest,trust,owner?checkout:undefined)!==true ||
        broker.verificationTrust(key)!==trust || verificationLane(b)!==lane)return false;
      assertCurrentRequest(root,key,producer);
      host.lifetimeSignal.throwIfAborted();
      if(ledger.evidenceGeneration(b)!==generation)return false;
      if(b.seat==="implementer")ledger.recordQuality(b,"verification-v1",manifest);
      return true;
    },
    localControl,
    canReviewEvidence:r=>!!(automationReady&&r.config.managedWorktrees&&!r.config.publication&&
      reports?.owns(r.projectId,r.orchestraWorkspaceId)&&!reports.hasOwnerIntent(r.workflowId)&&
      !permissions.hasPending(r.projectId,r.orchestraWorkspaceId,r.workflowId)),
    async screenInput(b,r,g){
      const q=durable.waiting(b);
      if(!q||!r.config.recovery)return;
      const access=q.category==="access";
      const eligible=q.localGeneration===undefined?durable.firstQuestion(b):durable.localQuestion(b,q);
      if(!eligible||q.category!=="missing"||!durable.reviewingInput(b)||!durable.claimScreen(b))return;
      try{
        const live=()=>durable.waiting(b)?.id===q.id&&durable.reviewingInput(b)&&
          store.get(b.projectId,b.orchestraWorkspaceId,b.workflowId).revision===g.revision&&
          !reports?.hasOwnerIntent(b.workflowId)&&supervisor.canNudge(b);
        const result=await supervisor.assessInput(r,g,b,q,live);
        if(!result||!live())return;
        if(result.action==="observation"){
          durable.observe(b,q,result.fact,result.architect);
          return;
        }
        if(result.action==="cite"){
          if(mayRelayFact(q.technical===true,eligible,q.category==="missing",b.seat==="implementer",!!result.advice))
            durable.answer(b,q.id,result.advice,result.source);
          return;
        }
        if(maySuggestSearch(access,eligible,result.action==="advise"))
          durable.answer(b,q.id,result.advice,("architect" in result && result.architect ?
            "Architect":"Supervisor")+" search suggestion only");
        else durable.advise(b,q.id,result.advice);
      }catch{/* A stale, invalid or unavailable review leaves the question with its owner. */}
      finally{durable.finishScreen(q.id);reportChange(b.projectId,b.orchestraWorkspaceId,b.workflowId);}
    },
    ...(options.pool?{acquire:()=>options.pool!.acquire()}:{}),
    reviewing:record=>supervisor.busy(record)||!!plans?.consulting(record),
    rebuild:(r,g,id)=>supervisor.rebuild(r,g,id),
    consult:(record,workflow,c)=>supervisor.consult(record,workflow,c),
    counselResult:(record,workflow,c)=>supervisor.result(record,workflow,c),
    exhaustedReport:(r,g,taskId,runId)=>supervisor.anomaly(r,g,"missing-qc",taskId,runId),
    anomaly:(r,g,reason,taskId,runId,error)=>supervisor.anomaly(r,g,reason,taskId,runId,error),
    publish:(record,workflow)=>publisher.step(record,workflow),
    blockedTargets:(record,workflow)=>convergence.blockedTargets(record,workflow),
    converge:(record,workflow)=>convergence.step(record,workflow),
    authorizeImplementation:(record,workflow,taskId,nextAttempt)=>{
      const workspaceId=workflow.tasks[taskId]?.spec.systemPurpose==="final-integration"?
        record.config.finalization?.workspaceId:record.config.workspaces[taskId];
      if(!workspaceId)throw new Error("Missing linked implementation Workspace");
      return permissions.ensureCommit(record.projectId,record.orchestraWorkspaceId,
        record.workflowId,taskId,nextAttempt,workspaceId).decision;
    },
  });
  if(options.studioPlans)plans=new Supervision({host,ledger,store,agents,permissions,durable,
    engine:autopilot,supervisor,convergence,provisioner,start:startConfiguredAutopilot,
    changing:key=>startFlights.has(key)||recoveryFlights.has(key)});
  if(plans&&options.reporting) {
    const port=options.reporting;
    reports=new WorkflowReports(join(host.dataDirectory,"autopilot.sqlite"),port,
      async w=>{
        const state=await plans!.reportSnapshot(port.projectId,port.workspaceId,w);
        if(!("auto" in state) || !state.auto || state.auto.enabled || state.auto.settling)return state;
        const current=await pendingCheck(port.projectId,port.workspaceId,w,state.workflow.revision,state.auto.generation);
        return current?{...state,interruption:current.target,
          ...("available" in current && current.available?{resourceAvailable:true as const}:{})}:state;
      },
      ()=>host.logger.error("Workflow report delivery deferred"),{
        retired:(w,id)=>agents.listWorkflow(port.projectId,port.workspaceId,w,"all")
          .some(b=>{
            const decision=ledger.retirement(b);
            return !decision?.inspection && decision?.decision===id;
          }),
        decided:(w,id,choice)=>permissions.recorded(port.projectId,port.workspaceId,w,id,choice),
        applied:(w,id)=>store.wasApplied(port.projectId,port.workspaceId,w,id),
        soleQuestion:(w,task,run)=>{
          const b=agents.getRun(port.projectId,port.workspaceId,w,run);
          return b?.taskId===task ? durable.soleParkedId(b) : undefined;
        },
        clarified:(w,run,input,hash)=>{
          const b=agents.getRun(port.projectId,port.workspaceId,w,run);
          return !!b&&durable.ownerAnswerMatches(b,input,hash);
        },
      });
  }
  function reportChange(p:string,o:string,w:string) {
    if(reports?.owns(p,o))reports.changed(w);
  }
  async function launchGoalProposal(p:string,o:string,goal:string,
    provider:string,model:string,effort:string|undefined,
    token:string,oneCommand:boolean,runtime:AgentRuntime="durable",identity="auto:goal:"+token){
            const available=agents.list(p,o,"active").filter(b=>b.taskId==="goal"&&
              b.requestId.startsWith("auto:goal:"));
            if(available.length>=3)throw new Error("Resolve or accept previous goal proposals first");
            const authorized=await workspaces.resolve({projectId:p,workspaceId:o});
            if(authorized.project.id!==p||authorized.workspace.id!==o)
              throw new Error("Current Workspace authority changed");
            const draftWorkflowId="draft-"+token,runId="goal-"+token;
            const prompt="You are Sol, an independent READ-ONLY workflow planner. User goal:\n"+
              goal+"\nPropose a precise, acyclic Task DAG with 1..16 implementation Tasks. "+
              "Each Task MUST contain bounded detailed requirements and independently testable "+
              "acceptance criteria. Prefer qc_passed dependency gates; use integrated only "+
              "where explicit upstream Git integration is required. "+
              "Use lowercase kebab-case Task/workflow IDs. "+
              "Maximize safe parallelism. Split independent edits across disjoint files and order tasks only for prerequisites or conflicting edits. "+
              "Call mm_workflow_proposal exactly once. Do not edit source files, "+
              "create Pi Sessions, execute shell commands, or start implementation. "+
              (oneCommand?
                "The human has explicitly preauthorized automatic execution under a saved "+
                "project profile and fixed permission policy. Do not include permission "+
                "overrides or skip validation; the host will verify and start the DAG.":
                "A human will review the proposal and separately configure Worktrees/models.");
            const reservation:Reservation={
              projectId:p,orchestraWorkspaceId:o,workspaceId:o,workflowId:draftWorkflowId,
              taskId:"goal",runId,seat:"planner",requestId:identity,
            };
            if(runtime==="durable"){
              const binding=await durable.launch({reservation,
                kind:"workflow_plan",cwd:authorized.workspace.path,
                model:{provider,model,...(effort?{effort}:{})},prompt});
              return {draftWorkflowId,runId,sessionId:binding.sessionId,
                status:oneCommand?
                  "Durable Sol is planning; validated tasks will start automatically":
                  "Durable Sol is preparing a human-reviewed DAG proposal"};
            }
            if(!sessions)throw new Error("Native Pi sessions are unavailable");
            notifyRun(agents.reserve(reservation));
            // Exactly-once native Session creation is protected by the
            // durable reservation; uncertain outcomes are not retried.
            const created=await sessions.create({projectId:p,workspaceId:o});
            let binding=agents.assign(reservation,created.sessionId);
            notifyRun(binding);
            const checked=await probe(binding);
            binding=agents.get(p,o,created.sessionId);
            if(checked.status!=="ok")throw new Error("Pi planner companion unavailable");
            const receipt=await checked.bridge.send({
              type:"configure",requestId:randomUUID(),provider,model,
              ...(effort?{effort}:{}),
              job:{runId,kind:"workflow_plan"},
              sessionName:"Goal proposal "+draftWorkflowId,
            });
            if(receipt.status!=="ok"||receipt.provider!==provider||receipt.model!==model||
              (effort!==undefined&&receipt.effort!==effort)){
              binding=agents.update(binding,receipt.status==="uncertain"?"uncertain":"blocked");
              notifyRun(binding);
              throw new Error("Pi did not confirm exact Sol model configuration");
            }
            binding=agents.update(binding,"configured",{provider,model,...(effort?{effort}:{})});
            notifyRun(binding);
            const started=await checked.bridge.send({type:"message",requestId:randomUUID(),
              text:prompt,delivery:"newTurn"},10000);
            const current=agents.get(p,o,created.sessionId);
            if(started.status!=="ok"){
              if(!["settled","sealed"].includes(current.phase)){
                binding=agents.update(current,started.status==="uncertain"?"uncertain":"blocked");
                notifyRun(binding);
              }
              throw new Error("Sol did not acknowledge proposal request ("+started.status+")");
            }
            if(current.phase!=="settled"&&current.phase!=="running"){
              binding=agents.update(current,"running");
              notifyRun(binding);
            }
            return {draftWorkflowId,runId,sessionId:created.sessionId,
              status:oneCommand?"Sol is planning; validated tasks will start automatically":
                "Sol is preparing a read-only, human-reviewed DAG proposal"};
  }

  // The manual UUID owns one immutable registry reservation. Keep a digest
  // instead of copying goal text into agent activity. Coalesce concurrent
  // calls even during asynchronous workspace and sandbox preflight.
  async function manualProposal(p:string,o:string,requestId:string,goal:string,
    provider:string,model:string,effort:string|undefined,runtime:AgentRuntime){
    const token="manual-"+requestId,key=JSON.stringify([p,o,requestId]);
    const identity="auto:goal:"+token+":"+createHash("sha256")
      .update(JSON.stringify([goal,provider,model,effort,runtime])).digest("hex");
    const flight=proposalFlights.get(key);
    const draftWorkflowId="draft-"+token,runId="goal-"+token;
    const existing=agents.getRun(p,o,draftWorkflowId,runId);
    if((flight&&flight.identity!==identity)||(existing&&existing.requestId!==identity))
      throw Error("Proposal request ID reused with different input");
    if(flight)return flight.result;
    if(existing)return {draftWorkflowId,runId,sessionId:existing.sessionId,
      status:"Existing Sol reservation. Check the original proposal status."};
    const result=launchGoalProposal(p,o,goal,provider,model,effort,token,false,runtime,identity);
    proposalFlights.set(key,{identity,result});
    try{return await result;}finally{proposalFlights.delete(key);}
  }

  function startConfiguredAutopilot(p:string,o:string,workflowId:string,
    projectRoot:string):Promise<AutopilotRecord>{
    const key=JSON.stringify([p,o,workflowId]);
    const existing=startFlights.get(key);if(existing)return existing;
    const flight=startConfiguredOnce(p,o,workflowId,projectRoot);
    startFlights.set(key,flight);
    void flight.finally(()=>{if(startFlights.get(key)===flight)startFlights.delete(key);}).catch(()=>{});
    return flight;
  }
  function requireScheduler(){
    host.lifetimeSignal.throwIfAborted();
    if(bootstrap&&!automationReady)
      throw Error("Autopilot scheduler unavailable. Check the host logs and restart before resuming.");
  }
  async function startConfiguredOnce(p:string,o:string,
    workflowId:string,projectRoot:string):Promise<AutopilotRecord>{
            ledger.assertMutable(p,o,workflowId);
            if(options.repositoryFor)projectRoot=options.repositoryFor(workflowId);
            const workflow=store.get(p,o,workflowId);
            const configured=ledger.get(p,o,workflowId);
            if(!configured)throw new WorkflowError("not_configured","Configure Autopilot first");
            // An intervention or retry changes the graph without changing
            // the scheduling generation. Bind the whole preflight to both.
            const assertStartCurrent=(record:AutopilotRecord)=>{
              ledger.assertCurrent(record,false);
              if(store.get(p,o,workflowId).revision!==workflow.revision)
                throw Error("Workflow changed. Review the current steps before starting.");
            };
            requireLanes(workflow.definition);
            validateExecutionPlan(workflow,configured.config);
            if(declinedStep(configured,permissions.list(p,o,workflowId,true)))
              throw Error("A declined attempt requires a reviewed plan change before restarting this DAG");
            if(bootstrap)await bootstrap;
            requireScheduler();
            assertStartCurrent(configured);
            const fresh=ledger.get(p,o,workflowId);
            if(fresh?.enabled)return fresh;
            // Never spend a generation, prepare worktrees or start a model for
            // a sealed dead end. A plan edit requires a fresh admission check.
            if(plans && spentRebuild(workflow,configured)){
              const snapshot=await plans.reportSnapshot(p,o,workflowId);
              assertStartCurrent(configured);
              if("exhaustion" in snapshot && snapshot.exhaustion)
                throw new WorkflowError("budget_exhausted","No executable work remains after the last review. Use a new plan.");
            }
            const manual=agents.listWorkflow(p,o,workflowId).some(b=>
              !b.requestId.startsWith("auto:")&&
              !["sealed","failed"].includes(b.phase));
            if(manual)throw new Error("Manually owned Runs are still live or unsealed; reconcile them first");
            // The operator explicitly started Autopilot; save/configure alone
            // never mutates Git. Prepare ALL Worktrees before starting a Pi Run.
            let ready=configured;
            if(ready.config.managedWorktrees){
              const needed=Object.values(workflow.tasks).filter(t=>
                t.spec.kind==="implementation"&&t.spec.systemPurpose!=="final-integration").length+
                (ready.config.finalization?.workspaceId==="auto"?1:0);
              if(needed>(ready.config.maxManagedWorktrees??32))
                throw new Error("Managed Worktree budget exceeded before Git mutation: "+needed);
              const workspacesByTask={...ready.config.workspaces};
              const missing=Object.values(workflow.tasks).filter(t=>
                t.spec.kind==="implementation"&&
                t.spec.systemPurpose!=="final-integration"&&!workspacesByTask[t.spec.id]);
              for(const contest of workflow.contests??[]){
                if(contest.winner)continue;
                const bases=new Set(contest.candidates.map(c=>provisioner.find(p,o,workflowId,c.id)?.baseSha));
                if(bases.delete(undefined))bases.add(await requireCleanGit(host,projectRoot));
                if(bases.size!==1)throw Error("Alternative worktrees require the same starting commit");
              }
              const needsFinal=ready.config.finalization?.workspaceId==="auto";
              if(missing.length||needsFinal){
                for(const task of missing){
                  assertStartCurrent(ready);
                  const plan=await provisioner.ensure(p,o,workflowId,task.spec.id,projectRoot,()=>assertStartCurrent(ready));
                  workspacesByTask[task.spec.id]=await resolveManagedGitWorkspace(
                    workspaces,p,plan.path);
                }
                for(const contest of workflow.contests??[]){
                  if(contest.winner)continue;
                  const bases=new Set(contest.candidates.map(c=>provisioner.find(p,o,workflowId,c.id)?.baseSha));
                  if(bases.has(undefined)||bases.size!==1)throw Error("Alternative worktree baselines differ");
                }
                let finalization=ready.config.finalization;
                if(needsFinal&&finalization){
                  assertStartCurrent(ready);
                  const plan=await provisioner.ensure(p,o,workflowId,
                    "mm-final-integration",projectRoot,()=>assertStartCurrent(ready));
                  finalization={...finalization,workspaceId:
                    await resolveManagedGitWorkspace(workspaces,p,plan.path)};
                }
                // Persist all host-validated identities before ANY Pi Session.
                assertStartCurrent(ready);
                ready=ledger.save(p,o,workflowId,{
                  ...ready.config,workspaces:workspacesByTask,
                  ...(finalization?{finalization}:{}),
                },ready.generation);
              }
            }
            const owners=new Set<string>();
            for(const task of Object.values(workflow.tasks).filter(t=>
              t.spec.kind==="implementation"&&t.spec.systemPurpose!=="final-integration")){
              const workerId=ready.config.workspaces[task.spec.id];
              if(!workerId)throw new Error("Task "+task.spec.id+" needs a linked Worktree");
              const resolved=await workspaces.resolve({projectId:p,workspaceId:workerId});
              if(resolved.project.id!==p||resolved.workspace.projectId!==p||
                resolved.workspace.id!==workerId||resolved.workspace.isMain||
                resolved.workspace.provider?.metadata?.isGitWorktree!==true)
                throw new Error("Task "+task.spec.id+" has no valid linked worktree");
              const physical=agents.registerWorkspacePath(p,workerId,resolved.workspace.path);
              if(owners.has(physical))
                throw new Error("Multiple implementation Tasks resolve to the same Worktree path");
              owners.add(physical);
              const reviewId=ready.config.reviewWorkspaces?.[task.spec.id];
              if(reviewId){
                const qc=await workspaces.resolve({projectId:p,workspaceId:reviewId});
                if(qc.project.id!==p||qc.workspace.id!==reviewId||qc.workspace.isMain||
                  qc.workspace.provider?.metadata?.isGitWorktree!==true)
                  throw new Error("QC requires an existing linked Worktree");
                agents.registerWorkspacePath(p,reviewId,qc.workspace.path);
              }
            }
            if(ready.config.finalization){
              const finalId=ready.config.finalization.workspaceId;
              if(finalId==="auto")throw new Error("Final Worktree identity remains unresolved");
              const final=await workspaces.resolve({projectId:p,workspaceId:finalId});
              if(final.project.id!==p||final.workspace.projectId!==p||
                final.workspace.id!==finalId||final.workspace.isMain||
                final.workspace.provider?.metadata?.isGitWorktree!==true||
                owners.has(agents.registerWorkspacePath(p,finalId,final.workspace.path)))
                throw new Error("Final integration requires an independent linked Worktree");
              agents.registerWorkspacePath(p,finalId,final.workspace.path);
              if(Object.values(ready.config.reviewWorkspaces??{}).includes(finalId))
                throw new Error("Final Worktree cannot share a QC Workspace");
            }
            assertStartCurrent(ready);
            await reconcileWorkflow(ready);
            requireScheduler();
            assertStartCurrent(ready);
            if(!ledger.setProgress(ready,true,
              "Autopilot running; managed Worktrees retained, PR merge gated by QC and policy"))
              throw new Error("Autopilot admission changed while starting");
            scheduleAutopilot(p,o,workflowId);
            return ledger.get(p,o,workflowId)!;
  }

  /** One per-workspace flight; the immutable request receipt is committed
   * before opening any Pi Session. Network and Git replies are never replayed
   * when the prior result is uncertain. */
  async function advanceQuick(job:QuickGoal):Promise<void>{
    const p=job.projectId,o=job.orchestraWorkspaceId;
    const current=quick.find(p,o,job.requestId);
    if(!current||current.phase==="cancelled"||current.phase==="needs_attention"||
      current.phase==="finished")return;
    if(current.phase==="running"||current.phase==="paused"){
      const config=ledger.get(p,o,current.workflowId);
      if(config?.enabled){
        if(current.phase==="paused")quick.phase(p,o,current.requestId,"running","Autopilot resumed.");
        return;
      }
      const workflow=store.get(p,o,current.workflowId);
      const completed=Object.values(workflow.tasks).every(t=>
        t.status==="integrated"||t.status==="done");
      // Standalone Studio cannot review a plan change. Once all admitted
      // work has closed, retire only the one-command receipt. The declined
      // attempt and the restart fence stay attached to the original DAG.
      if(!completed&&!plans&&config&&!config.settling&&
        !agents.hasUnsealedWorkflow(p,o,current.workflowId)&&
        declinedStep(config,permissions.list(p,o,current.workflowId,true))){
        quick.phase(p,o,current.requestId,"needs_attention",
          "Implementation declined. This DAG stays paused. Start a new goal to continue.");
        return;
      }
      quick.phase(p,o,current.requestId,completed?"finished":"paused",
        completed?"GitHub merge / DAG complete":
          "Autopilot paused: "+(config?.status??"inspect the Workflow"));
      return;
    }
    const run=agents.getRun(p,o,current.draftWorkflowId,current.runId);
    if(!run){
      if(current.phase!=="reserved")
        throw new Error("Missing reserved Sol Session; refusing a duplicate");
      const profile=current.profile.config.models.planner;
      await launchGoalProposal(p,o,current.goal,profile.provider,profile.model,
        profile.effort,current.draftWorkflowId.slice(6),true,
        current.profile.config.runtime);
      quick.phase(p,o,current.requestId,"planning",
        "Sol is building a validated Task DAG. No modifying Pi run has started.");
      return;
    }
    if(["reserved","created","connected","configured","uncertain","blocked","failed"].includes(run.phase))
      throw new Error("Sol Session requires reconciliation ("+run.phase+"); no repeated prompt");
    if(run.phase==="running"){
      if(current.phase==="reserved")
        quick.phase(p,o,current.requestId,"planning","Sol is planning in its original Pi Session.");
      if(run.sessionId&&isDurableSession(run.sessionId)){
        await durable.reconnect(run,await durablePath(run),"workflow_plan");
        return;
      }
      if(run.sessionId&&!live.get(bridgeKey(run))?.connected){
        const connected=await connect(run);
        const receipt=await connected.send({type:"inspect",requestId:randomUUID()},7000);
        const outcome=classifyRecoveredRun(run.runId,receipt);
        if(outcome==="uncertain")throw new Error("Sol result uncertain; no prompt replay");
        if(outcome==="settled"||outcome==="aborted"){
          agents.record(run,{kind:"agent_settled",sequence:1,at:Date.now(),
            text:outcome==="aborted"?"Agent interrupted":"Agent settled"});
          notifyRun(agents.get(p,o,run.sessionId));
        }
      }
      return;
    }
    if(current.phase==="reserved"||current.phase==="planning"){
      // A late settlement can look successful after Stop. Apply the same
      // durable completion and abort checks as manual proposal acceptance.
      if(run.abortRequested||run.latestKind==="agent_settled"&&run.latestText==="Agent interrupted")
        throw new Error("Sol planning was interrupted; never auto-accept");
      if(isDurableSession(run.sessionId))durable.assertProvedCompleted(run);
      if(!ledger.report(run)&&run.phase==="settled")
        await replaySettledReport(run);
      const report=ledger.report(run);
      if(!report||report.kind!=="workflow_plan")
        throw new Error("Sol ended without a valid structured DAG report");
      if(quick.find(p,o,current.requestId)?.phase==="cancelled")return;
      // Ignore model-authored permissions; freeze the operator's reviewed
      // policy and assign a deterministic, collision-resistant Workflow ID.
      const proposed={...report.definition,id:current.workflowId,
        permissions:current.profile.permissions};
      const def=current.profile.config.convergenceMode==="linearized"?
        linearizeImplementationDag(proposed):proposed;
      validateExecutionPlan(newWorkflow(def,new Date().toISOString()),current.profile.config);
      createWorkflow(p,o,def); // Idempotent if we crashed after the DB commit.
      if(run.phase==="settled"){
        const evidence=ledger.sealEvidence(run,"one-command-proposal",
          ("Automatic DAG "+current.workflowId+" ("+def.tasks.length+
            " Tasks): "+report.summary).slice(0,3500));
        const sealed=agents.seal(p,o,run.sessionId!,evidence.ref);
        notifyRun(sealed);
      }
      if(!ledger.get(p,o,current.workflowId))
        ledger.save(p,o,current.workflowId,current.profile.config);
      quick.phase(p,o,current.requestId,"starting",
        "DAG validated and saved. Preparing isolated Worktrees and starting Autopilot.");
      return;
    }
    if(current.phase==="starting"){
      const state=ledger.get(p,o,current.workflowId);
      if(state?.enabled){
        quick.phase(p,o,current.requestId,"running","Autopilot is running.");
        return;
      }
      if(!state)throw new Error("Saved Workflow configuration is missing");
      // The profile snapshot may be used only for this exact Workflow; no
      // reconfiguration from the mutable project profile during execution.
      const resolved=await workspaces.resolve({projectId:p,workspaceId:o});
      if(!resolved||resolved.project.id!==p||resolved.workspace.id!==o)
        throw new Error("Original project/workspace authority changed");
      if(quick.find(p,o,current.requestId)?.phase!=="starting")return;
      await startConfiguredAutopilot(p,o,current.workflowId,resolved.project.path);
      if(quick.find(p,o,current.requestId)?.phase!=="cancelled")
        quick.phase(p,o,current.requestId,"running",
          "Autopilot started. Follow the DAG and Journal for QC and PR status.");
    }
  }
  function scheduleQuick(job:QuickGoal):void{
    if(host.lifetimeSignal.aborted||!automationReady)return;
    const key=JSON.stringify([job.projectId,job.orchestraWorkspaceId,job.requestId]);
    if(quickFlights.has(key))return;
    const flight=advanceQuick(job).catch(error=>{
      const current=quick.find(job.projectId,job.orchestraWorkspaceId,job.requestId);
      // A failed status read cannot establish that a running goal is safe
      // to retire. Keep the slot and let the next scheduler poll retry.
      if(current?.phase==="running"||current?.phase==="paused"){
        host.logger.error("One-command status check failed; keeping the current reservation");
        return;
      }
      if(current&&current.phase!=="cancelled"&&current.phase!=="needs_attention"){
        quick.phase(job.projectId,job.orchestraWorkspaceId,job.requestId,
          "needs_attention","Paused safely: "+String(error).slice(0,610));
      }
    });
    quickFlights.set(key,flight);
    void flight.finally(()=>{if(quickFlights.get(key)===flight)quickFlights.delete(key);})
      .catch(()=>{});
  }

  return {
    start(){
      bootstrap=restoreEnabledAutopilots().then(async()=>{
        await restoreStalledReviews();
        await reports?.restore();
        if(host.lifetimeSignal.aborted)return;
        // Validate persisted configuration before enabling a background timer.
        const enabled=ledger.listEnabled(true);
        automationReady=true;
        if(localJournal)for(const cfg of ledger.listMaintenanceCandidates())
          scheduleLocalMaintenance(cfg.projectId,cfg.orchestraWorkspaceId,cfg.workflowId);
        automationTimer=setInterval(()=>{
          if(host.lifetimeSignal.aborted)return;
          try{
            void reports?.retry().catch(()=>host.logger.error("Workflow report retry deferred"));
            for(const cfg of ledger.listEnabled(true))
              scheduleAutopilot(cfg.projectId,cfg.orchestraWorkspaceId,cfg.workflowId);
            for(const job of quick.pending())scheduleQuick(job);
          }catch(error){
            automationReady=false;
            if(automationTimer)clearInterval(automationTimer);
            host.logger.error("Autopilot scheduler suspended after ledger failure",
              {message:String(error).slice(0,500)});
          }
        },1500);
        automationTimer.unref();
        for(const cfg of enabled)scheduleAutopilot(
          cfg.projectId,cfg.orchestraWorkspaceId,cfg.workflowId);
        for(const job of quick.pending())scheduleQuick(job);
      }).catch(error=>{
        automationReady=false;
        if(automationTimer)clearInterval(automationTimer);
        host.logger.error("Autopilot restore failed; scheduler not started",
          {message:String(error).slice(0,500)});
      });
    },
    request:async function dispatch(ctx:ControlRequest):Promise<JsonValue>{
        ctx.signal.throwIfAborted();host.lifetimeSignal.throwIfAborted();
        const p=ctx.project.id,o=ctx.workspace.id;
        switch(ctx.operation){
          case "list":return j(store.list(p,o));
          case "get":return j(store.get(p,o,id(ctx.input)));
          case "create":return j(createWorkflow(p,o,ctx.input));
          case "auto.report.ids":
          case "auto.report.summaries":{
            if(!reports?.owns(p,o))throw Error("No reporting authority for this workspace");
            await bootstrap;
            if(ctx.operation==="auto.report.ids")return j(store.recentIds(p,o));
            const recent=store.planningSummaries(p,o);
            const status=ledger.planningStatus(p,o,recent.map(r=>r.id));
            const pending=permissions.pendingCounts(p,o,new Map(recent.map(r=>[r.id,r.revision])));
            return j(recent.map(({id,title})=>({id,title,enabled:status.get(id)?.enabled,status:status.get(id)?.status,pending:pending.get(id)??0})));
          }
          case "auto.report.archives":
          case "auto.report.archive":{
            if(!reports?.owns(p,o)||!autopilot||!plans)throw Error("Workspace reporting required");
            await bootstrap;
            const input=object(ctx.input);
            if(ctx.operation==="auto.report.archives")return j(reports.archives(input.channel,input.before));
            const w=id(input.workflowId),record=ledger.get(p,o,w);
            if(!record)throw Error("Missing archive target");
            const key=JSON.stringify([p,o,w]),router=reports;
            return j(await autopilot.withAdmissionLock(record,()=>router.archive(input,()=>{
              ctx.signal.throwIfAborted();host.lifetimeSignal.throwIfAborted();
              ledger.assertCurrent(record,false);
              const current=ledger.get(p,o,w)!;
              if(current.enabled||current.settling||current.config.runtime!=="durable"||
                current.config.publication||current.config.finalization?.autoMerge||
                stopRecord(current.status).reason==="reconcile"||startFlights.has(key)||recoveryFlights.has(key)||
                supervisor.busy(current)||plans!.consulting(current)||agents.hasUnsealedWorkflow(p,o,w)||
                permissions.hasPending(p,o,w)||publisher.hasIncomplete(p,o,w)||
                durable.hasUnconfirmedRetirement(p,o,w)||worktreeRetention?.hasUnconfirmed(p,o,w)||
                ["running","uncertain"].includes(maintenanceStatus(p,o,w).phase))
                throw Error("Wait for all work and pending decisions to settle");
              return store.get(p,o,w);
            })));
          }
          case "auto.report.answer":
          case "auto.report.inspect":
          case "auto.report.state":{
            if(!reports?.owns(p,o))throw Error("No reporting authority for this workspace");
            const input=object(ctx.input),w=id(input.workflowId);
            await bootstrap;
            if(ctx.operation==="auto.report.answer"){
              return j(await reports.answer({workflowId:w,id:id(input.id),choice:id(input.choice),
                conversationId:id(input.conversationId),answer:input.answer,
                revision:typeof input.revision==="number"?input.revision:NaN,
                generation:typeof input.generation==="number"?input.generation:NaN,
              },async(post,choice)=>{
                if(choice==="retire-check"){
                  const current=await pendingCheck(p,o,w,post.revision,post.generation);
                  if(!current || "available" in current || ledger.retirement(current.b) ||
                     post.kind!=="recovery" || !isDeepStrictEqual(current.target,post.interruption) ||
                     post.taskId!==current.b.taskId || post.runId!==current.b.runId)
                    throw Error("Interrupted job changed. Review the original check.");
                  current.recheck();
                  const {taskId,runId,...target}=current.target;
                  // This human decision cannot release the interlock by itself.
                  // A separate Start revalidates it and the original job.
                  ledger.recordQuality(current.b,"project-retire-owner-v1",
                    JSON.stringify({state:"retired",...target,decision:post.id}));
                  return;
                }
                if(choice==="clarify"&&post.inputId&&post.runId){
                  const b=agents.getRun(p,o,w,post.runId);
                  if(!b||b.taskId!==post.taskId||store.get(p,o,w).revision!==post.revision||
                    ledger.get(p,o,w)?.generation!==post.generation||typeof input.answer!=="string")
                    throw Error("Stale clarification");
                  durable.answer(b,post.inputId,input.answer);
                  scheduleAutopilot(p,o,w);
                  return;
                }
                const command=reportCommand(w,post,choice);
                await dispatch({...ctx,operation:command.operation,input:j(command.input)});
              }));
            }
            if(ctx.operation==="auto.report.inspect")await reports.refresh(w);
            else await reports.settled(w);
            const workflow=store.get(p,o,w),cfg=ledger.get(p,o,w);
            const delivered=reports.acknowledged(w);
            const shared=cfg && delivered && localControl(cfg,workflow);
            const siblings=shared && siblingStart(cfg,workflow,
              agents.listWorkflow(p,o,w,"all").filter(b=>b.phase!=="sealed"),
              b=>currentInputRun(workflow,b) && !!durable.waiting(b) && durable.queued(b));
            return j({workflow,delivered,...(shared && {localControl:siblings?"siblings":"yolo"}),auto:cfg?supervisor.status(cfg,workflow):undefined,
              approvals:permissions.list(p,o,w,true,agents)});
          }
          case "auto.plan.info":
          case "auto.plan.preview":
          case "auto.plan.suggest":
          case "auto.plan.apply":{
            if(!plans)throw Error("Workspace Studio only");
            const input=object(ctx.input);
            ledger.assertMutable(p,o,id(input.workflowId));
            const result=await plans.execute(ctx.operation,p,o,id(input.workflowId),ctx.project.path,input);
            if(ctx.operation==="auto.plan.apply")reportChange(p,o,id(input.workflowId));
            return j(result);
          }
          case "act":{
            const input=object(ctx.input),workflowId=id(input.workflowId);
            ledger.assertMutable(p,o,workflowId);
            if(input.expectedGeneration!==undefined&&input.expectedGeneration!==ledger.get(p,o,workflowId)?.generation)
              throw Error("Scheduling changed. Review the latest Home question.");
            const action=object(input.action) as unknown as WorkflowAction;
            if(["claim_rebuild","stage_rebuild","revise_future","compare_future","adopt_future","cancel_comparison"].includes(action.type))
              throw Error("Use the reviewed Studio plan operation");
            const schedule=ledger.get(p,o,workflowId);
            const running=schedule?.enabled===true;
            const automatedRuns=agents.hasAutomatedRun(p,o,workflowId);
            if((running||automatedRuns||store.get(p,o,workflowId).definition.tasks.some(t=>t.verification))&&
              !["request_intervention","cancel_amendment","resume_after_diagnosis","extend_qc_budget","resolve_cascade","decide_rebuild"].includes(action.type))
              throw new WorkflowError("autopilot_owns_transition",
                "Autopilot owns real Task/QC transitions; simulation commands cannot overwrite its history");
            if ((action.type === "request_intervention" || action.type === "arm_diagnosis") &&
                ledger.get(p,o,workflowId)?.config.finalization &&
                !store.wasApplied(p,o,workflowId,id(input.commandId))) {
              const incoming = action.type === "arm_diagnosis" && Array.isArray(action.agents)
                ? action.agents.length + 1 : 5;
              assertFinalizationCapacity(store.get(p,o,workflowId), incoming);
            }
            if(action.type==="decide_rebuild"&&(!schedule||input.expectedGeneration!==schedule.generation||
              (action.approve&&ledger.attemptPolicy(p,o,workflowId,action.taskId).implementer)))
              throw Error("Refresh the task and clear any pending writer override before approving a rebuild");
            if((action.type==="decide_rebuild"||action.type==="extend_qc_budget"||action.type==="resolve_cascade")&&(running||agents.hasUnsealedAutomatedRun(p,o,workflowId)))
              throw new Error("Pause and reconcile unsealed Runs before extending a QC budget");
            if(!Number.isSafeInteger(input.expectedRevision))throw new WorkflowError("invalid_revision","Expected revision required");
            const next=store.act(p,o,workflowId,input.expectedRevision as number,
              id(input.commandId),action,undefined,schedule?.config.maxAttempts);
            reportChange(p,o,workflowId);
            if(running)scheduleAutopilot(p,o,workflowId);
            return j(next);
          }


          case "auto.quick.status":{
            const input=ctx.input==null?{}:object(ctx.input);
            const recent=quick.list(p,o);
            if(input.requestId!==undefined&&!recent.some(g=>g.requestId===input.requestId)){
              const exact=quick.find(p,o,id(input.requestId));
              if(exact)recent.push(exact);
            }
            const goals=recent.map(goal=>{
              if(goal.phase!=="running"&&goal.phase!=="paused")return goal;
              const current=ledger.get(p,o,goal.workflowId);
              return {...goal,message:current?.status??goal.message};
            });
            const profile=quick.profile(p,o);
            return j({profile,profileVersion:profile && quickProfileVersion(profile),goals});
          }
          case "auto.quick.configure":{
            const edit=quickSettingsEdit(ctx.input);
            // No await between checking the owner's base and storing the edit.
            // Direct host callers may omit the version. Studio always binds it.
            if(edit.expectedProfileVersion!==undefined){
              const current=quick.profile(p,o);
              if(edit.expectedProfileVersion!==(current && quickProfileVersion(current)))
                throw Error("Settings changed. Review the saved profile before editing again.");
            }
            const profile=quick.saveProfile(p,o,edit.profile);
            return j({profile,profileVersion:quickProfileVersion(profile),goals:quick.list(p,o)});
          }
          case "auto.quick.start":{
            const input=object(ctx.input),requestId=id(input.requestId);
            // Retrying the exact accepted request is idempotent; starting a
            // different DAG while the same workspace runs another Autopilot
            // would race source Git/remote publication and is not allowed.
            const existing=quick.find(p,o,requestId);
            if(!existing&&ledger.listEnabled().some(record=>
              record.projectId===p&&record.orchestraWorkspaceId===o))
              throw new Error("Another Autopilot is running in this project Workspace; pause or complete it first");
            const goal=quick.begin(p,o,input.goal,requestId,input.expectedProfileVersion);
            // Replays only return the validated receipt. Startup and the
            // scheduler already advance outstanding reservations.
            if(!existing)scheduleQuick(goal);
            return j(goal);
          }
          case "auto.quick.cancel":{
            const input=object(ctx.input);
            const requestId=id(input.requestId);
            const pending=quick.find(p,o,requestId);
            if(pending?.phase==="starting"){
              if(agents.hasAutomatedRun(p,o,pending.workflowId))
                throw new Error("Code admission has begun; pause the Workflow instead");
              if(ledger.get(p,o,pending.workflowId))
                ledger.setStatus(p,o,pending.workflowId,false,"One-command Start cancelled by operator");
            }
            const goal=quick.cancel(p,o,requestId);
            return j(goal);
          }
          case "auto.propose":{
            const input=object(ctx.input),goal=nonempty(input.goal,4000);
            if(goal.includes("\0"))throw new Error("Invalid goal input");
            const provider=nonempty(input.provider,120),model=nonempty(input.model,160);
            const effort=input.effort===undefined?undefined:nonempty(input.effort,32);
            const runtime=input.runtime===undefined?"durable":input.runtime;
            if(runtime!=="durable"&&runtime!=="pi-web")
              throw new Error("Invalid goal runtime");
            const requestId=proposalRequestId(input);
            if(requestId)return j({requestId,...await manualProposal(p,o,requestId,
              goal,provider,model,effort,runtime)});
            const token=randomUUID().replace(/-/g,"").slice(0,16);
            return j(await launchGoalProposal(p,o,goal,provider,model,effort,
              token,false,runtime));
          }
          case "auto.proposal":{
            const {draftWorkflowId,runId,requestId}=proposalTarget(ctx.input);
            let binding=agents.getRun(p,o,draftWorkflowId,runId);
            if(!binding||binding.taskId!=="goal"||!binding.requestId.startsWith("auto:goal:"))
              throw new Error("Goal proposal Run not found");
            let notice="";
            if(binding.phase==="running"&&binding.sessionId){
              try{
                if(isDurableSession(binding.sessionId)){
                  // Goal proposals are Durable Conversations by default, not
                  // host-native Pi Sessions. Reconnect to their own SQLite
                  // Harness; never pass a durable:<hash> to session-events.
                  const outcome=await durable.reconnect(binding,
                    await durablePath(binding),"workflow_plan");
                  if(outcome==="settled"){
                    agents.record(binding,{kind:"agent_settled",sequence:1,
                      at:Date.now(),text:"Agent settled"});
                    binding=agents.get(p,o,binding.sessionId);
                    notifyRun(binding);
                  }
                }else{
                  const bridge=await connect(binding);
                  const receipt=await bridge.send({type:"inspect",requestId:randomUUID()},7000);
                  const outcome=classifyRecoveredRun(runId,receipt);
                  if(outcome==="settled"||outcome==="aborted"){
                    agents.record(binding,{kind:"agent_settled",sequence:1,at:Date.now(),
                      text:outcome==="aborted"?"Agent interrupted":"Agent settled"});
                    binding=agents.get(p,o,binding.sessionId);
                    notifyRun(binding);
                  }else if(outcome==="uncertain")
                    notice="Planner Session state could not be proved; no automatic replay";
                }
              }catch(error){notice="Proposal inspection unavailable: "+String(error).slice(0,250);}
            }
            if(binding.phase==="settled"&&!ledger.report(binding)){
              try{await replaySettledReport(binding);}
              catch(error){notice=String(error).slice(0,280);}
            }
            const report=ledger.report(binding);
            let provedCompleted=!isDurableSession(binding.sessionId);
            if(!provedCompleted){
              try{durable.assertProvedCompleted(binding);provedCompleted=true;}
              catch{/* A provisional report must never become an accepted proposal. */}
            }
            return j({phase:binding.phase,runId,draftWorkflowId,...(requestId?{requestId}:{}),
              proposal:report?.kind==="workflow_plan"?report.definition:null,
              summary:report?.kind==="workflow_plan"?report.summary:null,
              canAccept:provedCompleted&&binding.abortRequested!==1&&
                !!report&&report.kind==="workflow_plan"&&
                ["settled","sealed"].includes(binding.phase)&&
                !(binding.latestKind==="agent_settled"&&binding.latestText==="Agent interrupted"),
              ...(notice?{notice}:{})});
          }
          case "auto.acceptProposal":{
            const {draftWorkflowId,runId}=proposalTarget(ctx.input,true);
            const binding=agents.getRun(p,o,draftWorkflowId,runId);
            if(!binding||binding.taskId!=="goal"||!binding.requestId.startsWith("auto:goal:")||
              (binding.phase!=="settled"&&binding.phase!=="sealed")||
              (binding.latestKind==="agent_settled"&&binding.latestText==="Agent interrupted"))
              throw new Error("A completed, registered Sol proposal is required");
            if(isDurableSession(binding.sessionId))durable.assertProvedCompleted(binding);
            if(binding.abortRequested===1)
              throw new Error("Interrupted proposal cannot be accepted");
            if(binding.phase==="settled"&&!ledger.report(binding))
              await replaySettledReport(binding);
            const report=ledger.report(binding);
            if(!report||report.kind!=="workflow_plan")
              throw new Error("Sol did not submit a valid typed Workflow proposal");
            const created=createWorkflow(p,o,report.definition);
            if(binding.phase==="settled"){
              const evidence=ledger.sealEvidence(binding,"workflow-proposal",
                ("Approved "+created.definition.id+" ("+created.definition.tasks.length+
                  " Tasks): "+report.summary).slice(0,3500));
              const sealed=agents.seal(p,o,binding.sessionId!,evidence.ref);
              notifyRun(sealed);
            }
            return j(created);
          }
          case "auto.permissions":{
            const input=object(ctx.input),workflowId=id(input.workflowId);
            if(input.timeline===true){
              const scope={projectId:p,orchestraWorkspaceId:o,workflowId};
              return j({errors:agents.timeline(p,o,workflowId),approvals:permissions.timeline(p,o,workflowId),reviews:ledger.recovery.timeline(scope),
                owner:reports?.owns(p,o)?reports.timeline(workflowId):[]});
            }
            if(input.incidents){
              const {taskId,before}=object(input.incidents);
              if(typeof before!=="number"||!Number.isSafeInteger(before)||before<1)throw Error("Invalid history position");
              return j(agents.incidents(p,o,workflowId,id(taskId),before));
            }
            if(input.notices){
              const {errors,requests,check}=object(input.notices);
              if(typeof errors!=="number"||typeof requests!=="number"||![errors,requests].every(n=>Number.isSafeInteger(n)&&n>=0)||typeof check!=="string")throw Error("Invalid notice position");
              const origin=agents.noticeOrigin();
              if(check==="start")return j({origin,pending:false,approvals:[],errors:[],start:{
                errors:agents.errorPosition(p,o,workflowId),requests:permissions.requestPosition(p,o,workflowId)}});
              const page=permissions.notices(p,o,workflowId,requests,check.startsWith("a:")?check.slice(2):"");
              if(check)return j({origin,pending:page.pending,approvals:[],errors:[]});
              return j({origin,...page,errors:agents.notices(p,o,workflowId,errors)});
            }
            const approvals=permissions.list(p,o,workflowId,true,agents);
            const declined=declinedStep(ledger.get(p,o,workflowId)??undefined,approvals);
            return j({approvals,...(declined?{declinedStep:declined}:{}),
              publication:publisher.list(p,o,workflowId),
              convergence:convergence.list(p,o,workflowId)});
          }
          case "auto.permission.decide":{
            const input=object(ctx.input),approvalId=id(input.approvalId);
            if(input.decision!=="approved"&&input.decision!=="rejected")
              throw new Error("Approval decision must be approved or rejected");
            if(input.expectedGeneration!==undefined&&
              (ledger.get(p,o,id(input.workflowId))?.generation!==input.expectedGeneration||
               store.get(p,o,id(input.workflowId)).revision!==input.expectedRevision))
              throw Error("Workflow changed. Review the latest Home question.");
            ledger.assertMutable(p,o,id(input.workflowId));
            const approved=permissions.decide(p,o,approvalId,input.decision,id(input.workflowId));
            reportChange(p,o,approved.workflowId);
            scheduleAutopilot(p,o,approved.workflowId);
            return j(approved);
          }
          case "auto.adr.latest":{
            const input=object(ctx.input),workflowId=id(input.workflowId);
            store.get(p,o,workflowId);
            return j(adr.latest(p,o,workflowId));
          }
          case "auto.adr.preview":{
            const input=object(ctx.input),workflowId=id(input.workflowId);
            return j(await adr.preview(p,o,workflowId,
              id(input.targetWorkspaceId),input.fields));
          }
          case "auto.adr.inspect":{
            const input=object(ctx.input);
            return j(adr.inspect(p,o,id(input.draftId)));
          }
          case "auto.adr.stage":{
            const input=object(ctx.input);
            return j(await adr.stage(p,o,id(input.draftId)));
          }
          case "auto.screenshot.list":{
            const input=object(ctx.input),workflowId=id(input.workflowId);
            store.get(p,o,workflowId);
            return j(screenshots.list(p,o,workflowId));
          }
          case "auto.screenshot.capture":{
            const input=object(ctx.input),workflowId=id(input.workflowId),runId=id(input.runId);
            const relativePath=nonempty(input.relativePath,180);
            return j(await screenshots.capture(p,o,workflowId,runId,relativePath));
          }
          case "auto.screenshot.preview":{
            const input=object(ctx.input),workflowId=id(input.workflowId);
            return j(screenshots.preview(p,o,workflowId,id(input.artifactId)));
          }
          case "auto.journal.local.import":{
            if(!localJournal)throw new Error("Local-owner Journal is not enabled");
            const i=object(ctx.input);
            return j(localJournal.importImage(p,o,{workflowId:id(i.workflowId),runId:id(i.runId),sourceSha:nonempty(i.sourceSha,64),
              requestId:id(i.requestId),label:nonempty(i.label,180),base64:nonempty(i.base64,LOCAL_IMAGE_MAX_BASE64)}));
          }
          case "auto.journal.local.read":{
            if(!localJournal)throw new Error("Local-owner Journal is not enabled");
            return j(localJournal.artifacts.read(p,o,id(object(ctx.input).artifactId)));
          }
          case "auto.journal.local.pin":{
            if(!localJournal)throw new Error("Local-owner Journal is not enabled");
            const i=object(ctx.input);if(typeof i.pinned!=="boolean")throw new Error("Explicit pin decision required");
            return j(localJournal.artifacts.pin(p,o,id(i.artifactId),i.pinned));
          }
          case "auto.journal.adr.link":{
            if(!localJournal)throw new Error("Local-owner Journal is not enabled");
            const i=object(ctx.input);return j(await localJournal.link(p,o,{workflowId:id(i.workflowId),workspaceId:id(i.workspaceId),path:nonempty(i.path,180)}));
          }
          case "auto.maintenance.preview":{
            if(!localJournal||!worktreeRetention)throw new Error("Local-owner maintenance is not enabled");
            const i=object(ctx.input),w=id(i.workflowId);store.get(p,o,w);
            return j({artifacts:localJournal.artifacts.preview(p,o),worktrees:worktreeRetention.list(p,o,w),
              status:maintenanceStatus(p,o,w)});
          }
          case "auto.maintenance.run":{
            const i=object(ctx.input);ctx.signal.throwIfAborted();
            return j(maintainLocal(p,o,id(i.workflowId),id(i.requestId)));
          }
          case "auto.maintenance.status":{
            if(!maintenance)throw new Error("Local-owner maintenance is not enabled");
            return j(maintenance.get(p,o,id(object(ctx.input).operationId)));
          }
          case "auto.worktree.retire.preview":{
            if(!worktreeRetention)throw new Error("Local-owner maintenance is not enabled");
            const i=object(ctx.input);return j(await worktreeRetention.preview(p,o,id(i.workflowId),id(i.taskId)));
          }
          case "auto.worktree.retire.confirm":{
            if(!worktreeRetention||!maintenance)throw new Error("Local-owner maintenance is not enabled");
            const previewId=id(object(ctx.input).previewId),preview=worktreeRetention.get(p,o,previewId);
            ctx.signal.throwIfAborted();
            return j(maintenance.admit(p,o,preview.workflowId,"retire:"+previewId,"retire",{previewId},async check=>{
              await worktreeRetention.confirm(p,o,previewId,check);
            }));
          }
          case "auto.journal":{
            const input=object(ctx.input),workflowId=id(input.workflowId);
            const current=store.get(p,o,workflowId);
            const journal=buildJournal(current,agents.listWorkflow(p,o,workflowId),ledger,screenshots.list(p,o,workflowId));
            return j({...journal,...(localJournal?{local:{artifacts:localJournal.artifacts.list(p,o,workflowId),
              adrLinks:localJournal.links(p,o,workflowId),usage:localJournal.artifacts.usage(),
              retirements:worktreeRetention!.list(p,o,workflowId),
              status:maintenanceStatus(p,o,workflowId)}}:{})});
          }
          case "auto.retention.preview":{
            const input=ctx.input===null?{}:object(ctx.input);
            const days=input.days===undefined?30:input.days;
            if(typeof days!=="number"||!Number.isSafeInteger(days))
              throw new Error("Retention days must be an integer");
            return j(retention.preview(p,o,days));
          }
          case "auto.retention.confirm":{
            const input=object(ctx.input);
            return j(retention.confirm(p,o,id(input.previewId)));
          }
          case "auto.worktree.status":{
            const input=object(ctx.input);
            return j(provisioner.find(p,o,id(input.workflowId),id(input.taskId)));
          }
          case "auto.worktree.preview":{
            const input=object(ctx.input),workflowId=id(input.workflowId),taskId=id(input.taskId);
            const resolved=await workspaces.resolve({projectId:p,workspaceId:o});
            if(resolved.project.id!==p||resolved.workspace.id!==o||
              resolved.workspace.projectId!==p)
              throw new Error("Orchestra Workspace authority changed");
            return j(await provisioner.preview(p,o,workflowId,taskId,ctx.project.path));
          }
          case "auto.worktree.create":{
            const input=object(ctx.input);
            return j(await provisioner.create(p,o,id(input.planId),ctx.project.path));
          }
          case "auto.worktree.inspect":{
            const input=object(ctx.input);
            return j(await provisioner.inspect(p,o,id(input.planId)));
          }
          case "auto.integration.preview":{
            const input=object(ctx.input),workflowId=id(input.workflowId);
            if(ledger.get(p,o,workflowId)?.enabled)
              throw new Error("Pause Autopilot before confirming external Git integration");
            return j(await integration.preview(p,o,workflowId,
              id(input.taskId),id(input.targetWorkspaceId)));
          }
          case "auto.integration.confirm":{
            const input=object(ctx.input),previewId=id(input.previewId);
            // Revalidation of the exact Task revision, QC evidence and external
            // target commit is performed inside the verifier before CAS.
            return j(await integration.confirm(p,o,previewId));
          }
          case "auto.status":{
            const input=object(ctx.input),workflowId=id(input.workflowId);
            const graph=store.get(p,o,workflowId),record=ledger.get(p,o,workflowId);
            return j(record?supervisor.status(record,graph):null);
          }
          case "auto.configure":{
            const input=object(ctx.input),workflowId=id(input.workflowId);
            ledger.assertMutable(p,o,workflowId);
            const workflow=store.get(p,o,workflowId);
            const config=parseAutopilotConfig(input.config);
            const current=ledger.get(p,o,workflowId);
            if(input.expectedGeneration!==undefined&&input.expectedGeneration!==(current?.generation??null))
              throw Error("Settings changed. Review the saved workflow before editing again.");
            if(current?.enabled)throw new Error("Pause Autopilot before changing its configuration");
            const active=agents.hasUnsealedAutomatedRun(p,o,workflowId);
            if(active)throw new Error("Cannot reconfigure while an automated Pi Run is unsealed");
            const missing=Object.values(workflow.tasks).filter(t=>
              t.spec.kind==="implementation"&&t.spec.systemPurpose!=="final-integration"&&
              !config.workspaces[t.spec.id]).map(t=>t.spec.id);
            if(missing.length&&!config.managedWorktrees)
              throw new WorkflowError("missing_worktrees",
                "Configure a linked Worktree per Task or opt into managedWorktrees: "+missing.join(", "));
            requireLanes(workflow.definition);
            validateExecutionPlan(workflow,config);
            if(reports?.owns(p,o))reports.bind(workflowId);
            const configured=ledger.save(p,o,workflowId,config,current?.generation);
            reportChange(p,o,workflowId);
            return j(configured);
          }
          case "auto.recover.unstarted":{
            const input=object(ctx.input),binding=registered(ctx,id(input.sessionId));
            const reason=nonempty(input.reason,1000),workflowId=binding.workflowId;
            const config=ledger.get(p,o,workflowId);
            if(!config||config.enabled)throw new Error("Pause Autopilot before inspecting an unstarted Run");
            requireLanes(store.get(p,o,workflowId).definition);
            const key=JSON.stringify([p,o,workflowId]);
            if(recoveryFlights.has(key)||startFlights.has(key))throw new Error("Workflow admission/recovery is already in progress");
            const job=ledger.launchFor(binding);
            ledger.setStatus(p,o,workflowId,false,"Operator requested zero-input Run recovery: "+reason.slice(0,700));
            const paused=ledger.get(p,o,workflowId)!;
            const flight=(async()=>{
              try{
                await executor.resumeUnstarted(binding,job,()=>ledger.assertCurrent(paused,false));
                ledger.assertCurrent(paused,false);
                if(!ledger.setProgress(paused,true,"Original Run resumed after verified zero-input inspection"))
                  throw new Error("Operator control changed during recovery");
                scheduleAutopilot(p,o,workflowId);
              }catch(error){
                ledger.setProgress(paused,false,"Recovery paused safely: "+String(error).slice(0,800));
                throw error;
              }
            })();
            recoveryFlights.set(key,flight);
            try{await flight;}finally{if(recoveryFlights.get(key)===flight)recoveryFlights.delete(key);}
            return j(agents.get(p,o,binding.sessionId!));
          }
          case "auto.start":{
            const input=object(ctx.input),workflowId=id(input.workflowId);
            if(input.expectedGeneration!==undefined&&input.expectedGeneration!==ledger.get(p,o,workflowId)?.generation)
              throw Error("Autopilot generation changed. Refresh before starting.");
            if(input.expectedRevision!==undefined&&store.get(p,o,workflowId).revision!==input.expectedRevision)
              throw Error("Workflow changed. Review the latest Home question.");
            try{
              return j(await startConfiguredAutopilot(p,o,workflowId,ctx.project.path));
            }finally{
              // Provisioning may have saved a new generation before failing.
              reportChange(p,o,workflowId);
            }
          }
          case "auto.pause":{
            const input=object(ctx.input),workflowId=id(input.workflowId);
            store.get(p,o,workflowId);
            if(input.expectedGeneration!==undefined&&input.expectedGeneration!==ledger.get(p,o,workflowId)?.generation)
              throw Error("Autopilot generation changed. Refresh before pausing.");
            ledger.setStatus(p,o,workflowId,false,"Paused by operator. Running Pi Sessions are not aborted.");
            const paused=ledger.get(p,o,workflowId)!;
            try{await publisher.cancelScheduled(paused);}catch(error){
              ledger.setProgress(paused,false,"Paused locally; legacy GitHub cancellation needs attention: "+String(error).slice(0,700));
            }
            reportChange(p,o,workflowId);
            return j(ledger.get(p,o,workflowId));
          }
          case "agents.list":{
            const input=ctx.input===null?{}:object(ctx.input);
            const view=input.view==="history"?"history":input.view==="all"?"all":"active";
            const reporting=reports?.owns(p,o);
            const listed=input.view==="studio"&&reporting
              ? agents.studioRuns(p,o) : agents.list(p,o,view);
            return j(listed.map(b=>{
              const isDurable=isDurableSession(b.sessionId);
              const inputState=reporting&&isDurable&&!durable.reviewingInput(b)?durable.inputState(b):undefined;
              const connected=Boolean(b.sessionId&&
                (isDurable?durable.connected(b.sessionId):live.get(bridgeKey(b))?.connected));
              return {...b,connected,...(inputState?{inputState}:{})};
            }));
          }
          case "agents.history":{
            const input=object(ctx.input);
            return j(agents.activities(p,o,id(input.sessionId)));
          }
          case "agents.create":{
            const input=object(ctx.input);
            // Validate model configuration before reserving the immutable run ID.
            const provider=nonempty(input.provider,120),model=nonempty(input.model);
            const effort=input.effort===undefined?undefined:nonempty(input.effort,32);
            const run=await reservation(ctx,input);
            ledger.assertMutable(p,o,run.workflowId);
            const existing=agents.getRun(p,o,run.workflowId,run.runId);
            if(existing){
              if(existing.requestId!==run.requestId)throw new Error("Run already reserved for another command");
              return j({...existing,note:"Existing run returned. No second Pi Session created."});
            }
            notifyRun(agents.reserve(run));
            if(!sessions)throw new Error("Native Pi sessions are unavailable");
            // If create times out, keep the reservation. Manual reconciliation is
            // needed; an unknown result is never retried as a new Pi session.
            const created=await sessions.create({projectId:p,workspaceId:run.workspaceId});
            let binding=agents.assign(run,created.sessionId);
            notifyRun(binding);
            const checked=await probe(binding);
            binding=agents.get(p,o,created.sessionId);
            if(checked.status!=="ok"){
              return j({...binding,notice:"Pi companion did not acknowledge probe. Reconcile session; do not respawn."});
            }
            const manualTask=store.get(p,o,run.workflowId).tasks[run.taskId];
            if(!manualTask)throw new Error("Manual Run Task disappeared");
            const receipt=await checked.bridge.send({
              type:"configure",requestId:randomUUID(),provider,model,...(effort?{effort}:{}),
              job:{runId:run.runId,
                kind:run.seat==="qc"&&manualTask.spec.kind==="implementation"?
                  "qc":manualTask.spec.kind},
              sessionName:sessionDisplayName("MM",run.seat,run.taskId,run.runId),
            });
            binding=agents.update(binding,receipt.status==="ok"?"configured":
              receipt.status==="uncertain"?"uncertain":"blocked",
              receipt.status==="ok"?{provider,model,...(effort?{effort}:{})}:undefined);
            notifyRun(binding);
            return j({...binding,configuration:receipt});
          }
          case "agents.attach":{
            const input=object(ctx.input);
            const run=await reservation(ctx,input);
            ledger.assertMutable(p,o,run.workflowId);
            const sessionId=id(input.sessionId);
            const existing=agents.getRun(p,o,run.workflowId,run.runId);
            if(!existing||existing.phase!=="reserved"||existing.sessionId!==null||
              existing.requestId!==run.requestId||existing.workspaceId!==run.workspaceId)
              throw new Error("Attach is only for reconciling an unassigned, already reserved run. Do not reuse prior Sessions.");
            if(!sessionEvents)throw new Error("Native session events are unavailable");
            const conn=await sessionEvents.connect({
              projectId:p,workspaceId:run.workspaceId,sessionId});
            const tmp=new PiSessionBridge(conn,()=>{});
            const receipt=await tmp.send({type:"probe",requestId:randomUUID()},7000);
            tmp.stop();
            if(receipt.status!=="ok"||receipt.fresh!==true)
              throw new Error("Reconciliation requires an idle Pi Session without prior conversation history");
            agents.reserve(run);
            notifyRun(agents.assign(run,sessionId));
            let binding=agents.get(p,o,sessionId);
            binding=agents.update(binding,"connected");
            await connect(binding);
            notifyRun(binding);
            return j({...binding,configuration:receipt});
          }
          case "agents.reconnect":{
            const input=object(ctx.input);
            const binding=registered(ctx,id(input.sessionId));
            if(isDurableSession(binding.sessionId)){
              const status=await durable.reconnect(binding,await durablePath(binding),
                durableKind(binding));
              return j({...binding,probeStatus:status,runtime:"durable"});
            }
            const checked=await probe(binding);
            const current=agents.get(p,o,binding.sessionId!);
            notifyRun(current);
            return j({...current,probeStatus:checked.status});
          }
          case "agents.configure":{
            const input=object(ctx.input);
            let binding=registered(ctx,id(input.sessionId));
            if(binding.requestId.startsWith("auto:"))
              throw new Error("Automatic model configuration is owned by the frozen launch contract; use explicit unstarted recovery");
            if(binding.phase==="running"||binding.phase==="settled"||binding.phase==="sealed"||
              binding.phase==="uncertain"||binding.phase==="failed")
              throw new Error("Cannot configure a running, completed or uncertain execution");
            const bridge=live.get(bridgeKey(binding));
            if(!bridge?.connected)throw new Error("Reconnect this Pi Session first");
            const provider=nonempty(input.provider,120),model=nonempty(input.model);
            const effort=input.effort===undefined?undefined:nonempty(input.effort,32);
            const manualTask=store.get(p,o,binding.workflowId).tasks[binding.taskId];
            if(!manualTask)throw new Error("Manual Run Task disappeared");
            const receipt=await bridge.send({type:"configure",requestId:id(input.requestId),
              provider,model,...(effort?{effort}:{}),
              job:{runId:binding.runId,
                kind:binding.seat==="qc"&&manualTask.spec.kind==="implementation"?
                  "qc":manualTask.spec.kind}});
            binding=agents.update(binding,receipt.status==="ok"?"configured":
              receipt.status==="uncertain"?"uncertain":"blocked",
              receipt.status==="ok"?{provider,model,...(effort?{effort}:{})}:undefined);
            notifyRun(binding);
            return j({...binding,configuration:receipt});
          }
          case "agents.command":{
            const input=object(ctx.input);
            const binding=registered(ctx,id(input.sessionId));
            if(binding.phase==="settled"||binding.phase==="sealed"||binding.phase==="failed"||
              binding.phase==="uncertain"||binding.phase==="blocked")
              throw new Error("This run has ended or needs reconciliation. Do not retry uncertain sends.");
            const action=input.action;
            if(binding.abortRequested&&action!=="abort")
              throw new Error("This run is stopping and no longer accepts messages");
            if((action==="steer"||action==="followUp")&&binding.phase!=="running")
              throw new Error("Live messages require a configured, already running Run");
            if(isDurableSession(binding.sessionId)){
              if(action!=="abort"&&action!=="steer"&&action!=="followUp")
                throw new Error("Durable Run accepts steer, followUp, or abort only");
              const receipt=await durable.command(binding,await durablePath(binding),
                durableKind(binding),action,id(input.requestId),
                action==="abort"?undefined:nonempty(input.text,16000));
              return j(receipt);
            }
            const bridge=live.get(bridgeKey(binding));
            if(!bridge?.connected)throw new Error("Reconnect before sending a command");
            if(binding.requestId.startsWith("auto:")&&action==="newTurn")
              throw new Error("Only Autopilot may admit the initial turn of its bound Pi Session");
            let cmd:RuntimeControl;
            if(action==="abort"){
              agents.requestAbort(binding);
              cmd={type:"abort",requestId:id(input.requestId)};
            }
            else{
              if(action!=="newTurn"&&action!=="steer"&&action!=="followUp")
                throw new Error("Invalid Pi message delivery mode");
              if(action==="newTurn"&&binding.phase!=="configured")
                throw new Error("Configure the exact model before starting a fresh execution");
              cmd={type:"message",requestId:id(input.requestId),
                text:nonempty(input.text,16000),delivery:action};
            }
            const receipt=await bridge.send(cmd,10000);
            if(receipt.status==="ok"&&action==="newTurn")
              agents.update(binding,"running");
            if(receipt.status==="uncertain")
              agents.update(binding,"uncertain");
            notifyRun(agents.get(p,o,binding.sessionId!));
            return j(receipt);
          }
          case "agents.seal":{
            const input=object(ctx.input);
            const binding=registered(ctx,id(input.sessionId));
            if(binding.requestId.startsWith("auto:")){
              const authorized=store.wasApplied(p,o,binding.workflowId,"auto:complete:"+binding.runId);
              const persisted=ledger.evidence(binding);
              if(!authorized||!persisted||persisted.ref!==input.evidenceRef)
                throw new Error("Autopilot Run sealing requires its committed workflow transition and exact evidence");
            }
            const sealed=agents.seal(p,o,binding.sessionId!,nonempty(input.evidenceRef,512));
            notifyRun(sealed);
            const bridge=live.get(bridgeKey(binding));
            if(bridge){bridge.stop();live.delete(bridgeKey(binding));}
            return j(sealed);
          }
          default:throw new WorkflowError("invalid_operation","Unsupported micromanager operation");
        }
    },
    watchActivity(ctx){
      const viewer:Fanout={
        scope:orchestraKey(ctx.project.id,ctx.workspace.id),send:ctx.send,
        close:()=>{
          viewers.delete(viewer);
          ctx.signal.removeEventListener("abort",viewer.close);
        },
      };
      viewers.add(viewer);
      ctx.signal.addEventListener("abort",viewer.close,{once:true});
      return viewer.close;
    },
    async dispose(){
      automationReady=false;
      for(const viewer of viewers)viewer.close();
      if(automationTimer)clearInterval(automationTimer);
      // First reject new executor ticks, then drain outstanding I/O before
      // closing the ledger and Workflow/Run DBs.
      const drained=autopilot?.stop();
      await supervisor.close();
      const quickDrain=Promise.allSettled([...quickFlights.values()]);
      if(bootstrap)await bootstrap;
      if(drained)await drained;
      await quickDrain;
      await Promise.allSettled([...startFlights.values(),...recoveryFlights.values()]);
      await maintenance?.close();
      await reports?.close();
      await durable.close();
      worktreeRetention?.close();localJournal?.close();
      for(const bridge of live.values())bridge.stop();
      live.clear();convergence.close();publisher.close();permissions.close();adr.close();screenshots.close();retention.close();provisioner.close();integration.close();quick.close();ledger.close();agents.close();store.close();
    },
  };
}
