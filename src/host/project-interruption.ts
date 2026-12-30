/** Reconcile only the original revoked reservation. Never run the check
 * or classify the writer's prose. A live host probe is not a human reply. */
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {observedRetirement,type AutopilotLedger,type AutopilotRecord,type RetiredProject} from "../automation/ledger.js";
import {localPermissions,type WorkflowPermissions} from "../core/permissions.js";
import type {AgentBinding} from "../runtime/registry.js";
import type {DurableRunHost} from "../runtime/durable-runner.js";
import type {LocalWindowsBuild} from "../runtime/windows-tools.js";
import type {InterruptedCheck} from "../automation/report-projection.js";
import {digest, ticketFor, windowsEvidence, windowsSnapshot} from "../security/windows-broker.js";
import {productionPolicy} from "../security/policy.js";
import {localGit} from "../security/git-broker.js";
import {failureProof} from "../automation/counsel.js";

function requireProof(value:unknown):asserts value{
  if(!value)throw Error("Interrupted project check changed. Inspect the original job; do not replay.");
}

export function automaticInspection(r:AutopilotRecord, permissions:WorkflowPermissions|undefined){
  const c=r.config;
  return !!(c.quality && c.recovery && c.managedWorktrees && c.runtime==="durable" &&
    c.test.execution==="sandbox" && !c.publication && !c.finalization && !c.automaticDiagnosis &&
    isDeepStrictEqual(permissions,localPermissions(true)));
}

