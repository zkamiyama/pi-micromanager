/** Own the Studio state lock, validate persisted settings, then admit local operations. */

import {chmodSync,readdirSync,lstatSync} from "node:fs";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import type {HostContext,ControlPlane,WorkspaceAuthority,WorkspaceResolver} from "./contract.js";
import {createControlPlane,quickSettingsEdit,type ControlOptions} from "./control-plane.js";
import {parseProductionPolicy,installProductionPolicy,assertProductionProject,
  assertProductionConfig,assertProductionModel} from "../security/policy.js";
import {acquireStateOwner} from "../security/state-owner.js";
import {guardedHostExecution,type HostRequest} from "../security/host-execution.js";
import {assertWorkspaceBoundary} from "../security/workspace-boundary.js";
import {assertStateActivation,persistProductionMode,assertLocalOwnerState} from "../security/state-mode.js";
import {validateModelAuthFile} from "../security/auth-source.js";
import {parseAutopilotConfig,AutopilotLedger} from "../automation/ledger.js";
import {QuickLaunchLedger,parseQuickProfile} from "../automation/quick-launch.js";
import {WorkflowStore} from "../core/store.js";
import {inspectStorage,assertStorageAdmission} from "../security/storage-admission.js";
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
export async function openControlPlane(host:HostContext,options:ControlOptions):Promise<ControlPlane> {
  host.lifetimeSignal.throwIfAborted();
  const policy=parseProductionPolicy(host.settings.productionSecurity);
  if(policy?.modelAuthFile)validateModelAuthFile(policy.modelAuthFile,
    [...policy.projectRoots,host.dataDirectory,host.packageRoot]);
  const owner=policy?await acquireStateOwner(host.dataDirectory):undefined;
  let uninstall:()=>void=()=>{};
  const shutdown=new AbortController();
  const signal=AbortSignal.any([host.lifetimeSignal,shutdown.signal,...(owner?[owner.lost]:[])]);
  let generations:DatabaseSync|undefined;
  // Capture an immutable cross-workflow control-generation snapshot at Git
  // invocation, and compare it AFTER asynchronous repository inspection.
  // This deliberately invalidates unrelated in-flight Git operations on an
  // operator transition rather than allowing a stale push/merge.
  const snapshotGenerations=()=>{
    if(!generations)throw new Error("Production operation-generation ledger unavailable");
    return JSON.stringify(generations.prepare(
      "SELECT scope,workflow_id,enabled,generation FROM autopilots ORDER BY scope,workflow_id").all());
  };
  const captureFence=(request:HostRequest)=>{
    signal.throwIfAborted();owner?.assertHeld();
    const captured=policy?snapshotGenerations():undefined;
    return ()=>{
      signal.throwIfAborted();owner?.assertHeld();
      // Capacity may change while asynchronous Git config inspection runs.
      // Recheck before new Worktree allocation, never while only inspecting it.
      if(policy&&["git","/usr/bin/git"].includes(request.file)&&
        request.args?.[2]==="worktree"&&request.args?.[3]==="add")
        assertStorageAdmission(host.dataDirectory,policy.storage);
      signal.throwIfAborted();owner?.assertHeld();
      if(policy&&snapshotGenerations()!==captured)
        throw new Error("Operator control generation changed during Git preflight");
    };
  };
  let failedActivationCleanup:(()=>Promise<void>)|undefined;
  try{
    signal.throwIfAborted();
    assertStateActivation(host.dataDirectory,Boolean(policy));
    assertLocalOwnerState(host.dataDirectory,policy?.mode==="local-owner");
    if(typeof options?.workspaces?.resolve!=="function")throw new Error("A workspace resolver is required");
    if(policy&&(options.sessions||options.events))throw new Error("Native sessions are forbidden in production");
    if(Boolean(options.sessions)!==Boolean(options.events))throw new Error("Native session transport is incomplete");
    if(policy){owner?.assertHeld();persistProductionMode(host.dataDirectory);}
    if(policy)uninstall=installProductionPolicy(host.dataDirectory,policy);
    const workspaces:WorkspaceResolver={
      async resolve({projectId,workspaceId}){
        signal.throwIfAborted();
        const result=await options.workspaces.resolve({projectId,workspaceId});
        signal.throwIfAborted();
        if(result.project.id!==projectId||result.workspace.id!==workspaceId||
           result.workspace.projectId!==projectId)
          throw new Error("Workspace authority does not match its selected project");
        if(policy)assertWorkspaceBoundary(policy,result.project.path,result.workspace.path,
          host.dataDirectory,host.packageRoot);
        return result;
      },
    };
    const backend=createControlPlane({...host,lifetimeSignal:signal,
      execFile:guardedHostExecution(host.execFile,policy,captureFence)},{...options,workspaces});
    let disposal:Promise<void>|undefined;
    let draining=false;
    const requestsInFlight=new Set<Promise<unknown>>();
    const dispose=():Promise<void>=>{
      if(!disposal){
        draining=true;
        signal.removeEventListener("abort",onLifetimeEnd);
        shutdown.abort();
        disposal=(async()=>{
        // A request that entered before owner loss may still be in asynchronous
        // preflight. Join it before backend DBs close and before releasing flock.
        await Promise.allSettled([...requestsInFlight]);
        // Never release the state lock if active workers could not be joined.
        await backend.dispose();
        generations?.close();
        uninstall();
        await owner?.release();
      })();
      }
      return disposal;
    };
    const onLifetimeEnd=()=>{
      void dispose().catch(()=>
        host.logger.error("Control-plane shutdown failed; ownership retained for safety"));
    };
    signal.addEventListener("abort",onLifetimeEnd,{once:true});
    if(signal.aborted)onLifetimeEnd();
    failedActivationCleanup=dispose;
    signal.throwIfAborted();
    if(policy){
      generations=new DatabaseSync(join(host.dataDirectory,"autopilot.sqlite"),
        {readOnly:true,allowExtension:false});
      for(const name of readdirSync(host.dataDirectory))if(/\.sqlite(?:-(?:wal|shm))?$/.test(name)){
        const file=join(host.dataDirectory,name),s=lstatSync(file);
        if(!s.isFile()||s.nlink!==1)throw new Error("Unexpected SQLite alias during activation");
        chmodSync(file,0o600);
      }
      const ledger=new AutopilotLedger(join(host.dataDirectory,"autopilot.sqlite"));
      const workflows=new WorkflowStore(join(host.dataDirectory,"workflows.sqlite"));
      const quick=new QuickLaunchLedger(join(host.dataDirectory,"quick-launch.sqlite"));
      try{
        for(const record of ledger.listEnabled())assertProductionConfig(policy,record.config,
          workflows.get(record.projectId,record.orchestraWorkspaceId,record.workflowId).definition);
        for(const goal of quick.pending())assertProductionConfig(policy,goal.profile.config,
          {permissions:goal.profile.permissions});
      }finally{quick.close();workflows.close();ledger.close();}
    }
    signal.throwIfAborted();
    backend.start();
    const {request}=backend;
    function assertScope(ctx:WorkspaceAuthority & {signal:AbortSignal}){
      if(draining)throw new Error("Control plane is stopping");
      signal.throwIfAborted();
      ctx.signal.throwIfAborted();
      if(ctx.project.id!==ctx.workspace.projectId)throw Error("Mismatched workspace scope");
      if(policy)assertProductionProject(policy,ctx.project.path);
    }
    return {
      watchActivity(ctx){
        assertScope(ctx);
        return backend.watchActivity(ctx);
      },
      async request(ctx){
        assertScope(ctx);
        const flight=(async()=>{
        if(ctx.operation==="security.capacity"){
          if(!policy)return {status:"not-enforced",reason:"production-profile-required",hardQuotaVerified:false};
          const capacity=inspectStorage(host.dataDirectory,policy.storage);
          return {...capacity,limits:{...capacity.limits}};
        }
        if(ctx.operation==="security.readiness")return {
          mode:policy?.mode??"compatibility",
          supportedAutomation:policy?"durable-only":"legacy-not-supported",
          nativeSessionLifecycle:"human-owned",
          publicationAuthority:policy?.mode==="local-owner"?"owner-preauthorized-exact-destination":"per-operation",
          admissionPolicy:policy?"host-enforced":"not-production",
          controlPlaneOwnership:owner&&!owner.lost.aborted?"locked":"not-enforced",
          workerTools:policy?"sandbox-only-with-fixed-git-broker":"unconfined-compatibility",
          testExecution:policy?"sandbox-only":"operator-configurable",
          ...(policy?{buildNetwork:policy.mode==="local-owner"?"host":"isolated",
            buildEnvironment:policy.mode==="local-owner"?"inherited":"minimal"}:{}),
          universalSafetyGuarantee:false,
          // Evidence statuses distinguish enforced code-level controls from
          // operator/deployment facts. No application result certifies the host.
          checks:[
            {id:"host-policy",status:policy?"pass":"fail",
              evidence:policy?"Host production profile parsed and installed":"Compatibility mode is not production isolation"},
            {id:"state-owner",status:owner&&!owner.lost.aborted?"pass":"not-verified",
              evidence:owner&&!owner.lost.aborted?"Local OS flock descriptor retained by this server":"Exclusive production ownership not established"},
            {id:"worker-isolation-on-deployment-host",status:"not-verified",
              evidence:"GitHub runner isolation is not evidence for the deployed host"},
            {id:"ingress-auth-and-tls",status:"not-verified",
              evidence:"Ingress authentication, TLS and operator authorization need external review"},
            {id:"resource-and-spend-quotas",status:"not-verified",
              evidence:"cgroup, filesystem and provider billing limits need operator evidence"},
            {id:"external-recovery",status:"not-verified",
              evidence:"External Git, provider and hosted-session reconciliation needs an offline drill"},
            {id:"independent-security-review",status:"not-verified",
              evidence:"No independent deployment security attestation is recorded"},
          ],
          notVerified:["deployment authentication/TLS","OS and kernel patch status","cgroup and disk quotas",
            "provider billing ceiling","external-state restore drill","independent security review"],
        };
        if(policy){
          // A confirmed resume through the reporting channel must pass the
          // same production configuration and storage gates as a direct start.
          const resumeReport=ctx.operation==="auto.report.answer"&&object(ctx.input)&&ctx.input.choice==="resume";
          if(resumeReport||["auto.start","auto.propose","auto.quick.start","auto.worktree.create","auto.recover.unstarted"].includes(ctx.operation))
            assertStorageAdmission(host.dataDirectory,policy.storage);
          if(["agents.create","agents.attach","agents.configure"].includes(ctx.operation))
            throw new Error("Manual native Pi execution is forbidden in production");
          const input=ctx.input;
          if(ctx.operation==="auto.propose"){
            if(!object(input)||input.runtime!==undefined&&input.runtime!=="durable")throw new Error("Production requires Durable planning");
            assertProductionModel(policy,{provider:String(input.provider),model:String(input.model)});
          }
          if(ctx.operation==="auto.configure"){
            if(!object(input)||typeof input.workflowId!=="string")throw new Error("Workflow configuration required");
            const workflow=await request({...ctx,operation:"get",input:input.workflowId});
            assertProductionConfig(policy,parseAutopilotConfig(input.config),object(workflow)?workflow.definition:undefined);
          }
          if(resumeReport||ctx.operation==="auto.start"){
            if(!object(input)||typeof input.workflowId!=="string")throw new Error("Workflow identity required");
            const record=await request({...ctx,operation:"auto.status",input:{workflowId:input.workflowId}});
            const workflow=await request({...ctx,operation:"get",input:input.workflowId});
            assertProductionConfig(policy,object(record)?record.config:undefined,object(workflow)?workflow.definition:undefined);
          }
          if(ctx.operation==="auto.quick.configure"){
            const profile=parseQuickProfile(quickSettingsEdit(input).profile);assertProductionConfig(policy,profile.config,{permissions:profile.permissions});
          }
          if(ctx.operation==="auto.quick.start"){
            const status=await request({...ctx,operation:"auto.quick.status",input:null});
            const profile=object(status)?status.profile:undefined;
            assertProductionConfig(policy,object(profile)?profile.config:undefined,{permissions:object(profile)?profile.permissions:undefined});
          }
        }
        return request(ctx);
        })();
        requestsInFlight.add(flight);
        try{return await flight;}finally{requestsInFlight.delete(flight);}
      },
      dispose,
    };
  }catch(error){
    if(failedActivationCleanup){
      // A failed join must not hand the lock to another control plane.
      try{await failedActivationCleanup();}catch{
        host.logger.error("Activation cleanup failed; ownership retained for safety");
      }
    }else{uninstall();await owner?.release();}
    throw error;
  }
}
