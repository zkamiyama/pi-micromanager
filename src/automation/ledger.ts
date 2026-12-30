import { nextAttempt, type AttemptPolicy } from "./attempt.js";
import { isProjectLane } from "../core/verification-lane.js";
import {installArchive, type Disposition} from "./workflow-archive.js";
import {RecoveryLog} from "./recovery-log.js";
/** Durable opt-in autonomous execution settings and evidence. No credentials are stored. */
import {parseQuality,type Quality} from "./quality.js";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createHash } from "node:crypto";
import type { Seat, AgentBinding } from "../runtime/registry.js";
import { parseRunReport, type RunReport } from "./report.js";
import type {LaunchJob} from "./engine.js";
import type {WorkflowAction} from "../core/workflow.js";
import {parseAutomaticDiagnosisPolicy,type AutomaticDiagnosisPolicy} from "../core/automatic-diagnosis.js";

/** Proof of a joined negative process result. Not a verification-v1 seal. */
export type ProjectFailure = {
  state:"failed"; ticket:string; manifest:string; sha:string; generation:number; exitCode:number; outputError?:"invalid-utf8";
};
export type UnissuedProject = {
  state:"unissued"; ticket:string; proof:string; sha:string; generation:number;
};
/** A host observation of current availability is not a process result. */
export type ResourceObservation = {
  kind:"windows-job-v1"; scope:string; observation:string; files:number; samples:number;
};
export type RetiredProject = {
  state:"retired"; ticket:string; sha:string; generation:number; job:string; proof:string; decision:string;
  inspection?:ResourceObservation;
};
export function observedRetirement(
  target:Pick<RetiredProject,"ticket"|"sha"|"generation"|"job"|"proof">, inspection:ResourceObservation,
):RetiredProject {
  const {ticket,sha,generation,job,proof}=target;
  if(!inspection || inspection.kind!=="windows-job-v1" ||
     Object.keys(inspection).sort().join(",")!=="files,kind,observation,samples,scope" ||
     ![inspection.observation,inspection.scope].every(s=>typeof s==="string" && /^[0-9a-f]{64}$/.test(s)) ||
     !Number.isSafeInteger(inspection.files)||inspection.files<2||inspection.files>8192 ||
     !Number.isSafeInteger(inspection.samples)||inspection.samples<2||inspection.samples>32768)
    throw Error("Invalid host resource observation");
  const decision=createHash("sha256").update(JSON.stringify([
    "project-quiescence-v1",ticket,sha,generation,job,proof,inspection,
  ])).digest("hex");
  return {state:"retired",ticket,sha,generation,job,proof,decision,inspection};
}
export type Rejection = ProjectFailure | UnissuedProject | RetiredProject;
function checkedRetired(p:RetiredProject,sha:string) {
  if(p.state!=="retired" || p.sha!==sha || !/^[a-f0-9]{40}$/.test(sha) ||
     !Number.isSafeInteger(p.generation) || p.generation<1 ||
     ![p.ticket,p.job,p.proof,p.decision].every(v=>typeof v==="string" && /^[a-f0-9]{64}$/.test(v)))
    throw Error("Invalid interrupted project receipt");
  return p;
}
function checkedUnissued(proof:UnissuedProject,sha:string) {
  if(proof.state!=="unissued" || !/^[a-f0-9]{64}$/.test(proof.ticket) || !/^[a-f0-9]{64}$/.test(proof.proof) ||
     proof.sha!==sha || !/^[a-f0-9]{40}$/.test(sha) || !Number.isSafeInteger(proof.generation) || proof.generation<1)
    throw Error("Invalid project non-admission receipt");
  return proof;
}
function checkedNegative(proof:ProjectFailure,sha:string) {
  if(proof.state!=="failed" || !/^[a-f0-9]{64}$/.test(proof.ticket) || !/^[a-f0-9]{64}$/.test(proof.manifest) ||
     proof.sha!==sha || !/^[a-f0-9]{40}$/.test(sha) || !Number.isSafeInteger(proof.generation) || proof.generation<1 ||
     (proof.outputError!==undefined && proof.outputError!=="invalid-utf8") ||
     !Number.isInteger(proof.exitCode) || proof.exitCode<0 || proof.exitCode>255)
    throw Error("Invalid project failure receipt");
  return proof;
}