export async function inspectInterruption(x:{
  r:AutopilotRecord; b:AgentBinding; cwd:string; dataDirectory:string; signal:AbortSignal;
  broker:LocalWindowsBuild; ledger:AutopilotLedger; durable:DurableRunHost; current:()=>boolean;
}) {
  const {r,b,cwd,dataDirectory,signal,broker,ledger,durable}=x;
  const policy=productionPolicy(dataDirectory),lane="project-exclusive-v1";
  const control=()=>{signal.throwIfAborted();ledger.assertCurrent(r,r.enabled);
    requireProof(x.current() && productionPolicy(dataDirectory)===policy);};
  control();
  requireProof(policy?.mode==="local-owner" && broker.kind==="project" && broker.interrupted && broker.retire &&
    r.config.runtime==="durable" && r.config.managedWorktrees && r.config.workspaces[b.taskId]===b.workspaceId &&
    b.seat==="implementer" && b.phase==="settled" && !b.abortRequested && b.sessionId && !r.settling &&
    b.projectId===r.projectId && b.orchestraWorkspaceId===r.orchestraWorkspaceId && b.workflowId===r.workflowId);
  const generation=ledger.verificationEpoch(b), launch=ledger.launchFor(b), prepared=ledger.preparedTransition(b);
  const local=ledger.qualityReceipt(b,"verification");
  const priorEvidence=ledger.evidence(b);
  requireProof((generation<r.generation || (r.enabled && generation===r.generation)) &&
    launch.kind==="implementation" && launch.verification===lane &&
    launch.contract && launch.contract.version===r.config.quality?.version && launch.model.provider!=="agy" &&
    (["projectId","orchestraWorkspaceId","workflowId","taskId","seat","workspaceId","runId"] as const)
      .every(k=>launch[k]===b[k]) && local && prepared?.action.type==="implementation_finished" &&
    prepared.action.taskId===b.taskId &&
    (!priorEvidence || (r.enabled && !!ledger.qualityReceipt(b,"project-retired-v1") &&
      priorEvidence.sessionId===b.sessionId && priorEvidence.kind===prepared.kind && priorEvidence.text===prepared.details)) &&
    ["verification-v1","project-failure-v1","project-unissued-v1"].every(k=>ledger.qualityReceipt(b,k)===undefined));
  const sha=prepared.action.headSha, passed:unknown=JSON.parse(local).passed;
  const original="implementation "+sha+" quality="+local+" file=";
  requireProof(typeof passed==="boolean" &&
    (ledger.qualityReceipt(b,"project-retired-v1")===undefined
      ? passed===prepared.action.testsPassed && prepared.details.startsWith(original)
      : !prepared.action.testsPassed && prepared.details.includes(original)));
  if(!passed && r.config.recovery)requireProof(ledger.qualityReceipt(b,"rework-failure-v1")===
    failureProof(b,launch.contract.attempt,prepared.action,prepared.details));

  const root=join(dataDirectory,"project-checks"), scope={...b,generation};
  const key=await windowsSnapshot(cwd,scope,policy,signal,lane);
  const ticket=ticketFor(key),trust=broker.verificationTrust(key), saved=windowsEvidence(root,key);
  requireProof(key.sha===sha && saved.state==="no receipt" && saved.phase==="revoked" && saved.ticket===ticket);
  // Only settlement after a durable decision can encounter a previously
  // archived marker (e.g. a crash between resource and workflow writes).
  const entry=broker.interrupted(root,key,b.runId,trust,r.enabled?undefined:false);
  const git=await localGit(cwd,["--literal-pathspecs","ls-tree","-z",sha,"--",entry],signal);
  const row=/^(?:100644|100755) blob ([0-9a-f]{40})\t([^\0]+)\0$/.exec(git.stdout);
  requireProof(!git.exitCode && !git.truncated && !git.stderr && row?.[1] && row[2]===entry);
  const source={cwd,blob:row[1]};
  const inventory=await durable.interruptedProjectProof(b,cwd,entry);
  requireProof(ticketFor(await windowsSnapshot(cwd,scope,policy,signal,lane))===ticket);
  const job=digest(JSON.stringify([ticket,trust,entry,b.runId]));
  const target:InterruptedCheck={taskId:b.taskId,runId:b.runId,sha,ticket,generation,job,
    proof:digest(JSON.stringify([job,b.sessionId,inventory,local,source.blob]))};
  const recheck=()=>{
    control();
    requireProof(ledger.verificationEpoch(b)===generation && broker.verificationTrust(key)===trust &&
      isDeepStrictEqual(ledger.preparedTransition(b),prepared) &&
      broker.interrupted!(root,key,b.runId,trust,r.enabled?undefined:false,source)===entry);
  };
  recheck();
  async function inspect(preview:boolean, eligible:()=>boolean) {
    requireProof(preview===!r.enabled && eligible() && broker.inspectResources);
    const saved=ledger.retirement(b);
    requireProof(!saved || (saved.inspection &&
      isDeepStrictEqual(saved,observedRetirement(target,saved.inspection))));
    if (saved && !preview) {
      // A crash after the archive cannot justify acquiring a new resource
      // or touching a successor's lease. Re-read the exact archived ticket.
      let archived=false;
      try { archived=broker.interrupted!(root,key,b.runId,trust,true,source)===entry; }
      catch { requireProof(broker.interrupted!(root,key,b.runId,trust,false,source)===entry); }
      if(archived) {
        recheck();
        requireProof(eligible() && isDeepStrictEqual(ledger.retirement(b),saved));
        return saved;
      }
    }
    let receipt:RetiredProject|undefined;
    await broker.inspectResources(root,key,b.runId,trust,cwd,preview,(actual,observation)=>{
      recheck();
      requireProof(actual===entry && eligible() && !receipt && isDeepStrictEqual(ledger.retirement(b),saved));
      receipt=observedRetirement(target,observation);
      requireProof(!saved || isDeepStrictEqual(receipt,saved));
      if(!preview){
        // Commit before moving the interlock. A lost rename still needs a
        // fresh, matching observation; the stored intent alone is not enough.
        ledger.recordQuality(b,"project-quiescence-v1",JSON.stringify(receipt));
        requireProof(isDeepStrictEqual(ledger.retirement(b),receipt));
      }
      return true;
    });
    recheck();
    requireProof(receipt && eligible() && broker.interrupted!(root,key,b.runId,trust,!preview,source)===entry &&
      isDeepStrictEqual(ledger.retirement(b),preview?saved:receipt));
    return receipt;
  }
  return {target,recheck,inspect,async archive(authorized:()=>boolean){
    requireProof(r.enabled && authorized());
    await broker.retire!(root,key,b.runId,trust,actual=>{
      recheck();return actual===entry && authorized();
    });
    recheck();
    requireProof(authorized() && broker.interrupted!(root,key,b.runId,trust,true,source)===entry);
  }};
}