export interface ModelProfile { provider:string; model:string; effort?:string }
export interface PublicationConfig {
  /** Named Git remote only. Authentication stays outside this configuration. */
  remote:string;
  /** Explicit target base branch; no guessing production defaults. */
  baseBranch:string;
  draft:true;
}
export interface FinalizationConfig {
  /** Resolved workspace ID, or "auto" until opted-in provisioning resolves it. */
  workspaceId:string;
  /** End-to-end YOLO: promote Draft PR to ready and use GitHub auto-merge. */
  autoMerge:boolean;
}
export type AgentRuntime="durable"|"pi-web";
export interface AutopilotConfig {
  quality?:Quality;
  /** Explicit owner-reviewed Pi advisors. Absent on pre-recovery workflows. */
  recovery?:{supervisor:ModelProfile;architectAfter?:number;supervisorAfter?:number;cascade?:ModelProfile[]};
  /** Newly admitted Workflows use Pi Durable unless native Pi is selected.
   * Legacy persisted records are migrated as pi-web, not silently switched. */
  runtime:AgentRuntime;
  /** Explicit finite diagnostic opt-in; native execution cannot enforce it. */
  automaticDiagnosis?:AutomaticDiagnosisPolicy;
  /** Explicitly serialize implementation DAGs to avoid divergent pre-QC fan-in merges. */
  convergenceMode?:"linearized"|"parallel";
  /** No final Git integration for legacy configurations unless set explicitly. */
  finalization?:FinalizationConfig;
  /** Explicit permission to create missing linked Worktrees when Autopilot starts. */
  managedWorktrees?:true;
  /** Configured publication target enables YOLO push + Draft PR creation.
   * Legacy saved configurations without this field never acquire new network effects. */
  publication?:PublicationConfig;
  /** Workflow-local concurrency limit shared by DAG Tasks, QC and intervention planners. */
  maxConcurrentRuns?:number;
  /** Cap opt-in managed Worktree creation before any Git mutation. */
  maxManagedWorktrees?:number;
  /** Existing isolated Git worktree per implementation Task. */
  workspaces:Record<string,string>;
  /** An optional independent prelinked read-only QC snapshot workspace, per Task. */
  reviewWorkspaces?:Record<string,string>;
  models:Record<Seat,ModelProfile>;
  /** Host executes directly as argv, with no shell and no inherited secret overrides. */
  test:{file:string;args:string[];timeoutMs:number;execution?:"sandbox"|"trusted-host"};
  maxAttempts:number;
}
export interface AutopilotRecord {
  projectId:string; orchestraWorkspaceId:string; workflowId:string;
  /** Close already-admitted work after a refusal or exhausted cascade. */
  settling?:true;
  archive?:Disposition;
  enabled:boolean; status:string; updatedAt:string; config:AutopilotConfig;
  /** Monotone operator control/configuration generation, independent of progress text. */
  generation:number;
}
export interface EvidenceReceipt {
  ref:string; runId:string; sessionId:string; kind:string; text:string; createdAt:string;
}
export interface PreparedTransition {
  kind:string;action:WorkflowAction;details:string;
}
const seats:Seat[]=["implementer","qc","architect","planner"];
function str(value:unknown,max:number):string {
  if(typeof value!=="string"||!value.trim()||value.length>max||value.includes("\0"))
    throw new Error("Required bounded text");
  return value;
}
function object(value:unknown):Record<string,unknown> {
  if(!value||typeof value!=="object"||Array.isArray(value))throw new Error("Object expected");
  return value as Record<string,unknown>;
}
function workspaceMap(value:unknown):Record<string,string>{
  const entries=Object.entries(object(value));
  if(entries.length>100)throw new Error("At most 100 workspaces");
  const map:Record<string,string>=Object.create(null) as Record<string,string>;
  for(const [taskId,workspaceId] of entries){
    if(!/^[a-z][a-z0-9-]{0,63}$/.test(taskId))throw new Error("Invalid Task key");
    map[taskId]=str(workspaceId,128);
  }
  return map;
}
export function parseAutopilotConfig(value:unknown):AutopilotConfig{
  const raw=object(value),profiles=object(raw.models);
  const runtime=raw.runtime===undefined?"durable":raw.runtime;
  if(runtime!=="durable"&&runtime!=="pi-web")
    throw new Error("Agent runtime must be durable or pi-web");
  if(raw.convergenceMode!==undefined&&raw.convergenceMode!=="linearized"&&raw.convergenceMode!=="parallel")
    throw new Error("Convergence mode must be linearized or parallel");
  if(raw.maxConcurrentRuns!==undefined&&
    (!Number.isSafeInteger(raw.maxConcurrentRuns)||(raw.maxConcurrentRuns as number)<1||
      (raw.maxConcurrentRuns as number)>32))
    throw new Error("maxConcurrentRuns must be 1..32");
  if(raw.maxManagedWorktrees!==undefined&&
    (!Number.isSafeInteger(raw.maxManagedWorktrees)||(raw.maxManagedWorktrees as number)<1||
      (raw.maxManagedWorktrees as number)>64))
    throw new Error("maxManagedWorktrees must be 1..64");
  const models=Object.create(null) as Record<Seat,ModelProfile>;
  for(const seat of seats){
    const p=object(profiles[seat]);
    models[seat]={provider:str(p.provider,120),model:str(p.model,160),
      ...(p.effort===undefined?{}:{effort:str(p.effort,32)})};
  }
  if(raw.managedWorktrees!==undefined&&raw.managedWorktrees!==true)
    throw new Error("managedWorktrees must be true when configured");
  const managedWorktrees=raw.managedWorktrees===true;
  const workspaces=workspaceMap(raw.workspaces??(managedWorktrees?{}:undefined));
  // A single modifying Worktree shared across Tasks is never safe, even when
  // the current workflow happens to dispatch those Tasks sequentially.
  if(new Set(Object.values(workspaces)).size!==Object.keys(workspaces).length)
    throw new Error("Each implementation Task requires a distinct linked worktree");
  let finalization:FinalizationConfig|undefined;
  if(raw.finalization!==undefined){
    const f=object(raw.finalization);
    if(Object.keys(f).some(k=>!["workspaceId","autoMerge"].includes(k)))
      throw new Error("Unknown finalization field");
    const workspaceId=str(f.workspaceId,128);
    if(workspaceId==="auto"&&!managedWorktrees)
      throw new Error("Automatic final Workspace requires managedWorktrees opt-in");
    if(Object.values(workspaces).includes(workspaceId)||
      (raw.reviewWorkspaces!==undefined&&
        Object.values(workspaceMap(raw.reviewWorkspaces)).includes(workspaceId)))
      throw new Error("Final integration Workspace must be distinct from all code/QC Worktrees");
    if(f.autoMerge!==true&&f.autoMerge!==false)
      throw new Error("Finalization autoMerge must be a boolean");
    finalization={workspaceId,autoMerge:f.autoMerge};
  }
  const t=object(raw.test),file=str(t.file,256);
  const execution=t.execution??"sandbox";
  if(execution!=="sandbox"&&execution!=="trusted-host")
    throw new Error("Test execution must be sandbox or explicitly trusted-host");
  if(!Array.isArray(t.args)||t.args.length>32||
    !t.args.every(x=>typeof x==="string"&&x.length<=1000))
    throw new Error("Test command must be an argv list of <=32 bounded strings");
  const timeoutMs=t.timeoutMs===undefined?60000:t.timeoutMs;
  if(!Number.isSafeInteger(timeoutMs)||typeof timeoutMs!=="number"||timeoutMs<1000||timeoutMs>120000)
    throw new Error("Test timeout must be 1000..120000ms");
  const maxAttempts=raw.maxAttempts??5;
  if(!Number.isSafeInteger(maxAttempts)||typeof maxAttempts!=="number"||maxAttempts<1||maxAttempts>10)
    throw new Error("Implementation attempt budget must be 1..10");
  let publication:PublicationConfig|undefined;
  if(raw.publication!==undefined){
    const p=object(raw.publication);
    if(Object.keys(p).some(k=>!["remote","baseBranch","draft"].includes(k)))
      throw new Error("Unknown publication field");
    const remote=str(p.remote,60),baseBranch=str(p.baseBranch,120);
    if(!/^[a-zA-Z][a-zA-Z0-9-]{0,59}$/.test(remote)||
      !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,119}$/.test(baseBranch)||
      baseBranch.includes("..")||baseBranch.includes("//")||
      baseBranch.endsWith(".")||baseBranch.endsWith("/")||
      baseBranch.includes("@{")||baseBranch.endsWith(".lock"))
      throw new Error("Invalid Git publication remote/base branch");
    if(p.draft!==true)throw new Error("Initial automatic PR publication must be Draft");
    publication={remote,baseBranch,draft:true};
  }
  if(finalization&&!publication)
    throw new Error("Final integration requires a configured GitHub publication destination");
  let recovery:AutopilotConfig["recovery"];
  if(raw.recovery!==undefined){
    const settings=object(raw.recovery),p=object(settings.supervisor);
    if(runtime!=="durable"||execution!=="sandbox")
      throw Error("Recovery requires sandboxed Durable runs");
    if(Object.keys(settings).some(k=>!["supervisor","architectAfter","supervisorAfter","cascade"].includes(k))||
      Object.keys(p).some(k=>!["provider","model","effort"].includes(k)))
      throw Error("Unknown recovery option");
    const supervisor={provider:str(p.provider,120),model:str(p.model,160),
      ...(p.effort===undefined?{}:{effort:str(p.effort,32)})};
    if(supervisor.provider==="agy"||models.architect.provider==="agy")
      throw Error("Recovery advisors require Pi models");
    const a=settings.architectAfter??3,b=settings.supervisorAfter??5;
    if(typeof a!=="number"||typeof b!=="number"||!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||
      a<1||b<=a||b>9)throw Error("Recovery thresholds must be increasing integers from 1 to 9");
    let cascade:ModelProfile[]|undefined;
    if(settings.cascade!==undefined){
      const list=settings.cascade;
      if(!Array.isArray(list)||list.length<1||list.length>3||a+list.length+1>maxAttempts||raw.automaticDiagnosis!==undefined)
        throw Error("Cascade needs 1-3 explicit auditors, enough attempts and no simultaneous automatic diagnosis");
      cascade=list.map(value=>{
        const m=object(value);
        if(Object.keys(m).some(k=>!["provider","model","effort"].includes(k))||m.provider==="agy"||
          (m.effort!==undefined&&!["off","minimal","low","medium","high","xhigh","max"].includes(String(m.effort))))
          throw Error("Invalid cascade advisor");
        return {provider:str(m.provider,120),model:str(m.model,160),...(m.effort===undefined?{}:{effort:str(m.effort,32)})};
      });
    }
    recovery={supervisor,...(cascade?{cascade}:{}),...(settings.architectAfter===undefined?{}:{architectAfter:a}),
      ...(settings.supervisorAfter===undefined?{}:{supervisorAfter:b})};
  }
  const automaticDiagnosis=parseAutomaticDiagnosisPolicy(raw.automaticDiagnosis);
  if(automaticDiagnosis&&runtime!=="durable")throw new Error("Automatic diagnosis requires the budgeted Durable runtime");
  if(raw.quality!==undefined&&(runtime!=="durable"||execution!=="sandbox"))throw Error("Quality profiles require sandboxed Durable runs");
  return {runtime,workspaces,...(recovery?{recovery}:{}),...(raw.quality===undefined?{}:{quality:parseQuality(raw.quality)}),...(automaticDiagnosis?{automaticDiagnosis}:{}),
    ...(raw.maxConcurrentRuns===undefined?{}:{maxConcurrentRuns:raw.maxConcurrentRuns as number}),
    ...(raw.maxManagedWorktrees===undefined?{}:{maxManagedWorktrees:raw.maxManagedWorktrees as number}),
    ...(raw.convergenceMode==="parallel"?{convergenceMode:"parallel" as const}:raw.convergenceMode==="linearized"?{convergenceMode:"linearized" as const}:{}),
    ...(managedWorktrees?{managedWorktrees:true as const}:{}),
    ...(finalization?{finalization}:{}),
    ...(raw.reviewWorkspaces===undefined?{}:{
    reviewWorkspaces:workspaceMap(raw.reviewWorkspaces)}),
    ...(publication?{publication}:{}),
    models,test:{file,args:t.args as string[],timeoutMs,execution},maxAttempts};
}
export function automationScope(projectId:string,workspaceId:string):string {
  return JSON.stringify([str(projectId,512),str(workspaceId,512)]);
}
export class StaleControlError extends Error {
  constructor(){super("Autopilot control generation changed; stale work discarded");}
}
export class AutopilotLedger {
  readonly recovery:RecoveryLog;
  private readonly db:DatabaseSync;
  constructor(path:string){
    mkdirSync(dirname(path),{recursive:true,mode:0o700});
    this.db=new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS node_attempts(
        scope TEXT NOT NULL,workflow_id TEXT NOT NULL,task_id TEXT NOT NULL,policy TEXT NOT NULL,
        PRIMARY KEY(scope,workflow_id,task_id));
      CREATE TABLE IF NOT EXISTS autopilots(
        scope TEXT NOT NULL,workflow_id TEXT NOT NULL,config_json TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL,
        updated_at TEXT NOT NULL,PRIMARY KEY(scope,workflow_id));
      CREATE TABLE IF NOT EXISTS autopilot_reports(
        scope TEXT NOT NULL,workflow_id TEXT NOT NULL,run_id TEXT NOT NULL,
        session_id TEXT NOT NULL,report_json TEXT NOT NULL,created_at TEXT NOT NULL,
        PRIMARY KEY(scope,workflow_id,run_id));
      CREATE TABLE IF NOT EXISTS autopilot_evidence(
        scope TEXT NOT NULL,workflow_id TEXT NOT NULL,run_id TEXT NOT NULL,
        session_id TEXT NOT NULL,ref TEXT NOT NULL,kind TEXT NOT NULL,
        text TEXT NOT NULL,created_at TEXT NOT NULL,
        PRIMARY KEY(scope,workflow_id,run_id));
      CREATE TABLE IF NOT EXISTS autopilot_contract_reads(
        scope TEXT NOT NULL,workflow_id TEXT NOT NULL,run_id TEXT NOT NULL,
        session_id TEXT NOT NULL,manifest_sha TEXT NOT NULL,contract_index INTEGER NOT NULL,
        PRIMARY KEY(scope,workflow_id,run_id,session_id,manifest_sha,contract_index));
      CREATE TABLE IF NOT EXISTS quality_receipts(
        scope TEXT NOT NULL, workflow_id TEXT NOT NULL, run_id TEXT NOT NULL,
        stage TEXT NOT NULL, receipt TEXT NOT NULL,
        PRIMARY KEY(scope,workflow_id,run_id,stage));
      CREATE TABLE IF NOT EXISTS autopilot_launches(
        scope TEXT NOT NULL,workflow_id TEXT NOT NULL,run_id TEXT NOT NULL,
        job_json TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(scope,workflow_id,run_id));
      CREATE TABLE IF NOT EXISTS autopilot_prepared(
        scope TEXT NOT NULL,workflow_id TEXT NOT NULL,run_id TEXT NOT NULL,
        session_id TEXT NOT NULL,kind TEXT NOT NULL,
        action_json TEXT NOT NULL,details TEXT NOT NULL,created_at TEXT NOT NULL,
        PRIMARY KEY(scope,workflow_id,run_id));
    `);
    this.recovery=new RecoveryLog(this.db);
    const columns=this.db.prepare("PRAGMA table_info(autopilots)").all() as {name:string}[];
    if(!columns.some(c=>c.name==="settling"))
      this.db.exec("ALTER TABLE autopilots ADD COLUMN settling INTEGER NOT NULL DEFAULT 0");
    if(!columns.some(c=>c.name==="generation"))
      this.db.exec("ALTER TABLE autopilots ADD COLUMN generation INTEGER NOT NULL DEFAULT 0");
    installArchive(this.db);
  }
  close():void{this.db.close();}
  /** Preserve the original runtime of pre-Durable records so Studio can reject
   * unsupported configurations before restoring work. */
  private persisted(raw:unknown):AutopilotConfig{
    const value=object(raw);
    return parseAutopilotConfig(value.runtime===undefined?
      {...value,runtime:"pi-web"}:value);
  }
  save(projectId:string,workspaceId:string,workflowId:string,input:unknown,
    expectedGeneration?:number):AutopilotRecord {
    const config=parseAutopilotConfig(input),scope=automationScope(projectId,workspaceId);
    str(workflowId,128);
    const at=new Date().toISOString();
    if(expectedGeneration!==undefined&&this.get(projectId,workspaceId,workflowId)?.generation!==expectedGeneration)
      throw new StaleControlError();
    const saved=this.db.prepare(`INSERT INTO autopilots(scope,workflow_id,config_json,enabled,status,updated_at)
      VALUES(?,?,?,0,'Configured. Start explicitly.',?)
      ON CONFLICT(scope,workflow_id) DO UPDATE SET config_json=excluded.config_json,
      enabled=0,settling=0,status='Configuration changed; explicit restart required',updated_at=excluded.updated_at,
      generation=autopilots.generation+1
      WHERE ? IS NULL OR autopilots.generation=?`)
      .run(scope,workflowId,JSON.stringify(config),at,expectedGeneration??null,expectedGeneration??null);
    if(saved.changes!==1)throw new StaleControlError();
    return this.get(projectId,workspaceId,workflowId)!;
  }
  planningStatus(projectId:string,workspaceId:string,ids:string[]){
    const rows=this.db.prepare(`SELECT workflow_id,enabled,status FROM autopilots
      WHERE scope=? AND workflow_id IN (SELECT value FROM json_each(?))`)
      .all(automationScope(projectId,workspaceId),JSON.stringify(ids));
    return new Map(rows.map(r=>[String(r.workflow_id),{enabled:r.enabled===1,status:r.status}]));
  }
  get(projectId:string,workspaceId:string,workflowId:string):AutopilotRecord|undefined {
    const scope=automationScope(projectId,workspaceId);
    const row=this.db.prepare(`SELECT config_json,enabled,settling,status,updated_at,a.generation,h.disposition
      FROM autopilots a LEFT JOIN workflow_archives h USING(scope,workflow_id)
      WHERE a.scope=? AND a.workflow_id=?`).get(scope,workflowId) as
      {config_json:string;enabled:number;settling:number;status:string;updated_at:string;generation:number;disposition:Disposition|null}|undefined;
    return row?{projectId,orchestraWorkspaceId:workspaceId,workflowId,...(row.disposition && {archive:row.disposition}),
      enabled:row.enabled===1,...(row.settling?{settling:true as const}:{}),status:row.status,updatedAt:row.updated_at,generation:row.generation,
      config:this.persisted(JSON.parse(row.config_json))}:undefined;
  }
  archived(project:string,workspace:string,workflow:string):boolean {
    return !!this.db.prepare("SELECT 1 FROM workflow_archives WHERE scope=? AND workflow_id=?")
      .get(automationScope(project,workspace),workflow);
  }
  assertMutable(project:string,workspace:string,workflow:string) {
    if(this.archived(project,workspace,workflow))throw Error("Archived workflow is read-only");
  }
  listMaintenanceCandidates():AutopilotRecord[]{
    const rows=this.db.prepare(`SELECT scope,workflow_id,config_json,enabled,status,updated_at,generation
      FROM autopilots a WHERE enabled=0 AND NOT EXISTS(
        SELECT 1 FROM workflow_archives h WHERE h.scope=a.scope AND h.workflow_id=a.workflow_id)
      ORDER BY updated_at ASC`).all() as
      {scope:string;workflow_id:string;config_json:string;enabled:number;status:string;updated_at:string;generation:number}[];
    return rows.map(row=>{
      const [projectId,orchestraWorkspaceId]=JSON.parse(row.scope) as [string,string];
      return {projectId,orchestraWorkspaceId,workflowId:row.workflow_id,
        config:this.persisted(JSON.parse(row.config_json)),
        enabled:false,status:row.status,updatedAt:row.updated_at,generation:row.generation};
    });
  }
  listEnabled(includeSettling=false):AutopilotRecord[]{
    const rows=this.db.prepare(`SELECT scope,workflow_id,config_json,enabled,status,updated_at,generation
      FROM autopilots WHERE enabled=1 OR (settling=1 AND ?=1) ORDER BY updated_at ASC`).all(includeSettling?1:0) as
      {scope:string;workflow_id:string;config_json:string;enabled:number;status:string;updated_at:string;generation:number}[];
    return rows.map(row=>{
      const [projectId,orchestraWorkspaceId]=JSON.parse(row.scope) as [string,string];
      return {projectId,orchestraWorkspaceId,workflowId:row.workflow_id,
        config:this.persisted(JSON.parse(row.config_json)),
        enabled:row.enabled===1,...(!row.enabled?{settling:true as const}:{}),status:row.status,updatedAt:row.updated_at,generation:row.generation};
    });
  }
  list():AutopilotRecord[]{
    // Saves can share a millisecond. Prefer later inserts at the page boundary.
    const rows=this.db.prepare(`SELECT scope,workflow_id,config_json,enabled,status,updated_at,generation
      FROM autopilots ORDER BY updated_at DESC, rowid DESC LIMIT 200`).all() as
      {scope:string;workflow_id:string;config_json:string;enabled:number;status:string;updated_at:string;generation:number}[];
    return rows.map(row=>{
      const [projectId,orchestraWorkspaceId]=JSON.parse(row.scope) as [string,string];
      return {projectId,orchestraWorkspaceId,workflowId:row.workflow_id,
        config:this.persisted(JSON.parse(row.config_json)),
        enabled:row.enabled===1,status:row.status,updatedAt:row.updated_at,generation:row.generation};
    });
  }
  setStatus(projectId:string,workspaceId:string,workflowId:string,enabled:boolean,status:string,settling=false):void {
    str(status,1000);
    const result=this.db.prepare(`UPDATE autopilots SET enabled=?,settling=?,status=?,updated_at=?,generation=generation+1
      WHERE scope=? AND workflow_id=?`).run(enabled?1:0,!enabled&&settling?1:0,status,new Date().toISOString(),
      automationScope(projectId,workspaceId),workflowId);
    if(result.changes!==1)throw new Error("Configure the workflow before starting");
  }
  /** A progress update cannot resurrect a paused/reconfigured Workflow. */
  setProgress(record:AutopilotRecord,enabled:boolean,status:string,settling=false):boolean {
    str(status,1000);
    const result=this.db.prepare(`UPDATE autopilots SET enabled=?,settling=?,status=?,updated_at=?,
      generation=generation+CASE WHEN enabled<>? THEN 1 ELSE 0 END
      WHERE scope=? AND workflow_id=? AND generation=?`).run(
        enabled?1:0,!enabled&&settling?1:0,status,new Date().toISOString(),enabled?1:0,
        automationScope(record.projectId,record.orchestraWorkspaceId),
        record.workflowId,record.generation);
    return result.changes===1;
  }
  assertCurrent(record:AutopilotRecord,requireEnabled=true):void {
    const latest=this.get(record.projectId,record.orchestraWorkspaceId,record.workflowId);
    if(!latest||latest.archive||latest.generation!==record.generation||(requireEnabled&&!latest.enabled))
      throw new StaleControlError();
  }
  /** Keep the original safety fingerprint. Only a consumed clarification
   * can admit a previously unissued project writer at a newer fence. */
  verificationEpoch(binding:AgentBinding):number {
    const pin=this.qualityReceipt(binding,"verification-generation-v1"),original=Number(pin);
    if(!Number.isSafeInteger(original)||original<1||pin!==String(original))throw new StaleControlError();
    const row=this.db.prepare(`SELECT stage,receipt FROM quality_receipts
      WHERE scope=? AND workflow_id=? AND run_id=? AND stage GLOB 'verification-input-v1:*'
      ORDER BY length(stage) DESC,stage DESC LIMIT 1`).get(
      automationScope(binding.projectId,binding.orchestraWorkspaceId),binding.workflowId,binding.runId
    ) as {stage:string;receipt:string}|undefined;
    if(!row)return original;
    const epoch=Number(row.stage.split(":")[1]);
    const launch=this.launchFor(binding);
    if(!Number.isSafeInteger(epoch)||epoch<=original||row.stage!=="verification-input-v1:"+epoch||
        binding.seat!=="implementer"||!binding.sessionId||launch.kind!=="implementation"||!isProjectLane(launch.verification)||
        row.receipt!==binding.sessionId)throw new StaleControlError();
    return epoch;
  }
  /** Only for reading the evidence of a finished sibling. Never admit a
   * process or tool with a settlement-only generation. */
  evidenceGeneration(binding:AgentBinding):number {
    const r=this.get(binding.projectId,binding.orchestraWorkspaceId,binding.workflowId);
    if(!r || r.archive || (!r.enabled && !r.settling))throw new StaleControlError();
    const original=r.enabled?r.generation:r.generation-1;
    if(original<1 || this.verificationEpoch(binding)!==original)
      throw new StaleControlError();
    return original;
  }
  contractReads(binding:AgentBinding,manifestSha:string):number[]{
    if(!binding.sessionId||!/^[a-f0-9]{64}$/.test(manifestSha))throw new Error("Invalid final contract identity");
    return (this.db.prepare("SELECT contract_index AS n FROM autopilot_contract_reads WHERE scope=? AND workflow_id=? AND run_id=? AND session_id=? AND manifest_sha=? ORDER BY contract_index")
      .all(automationScope(binding.projectId,binding.orchestraWorkspaceId),binding.workflowId,
        binding.runId,binding.sessionId,manifestSha) as {n:number}[]).map(r=>r.n);
  }
  recordContractRead(binding:AgentBinding,manifestSha:string,index:number):void{
    this.contractReads(binding,manifestSha);
    if(!Number.isSafeInteger(index)||index<0||index>=64)throw new Error("Invalid final contract index");
    this.db.prepare("INSERT INTO autopilot_contract_reads VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING")
      .run(automationScope(binding.projectId,binding.orchestraWorkspaceId),binding.workflowId,
        binding.runId,binding.sessionId,manifestSha,index);
  }
  /** Freeze the host-built initial input before native/Durable Session creation. */
  qualityReceipt(b:Pick<AgentBinding,"projectId"|"orchestraWorkspaceId"|"workflowId"|"runId">,stage:string):string|undefined {
    return (this.db.prepare("SELECT receipt FROM quality_receipts WHERE scope=? AND workflow_id=? AND run_id=? AND stage=?")
      .get(automationScope(b.projectId,b.orchestraWorkspaceId),b.workflowId,b.runId,stage) as {receipt:string}|undefined)?.receipt;
  }
  recordQuality(b:AgentBinding,stage:string,receipt:string):void {
    if(receipt.length>1024||!receipt)throw Error("Invalid quality receipt");
    this.db.prepare("INSERT INTO quality_receipts VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING")
      .run(automationScope(b.projectId,b.orchestraWorkspaceId),b.workflowId,b.runId,stage,receipt);
    if(this.qualityReceipt(b,stage)!==receipt)throw Error("Quality checkpoint already frozen");
  }
  /** A restart must observe both the pause and its receipt, or neither.
   * An explicit Start after a committed pause must not pause the same Run again. */
  pauseInconclusiveOnce(record:AutopilotRecord,binding:AgentBinding,settling=false):boolean{
    if(binding.projectId!==record.projectId||binding.orchestraWorkspaceId!==record.orchestraWorkspaceId||
      binding.workflowId!==record.workflowId||binding.seat!=="qc"||binding.phase!=="sealed")
      throw new Error("Expected sealed QC in the current Workflow");
    const stage="inconclusive-pause";
    if(this.qualityReceipt(binding,stage))return false;
    this.db.exec("BEGIN IMMEDIATE");
    try{
      // Another stop can already own the pause, including an owner refusal.
      const status=record.settling?record.status:"Inconclusive QC for "+binding.taskId+"; review missing evidence before resuming";
      if(!this.setProgress(record,false,status,settling||!!record.settling))
        throw new StaleControlError();
      this.recordQuality(binding,stage,String(record.generation));
      this.db.exec("COMMIT");
      return true;
    }catch(error){
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  attemptPolicy(project:string, workspace:string, workflow:string, task:string):AttemptPolicy {
    const row=this.db.prepare("SELECT policy FROM node_attempts WHERE scope=? AND workflow_id=? AND task_id=?")
      .get(automationScope(project,workspace),workflow,task) as {policy:string}|undefined;
    return row?JSON.parse(row.policy):{version:0,implementer:null,qc:null,auto:null};
  }
  private writeAttempt(project:string, workspace:string, workflow:string, task:string, policy:AttemptPolicy){
    this.db.prepare("INSERT OR REPLACE INTO node_attempts VALUES(?,?,?,?)")
      .run(automationScope(project,workspace),workflow,task,JSON.stringify(policy));
  }
  saveAttempt(project:string,workspace:string,workflow:string,task:string,generation:number,policy:AttemptPolicy){
    this.db.exec("BEGIN IMMEDIATE");
    try{
      this.assertMutable(project,workspace,workflow);
      if(this.get(project,workspace,workflow)?.generation!==generation ||
         this.attemptPolicy(project,workspace,workflow,task).version!==policy.version)
        throw new StaleControlError();
      this.writeAttempt(project,workspace,workflow,task,{...policy,version:policy.version+1});
      this.db.exec("COMMIT");
    }catch(error){this.db.exec("ROLLBACK");throw error;}
  }
  // Freeze the selected profile and consume its one-shot override together.
  reserveAttempt(job:LaunchJob, failures:number):LaunchJob {
    const {projectId:p,orchestraWorkspaceId:o,workflowId:w,taskId:t,seat}=job;
    if(seat!=="implementer"&&seat!=="qc")throw Error("Unexpected attempt seat");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.assertMutable(p,o,w);
      const prior=this.findLaunch(job);
      const policy=this.attemptPolicy(p,o,w,t);
      const {model,after}=nextAttempt(policy,seat,job.model,failures);
      const frozen={...job,model:prior?.model??model};
      this.recordLaunch(frozen);
      if(!prior)this.writeAttempt(p,o,w,t,after);
      this.db.exec("COMMIT");
      return frozen;
    }catch(error){this.db.exec("ROLLBACK");throw error;}
  }
  recordLaunch(job:LaunchJob):void {
    const {controlGeneration:_,...frozen}=job;
    const json=JSON.stringify(frozen),scope=automationScope(job.projectId,job.orchestraWorkspaceId);
    if(json.length>40000)throw new Error("Launch contract exceeds durable input budget");
    this.db.prepare("INSERT INTO autopilot_launches VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING")
      .run(scope,job.workflowId,job.runId,json,new Date().toISOString());
    const stored=this.db.prepare("SELECT job_json FROM autopilot_launches WHERE scope=? AND workflow_id=? AND run_id=?")
      .get(scope,job.workflowId,job.runId) as {job_json:string};
    if(stored.job_json!==json)throw new Error("Initial Run contract changed after reservation");
  }
  findLaunch(binding:Pick<AgentBinding,"projectId"|"orchestraWorkspaceId"|"workflowId"|"runId">):LaunchJob|undefined {
    const row=this.db.prepare("SELECT job_json FROM autopilot_launches WHERE scope=? AND workflow_id=? AND run_id=?")
      .get(automationScope(binding.projectId,binding.orchestraWorkspaceId),binding.workflowId,binding.runId) as {job_json:string}|undefined;
    return row?JSON.parse(row.job_json) as LaunchJob:undefined;
  }
  launchFor(binding:AgentBinding):LaunchJob {
    const result=this.findLaunch(binding);
    if(!result)throw new Error("No frozen initial input exists for this legacy Run; never reconstruct or replay it blindly");
    return result;
  }
  recordReport(binding:AgentBinding,value:unknown):RunReport {
    if(!binding.sessionId)throw new Error("A report requires an attached Pi Session");
    const report=parseRunReport(value);
    if(!report||report.runId!==binding.runId)throw new Error("Invalid/mismatched structured Pi report");
    const scope=automationScope(binding.projectId,binding.orchestraWorkspaceId);
    const current=this.db.prepare(`SELECT session_id,report_json FROM autopilot_reports
      WHERE scope=? AND workflow_id=? AND run_id=?`).get(scope,binding.workflowId,binding.runId) as
      {session_id:string;report_json:string}|undefined;
    if(current){
      if(current.session_id!==binding.sessionId||JSON.stringify(JSON.parse(current.report_json))!==JSON.stringify(report))
        throw new Error("Conflicting duplicate run report");
      return report;
    }
    this.db.prepare(`INSERT INTO autopilot_reports
      (scope,workflow_id,run_id,session_id,report_json,created_at) VALUES(?,?,?,?,?,?)`)
      .run(scope,binding.workflowId,binding.runId,binding.sessionId,JSON.stringify(report),new Date().toISOString());
    return report;
  }
  report(binding:AgentBinding):RunReport|undefined {
    if(!binding.sessionId)return;
    const row=this.db.prepare(`SELECT report_json FROM autopilot_reports
      WHERE scope=? AND workflow_id=? AND run_id=? AND session_id=?`)
      .get(automationScope(binding.projectId,binding.orchestraWorkspaceId),
        binding.workflowId,binding.runId,binding.sessionId) as {report_json:string}|undefined;
    return row?parseRunReport(JSON.parse(row.report_json)):undefined;
  }
  /** Distinct sources, never interchangeable. Neither proves a past exit. */
  retirement(binding:AgentBinding):RetiredProject|undefined{
    const human=this.qualityReceipt(binding,"project-retire-owner-v1");
    const technical=this.qualityReceipt(binding,"project-quiescence-v1");
    const raw=technical??human;
    if(raw===undefined)return;
    const r:RetiredProject=JSON.parse(raw);
    if(technical!==undefined ? human!==undefined || !r.inspection ||
        JSON.stringify(observedRetirement(r,r.inspection))!==technical : r.inspection!==undefined)
      throw Error("Conflicting shutdown authority");
    if(this.verificationEpoch(binding)!==r.generation || this.launchFor(binding).verification!=="project-exclusive-v1" ||
       this.qualityReceipt(binding,"verification-v1")!==undefined ||
       this.qualityReceipt(binding,"project-failure-v1")!==undefined ||
       this.qualityReceipt(binding,"project-unissued-v1")!==undefined)
      throw Error("Conflicting interruption receipt");
    return checkedRetired(r,r.sha);
  }
  /** Freeze the verified transition once before a potentially conflicting
   * Workflow CAS. Retries reuse this receipt, not nondeterministic test output. */
  preparedTransition(binding:AgentBinding):PreparedTransition|undefined{
    if(!binding.sessionId)return;
    const row=this.db.prepare(`SELECT session_id,kind,action_json,details FROM autopilot_prepared
      WHERE scope=? AND workflow_id=? AND run_id=?`).get(
        automationScope(binding.projectId,binding.orchestraWorkspaceId),
        binding.workflowId,binding.runId) as
        {session_id:string;kind:string;action_json:string;details:string}|undefined;
    if(!row)return;
    if(row.session_id!==binding.sessionId)
      throw new Error("Prepared transition belongs to another Pi Session");
    const action=JSON.parse(row.action_json) as WorkflowAction;
    const negative=this.qualityReceipt(binding,"project-failure-v1");
    const unissued=this.qualityReceipt(binding,"project-unissued-v1");
    const retired=this.qualityReceipt(binding,"project-retired-v1");
    if(negative!==undefined||unissued!==undefined||retired!==undefined){
      if([negative,unissued,retired].filter(x=>x!==undefined).length!==1 ||
         (retired!==undefined && retired!==JSON.stringify(this.retirement(binding))) ||
         row.kind!=="implementation"||action.type!=="implementation_finished"||action.taskId!==binding.taskId||
         binding.seat!=="implementer"||this.qualityReceipt(binding,"verification-v1")!==undefined)
        throw Error("Conflicting project failure");
      const proof=retired!==undefined?checkedRetired(JSON.parse(retired),action.headSha):
        negative!==undefined?checkedNegative(JSON.parse(negative),action.headSha):
        checkedUnissued(JSON.parse(unissued!),action.headSha);
      // Never overwrite a prepared portable result, even on upgrade. The
      // conjunction can only downgrade it. Preserve an existing failure proof.
      if(action.testsPassed)return {kind:row.kind,action:{...action,testsPassed:false},
        details:((proof.state==="unissued"?
          "Required project check not issued. Resolve missing inputs before checking in a new authorized attempt.":
          proof.state==="retired"?
          (proof.inspection?
            "The host independently fenced the interrupted check's resources. Outcome unknown. Never replay. If authorized use a changed commit with bounded UTF-8 on both streams.":
            "The owner confirmed shutdown after an interrupted check. Outcome unknown. Never replay. Use a changed commit with bounded UTF-8 on both streams if a new attempt is authorized."):
          proof.outputError==="invalid-utf8"?
          "Project check output was not valid UTF-8 (exit "+proof.exitCode+"). Emit bounded UTF-8 on both streams in a new commit.":
          "Project check failed ("+(proof.exitCode?"exit "+proof.exitCode:"empty output")+
          "). Fix the cause on a new commit; ask for missing inputs before checking.")+" | "+row.details).slice(0,3500)};
    }
    return {kind:row.kind,action,details:row.details};
  }
  recordProjectFailure(binding:AgentBinding,proof:Rejection):PreparedTransition {
    const prepared=this.preparedTransition(binding);
    if(binding.phase!=="settled"||binding.abortRequested||binding.seat!=="implementer"||
        prepared?.action.type!=="implementation_finished"||prepared.action.taskId!==binding.taskId||
        !isProjectLane(this.launchFor(binding).verification)||proof.generation!==this.verificationEpoch(binding)||
        this.qualityReceipt(binding,"verification-v1")!==undefined)
      throw Error("Project failure does not match this writer");
    if(proof.state==="retired"){
      if(JSON.stringify(this.retirement(binding))!==JSON.stringify(proof))
        throw Error("No matching shutdown authority for this interruption");
      this.recordQuality(binding,"project-retired-v1",JSON.stringify(checkedRetired(proof,prepared.action.headSha)));
      return this.preparedTransition(binding)!;
    }
    const skipped=proof.state==="unissued";
    if(this.retirement(binding) || this.qualityReceipt(binding,skipped?"project-failure-v1":"project-unissued-v1")!==undefined)
      throw Error("Conflicting project rejection");
    if(skipped)this.recordQuality(binding,"project-unissued-v1",JSON.stringify(checkedUnissued(proof,prepared.action.headSha)));
    else this.recordQuality(binding,"project-failure-v1",JSON.stringify(checkedNegative(proof,prepared.action.headSha)));
    return this.preparedTransition(binding)!;
  }
  prepareTransition(binding:AgentBinding,kind:string,action:WorkflowAction,
    details:string):PreparedTransition{
    if(!binding.sessionId)throw new Error("Cannot prepare unassigned Run");
    str(kind,60);str(details,3500);
    const old=this.preparedTransition(binding);
    if(old){
      if(old.kind!==kind)throw new Error("Prepared Run kind mismatch");
      return old;
    }
    this.db.prepare(`INSERT INTO autopilot_prepared(
      scope,workflow_id,run_id,session_id,kind,action_json,details,created_at)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(scope,workflow_id,run_id) DO NOTHING`)
      .run(automationScope(binding.projectId,binding.orchestraWorkspaceId),
        binding.workflowId,binding.runId,binding.sessionId,kind,
        JSON.stringify(action),details,new Date().toISOString());
    const prepared=this.preparedTransition(binding);
    if(!prepared||prepared.kind!==kind)throw new Error("Prepared Run transition conflicted");
    return prepared;
  }
  sealEvidence(binding:AgentBinding,kind:string,text:string):EvidenceReceipt{
    if(!binding.sessionId)throw new Error("Cannot persist evidence without a Session");
    str(kind,60);str(text,3500);
    const ref="sha256:"+createHash("sha256").update(JSON.stringify([
      binding.projectId,binding.orchestraWorkspaceId,binding.workflowId,
      binding.runId,binding.sessionId,kind,text])).digest("hex");
    const scope=automationScope(binding.projectId,binding.orchestraWorkspaceId);
    const at=new Date().toISOString();
    this.db.prepare(`INSERT INTO autopilot_evidence
      (scope,workflow_id,run_id,session_id,ref,kind,text,created_at) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(scope,workflow_id,run_id) DO NOTHING`)
      .run(scope,binding.workflowId,binding.runId,binding.sessionId,ref,kind,text,at);
    const receipt=this.evidence(binding);
    if(!receipt||receipt.ref!==ref||receipt.sessionId!==binding.sessionId)
      throw new Error("Conflicting evidence for same Run");
    return receipt;
  }
  evidence(binding:AgentBinding):EvidenceReceipt|undefined {
    const row=this.db.prepare(`SELECT ref,run_id AS runId,session_id AS sessionId,
      kind,text,created_at AS createdAt FROM autopilot_evidence
      WHERE scope=? AND workflow_id=? AND run_id=?`)
      .get(automationScope(binding.projectId,binding.orchestraWorkspaceId),
        binding.workflowId,binding.runId) as EvidenceReceipt|undefined;
    return row;
  }
}
