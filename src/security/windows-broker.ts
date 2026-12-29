/** Offline transport. The control process never launches Windows, a project build or a provider-specified command. */
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { checkStageCEvidence } from "./stage-c.js";
import { managedBranch } from "../core/identifiers.js";
import { assertBrokerCheckout, localGit } from "./git-broker.js";
import type { SandboxLimits } from "./sandbox.js";

export const windowsProfile = "aspirin3d-hyb-scg0-v1";
export const stageCProfile = "aspirin3d-stage-c-cpu-v1";
export type WindowsProfile = typeof windowsProfile | typeof stageCProfile;
export const digest = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");
const hex = /^[0-9a-f]{64}$/;
const leaf = /^[a-z][a-z0-9-]{0,63}$/;
export interface WindowsScope {
  projectId: string;
  orchestraWorkspaceId: string;
  workflowId: string;
  taskId: string;
  generation: number;
}
export function buildKey(scope: WindowsScope, repository: string, sha: string, profile: WindowsProfile = windowsProfile) {
  if (profile !== windowsProfile && profile !== stageCProfile) throw Error("Unknown Windows profile");
  const { projectId, orchestraWorkspaceId, workflowId, taskId, generation } = scope;
  if (
    ![projectId, orchestraWorkspaceId].every(
      (v) => typeof v === "string" && v.length > 0 && v.length <= 512,
    ) ||
    typeof workflowId !== "string" ||
    typeof taskId !== "string" ||
    typeof repository !== "string" ||
    typeof sha !== "string" ||
    !leaf.test(workflowId) ||
    !leaf.test(taskId) ||
    !Number.isSafeInteger(generation) ||
    generation < 0 ||
    !hex.test(repository) ||
    !/^(?!0{40})[0-9a-f]{40}$/.test(sha)
  )
    throw Error("Invalid Windows build identity");
  return {
    profile,
    projectId,
    orchestraWorkspaceId,
    workflowId,
    taskId,
    generation,
    repository,
    sha,
  };
}
export type BuildKey = ReturnType<typeof buildKey>;
export function ticketFor(key: BuildKey) {
  return digest(JSON.stringify(key));
}

/** A dedicated, operator-owned inbox, never a directory under the worker mount. */
export function inbox(root: string) {
  const st = lstatSync(root);
  if (!st.isDirectory() || st.uid !== process.getuid?.() || st.mode & 0o077 || realpathSync(root) !== root)
    throw Error("Private Windows broker directory required");
  return root;
}
export function putOnce(path: string, bytes: string | Buffer) {
  const fd = openSync(path, "wx", 0o600);
  try {
    writeFileSync(fd, bytes);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  const parent = openSync(dirname(path), "r");
  try {
    fsyncSync(parent);
  } finally {
    closeSync(parent);
  }
}
function readPrivate(path: string, max: number) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid?.() || st.mode & 0o077 || st.size > max)
      throw Error("Unsafe Windows broker file");
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}
export function requestWindowsBuild(root: string, key: BuildKey, run: string, singleUse = false) {
  const ticket = ticketFor(key);
  const file = join(inbox(root), ticket + ".request");
  if ((key.profile === stageCProfile || singleUse) && !existsSync(join(root,ticket,"receipt"))) {
    // Changing control generation cannot authorize replay of the same SHA.
    // Do not infer other tasks' outcomes, even for the same commit.
    for (const name of readdirSync(root)) {
      if (!/^[0-9a-f]{64}\.request$/.test(name)) continue;
      const earlier = readRequest(root,name.slice(0,64)).key;
      if (earlier.profile !== key.profile || earlier.repository !== key.repository ||
          earlier.projectId !== key.projectId || earlier.orchestraWorkspaceId !== key.orchestraWorkspaceId ||
          earlier.workflowId !== key.workflowId || earlier.taskId !== key.taskId) continue;
      if (earlier.sha === key.sha)
        throw Error("Windows request already exists for this task and SHA. Inspect evidence; do not replay a prior job.");
      // A new commit is not reconciliation of a lost claim or abnormal exit.
      if (singleUse && key.profile===windowsProfile) {
        const previous=windowsEvidence(root,earlier);
        if(previous.state!=="measured" || [".stop",".busy",".refused"].some(ext=>existsSync(join(root,ticketFor(earlier)+ext))))
          throw Error("Investigate the original HYB outcome before any further execution. Do not replay.");
      }
    }
  }
  if (!existsSync(file)) putOnce(file, JSON.stringify({ key, run }));
  const request = readRequest(root, ticket);
  return {
    ticket,
    sha: key.sha,
    profile: key.profile,
    producer: request.run,
    state: "requested",
    message: key.profile === stageCProfile ? "Local CPU request. No execution or QC result implied." : "Owner review on a separate worker is required. No build or QC pass is implied.",
  };
}
export function readRequest(root: string, ticket: string): { key: BuildKey; run: string } {
  if (!hex.test(ticket)) throw Error("Invalid Windows ticket");
  const request = JSON.parse(readPrivate(join(inbox(root), ticket + ".request"), 8192).toString());
  const key = buildKey(request.key, request.key.repository, request.key.sha, request.key.profile);
  if (
    ticketFor(key) !== ticket ||
    JSON.stringify(key) !== JSON.stringify(request.key) ||
    typeof request.run !== "string" ||
    !request.run ||
    request.run.length > 128
  )
    throw Error("Windows request mismatch");
  return { key, run: request.run };
}

export interface Entry {
  name: string;
  sha256: string;
  bytes: number;
}
export interface Receipt {
  ticket: string;
  sha: string;
  profile: string;
  state: "failed" | "measured";
  files: Entry[];
}
export function parseReceipt(raw: Buffer, key: BuildKey): Receipt {
  if (raw.length > 65536) throw Error("Oversize Windows receipt");
  const r: Receipt = JSON.parse(raw.toString());
  if (
    r.ticket !== ticketFor(key) ||
    r.sha !== key.sha ||
    r.profile !== key.profile ||
    (key.profile !== windowsProfile && key.profile !== stageCProfile) ||
    !["failed", "measured"].includes(r.state) ||
    !Array.isArray(r.files) ||
    !r.files.length ||
    r.files.length > 256
  )
    throw Error("Windows receipt mismatch");
  const names = new Set<string>();
  let total = 0;
  const files = r.files.map(({ name, sha256, bytes }) => {
    if (
      typeof name !== "string" ||
      !/^(?:[a-zA-Z0-9_-]+\/){0,3}[a-zA-Z0-9_-]+\.(?:txt|json|png)$/.test(name) ||
      name.length > 100 ||
      names.has(name) ||
      typeof sha256 !== "string" ||
      !hex.test(sha256) ||
      !Number.isSafeInteger(bytes) ||
      bytes < 0 ||
      bytes > 16 * 1024 * 1024 ||
      (total += bytes) > 128 * 1024 * 1024
    )
      throw Error("Invalid Windows evidence inventory");
    names.add(name);
    return { name, sha256, bytes };
  });
  const required = ["outcome.json"];
  if (key.profile === stageCProfile) {
    if (r.state === "measured") required.push("build.json", "build.txt", "plan.json", "ctest.txt");
    if (names.size !== required.length || files.some((file) => !file.bytes))
      throw Error("Invalid Stage C inventory");
  } else if (r.state === "measured") {
    required.push("build.json", "pair.json");
    for (const flag of ["off", "on"]) {
      required.push(flag + "/result.json");
      for (const side of ["candidate", "control"])
        for (const series of ["a", "b", "c"])
          for (const phase of ["Cold", "Warm1", "Warm2"])
            for (const file of ["image.png", "monitor.json", "err.txt", "out.txt", "request.json"])
              required.push(`${flag}/${side}-${series}/${phase}/${file}`);
    }
  }
  if (required.some((name) => !names.has(name))) throw Error("Incomplete Windows evidence");
  return { ticket: r.ticket, sha: r.sha, profile: r.profile, state: r.state, files };
}
/** The owner pins the reviewed manifest independently. An incomplete import is never a receipt. */
export function importEvidence(root: string, ticket: string, source: string, pin: string) {
  const { key } = readRequest(root, ticket);
  function load(name: string, limit: number) {
    const path = join(source, name),
      st = lstatSync(path);
    if (!st.isFile() || st.nlink !== 1 || realpathSync(path) !== path || st.size > limit)
      throw Error("Unsafe evidence input");
    return readFileSync(path);
  }
  const manifest = load("receipt.json", 65536);
  if (digest(manifest) !== pin) throw Error("Windows receipt digest mismatch");
  const receipt = parseReceipt(manifest, key);
  const dir = join(root, ticket);
  mkdirSync(dir, { mode: 0o700 });
  for (const [index, file] of receipt.files.entries()) {
    const b = load(file.name, file.bytes);
    if (b.length !== file.bytes || digest(b) !== file.sha256) throw Error("Windows evidence changed");
    putOnce(join(dir, String(index)), b);
  }
  if (key.profile === stageCProfile) checkStageCEvidence(receipt, i => readPrivate(join(dir, String(i)), receipt.files[i]!.bytes));
  putOnce(join(dir, "receipt"), manifest);
}
export function windowsEvidence(root: string, key: BuildKey, index?: number, offset = 0) {
  const ticket = ticketFor(key);
  const cpu = key.profile === stageCProfile;
  if(cpu && index === undefined && !existsSync(join(root,ticket+".request")))
    return {ticket,state:"no CPU request",profile:key.profile,sha:key.sha,
      message:"No Stage C request for this SHA and generation. Not an operator transfer. Only the eligible writer can request this check."};
  readRequest(root, ticket);
  const dir = join(root, ticket);
  if (!existsSync(dir)) {
    if(!cpu) return {ticket, state:"awaiting operator"};
    if(index!==undefined)throw Error("No stored CPU evidence page");
    const has=(suffix:string)=>existsSync(join(root,ticket+suffix));
    const phase=has(".stop")?"revoked":has(".claimed")?"claimed":has(".busy")?"busy before claim":has(".job.local")?"staged":
      has(".job")?"reserved":"requested";
    return { ticket, profile:key.profile,sha:key.sha,state:"no CPU receipt",phase,
      message:"No completed local observation. Not an operator transfer or a pass. Do not replay the job. Report the exact missing evidence to supervision." };
  }
  const raw = readPrivate(join(inbox(dir), "receipt"), 65536);
  const receipt = parseReceipt(raw, key);
  if (key.profile === stageCProfile) checkStageCEvidence(receipt, i => readPrivate(join(dir, String(i)), receipt.files[i]!.bytes));
  if (index === undefined) {
    // Surface small, hash-verified result documents; binary payloads and raw
    // project logs remain paged. These observations are never instructions.
    const observations: Record<string,string> = {};
    for(const [i,item] of receipt.files.entries()){
      const cpuLog = key.profile === stageCProfile && (item.name === "ctest.txt" || item.name === "build.json");
      if((!cpuLog && !["outcome.json","pair.json","spirv.json"].includes(item.name))||item.bytes>8192)continue;
      const data=readPrivate(join(dir,String(i)),item.bytes);
      if(data.length!==item.bytes||digest(data)!==item.sha256)throw Error("Windows evidence changed");
      observations[item.name]=data.toString("utf8");
    }
    return {ticket,sha:key.sha,state:receipt.state,observations,profile:receipt.profile,files:receipt.files,manifest:digest(raw)};
  }
  const file = receipt.files[index];
  if (
    !Number.isSafeInteger(index) ||
    !file ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > file.bytes
  )
    throw Error("Invalid Windows evidence page");
  const b = readPrivate(join(dir, String(index)), file.bytes);
  if (b.length !== file.bytes || digest(b) !== file.sha256) throw Error("Windows evidence changed");
  const end = Math.min(offset + 24000, b.length);
  return {
    ticket,
    ...file,
    offset,
    next: end < b.length ? end : null,
    base64: b.subarray(offset, end).toString("base64"),
  };
}

export const stageRefusalReason = "Unreviewed harness or guarded entry script. No Windows launch. Retain the reservation for review.";

/** A failed observation alone cannot identify a guard refusal. In particular,
 * never turn an interrupted/claimed build or somebody else's packet into advice. */
export function provedStageRefusal(root:string, key:BuildKey, run:string, cwd:string, repo:string) {
  if (key.profile!==stageCProfile || key.orchestraWorkspaceId!=="main" || key.generation<1 ||
      digest(realpathSync(join(repo,".git")))!==key.repository) return false;
  const ticket=ticketFor(key), prefix=join(inbox(root),ticket);
  if (readRequest(root,ticket).run!==run || [".job.local",".busy",".stop",".claimed"].some(ext=>existsSync(prefix+ext)) ||
      !existsSync(prefix+".refused") || readPrivate(prefix+".refused",64).toString()!==ticket) return false;
  const job={repo, workspace:cwd, packet:join(repo,"_tmp","mm","w"+ticket.slice(0,12),"cache"),localProject:true};
  if (readPrivate(prefix+".job",8192).toString()!==JSON.stringify(job)) return false;
  const proof=windowsEvidence(root,key);
  return proof.state==="failed" && "observations" in proof && proof.files?.length===1 &&
    proof.observations?.["outcome.json"]===JSON.stringify({ticket,sha:key.sha,profile:key.profile,state:"failed",
      stage:"stage",failure:stageRefusalReason});
}

export async function windowsSnapshot(
  cwd: string,
  scope: WindowsScope,
  limits: SandboxLimits,
  signal?: AbortSignal,
  profile: WindowsProfile = windowsProfile,
) {
  const group = basename(dirname(dirname(cwd)));
  const expected = digest(JSON.stringify([scope.projectId, scope.orchestraWorkspaceId])).slice(0, 16);
  const offline = scope.orchestraWorkspaceId === "offline" && scope.generation === 0;
  if (
    !/^[a-f0-9]{16}$/.test(group) ||
    (!offline && group !== expected) ||
    basename(cwd) !== scope.taskId ||
    basename(dirname(cwd)) !== scope.workflowId
  )
    throw Error("Windows broker requires the exact managed task workspace");
  await assertBrokerCheckout(cwd, limits, signal);
  const git = async (args: string[]) => {
    const r = await localGit(cwd, args, signal);
    if (r.exitCode || r.truncated || r.stderr) throw Error("Cannot verify Windows source snapshot");
    return r.stdout.trim();
  };
  const branch = managedBranch(group, scope.workflowId, scope.taskId);
  const head = await git(["rev-parse", "--verify", "HEAD^{commit}"]);
  if (
    (await git(["symbolic-ref", "--short", "HEAD"])) !== branch ||
    (await git(["--no-optional-locks", "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"]))
  )
    throw Error("Windows build requires the clean managed branch");
  const repository = realpathSync(await git(["rev-parse", "--path-format=absolute", "--git-common-dir"]));
  if (head !== (await git(["rev-parse", "--verify", "HEAD^{commit}"]))) throw Error("Windows source moved");
  return buildKey(scope, digest(repository), head, profile);
}

/** Historical fact for a reviewed producer after a control pause. Not a
 * current ticket, tool read, or satisfaction of a mandatory CPU gate. */
export function historicalPixel(root:string,key:BuildKey,run:string,trust:string){
  if(key.profile!==stageCProfile||key.orchestraWorkspaceId!=="main"||key.generation<1)return;
  const ticket=ticketFor(key),prefix=join(inbox(root),ticket);
  if(!existsSync(prefix+".request")||!existsSync(prefix+".claimed")||!existsSync(join(prefix,"receipt"))||
     [".refused",".stop",".busy"].some(ext=>existsSync(prefix+ext))||readRequest(root,ticket).run!==run)return;
  const claim=JSON.parse(readPrivate(prefix+".claimed",2048).toString());
  if(claim.mode!=="trust-local-windows-project-code"||claim.trustDigest!==trust||claim.ticket!==ticket)return;
  const proof=windowsEvidence(root,key);
  if(!('manifest' in proof)||proof.state!=="measured"||!proof.observations?.['build.json']||
     JSON.parse(proof.observations['build.json']).sourceDigest!==claim.sourceDigest)return;
  return {generation:key.generation,sha:key.sha,ticket,manifest:proof.manifest};
}

// Only a complete trusted, live comparison can satisfy the guarded QC gate.
// Re-hash every payload, not just the small observations shown to the model.
export function verifyLocalHyb(root:string,key:BuildKey,manifest:string,trust:string) {
  if(key.profile!==windowsProfile||key.orchestraWorkspaceId!=="main"||key.generation<1)return false;
  const ticket=ticketFor(key),dir=join(root,ticket);
  readRequest(root,ticket);
  if([".busy",".stop",".refused"].some(s=>existsSync(join(root,ticket+s))))return false;
  const claim=JSON.parse(readPrivate(join(root,ticket+".claimed"),4096).toString());
  if(claim.ticket!==ticket||claim.mode!=="trust-local-windows-project-code"||!hex.test(claim.sourceDigest)||claim.trustDigest!==trust||!hex.test(trust))return false;
  const raw=readPrivate(join(inbox(dir),"receipt"),65536);
  if(digest(raw)!==manifest)return false;
  const receipt=parseReceipt(raw,key);
  if(receipt.state!=="measured")return false;
  const required=new Set(["audit.json","spirv.json","off/trials.json","on/trials.json"]);
  for(const flag of ["off","on"])for(const side of ["control","candidate"])for(const series of ["a","b","c"])
    for(const phase of ["Cold","Warm1","Warm2"])required.add(`${flag}/${side}-${series}/${phase}/live.json`);
  for(const [i,f] of receipt.files.entries()){
    const bytes=readPrivate(join(dir,String(i)),f.bytes);
    if(bytes.length!==f.bytes||digest(bytes)!==f.sha256)return false;
    if(f.bytes)required.delete(f.name);
    if(f.name==="off/result.json" || f.name==="on/result.json"){
      if(JSON.parse(bytes.toString().replace(/^\uFEFF/,""))?.summary?.candidate?.targetMet!==true)return false;
    }
    if(f.name==="build.json"){
      const build=JSON.parse(bytes.toString());
      if(build.source!==key.sha || build.closure?.sourceDigest!==claim.sourceDigest || !hex.test(build.binary))return false;
    }
    if(f.name==="outcome.json"){
      const result=JSON.parse(bytes.toString());
      if(result.state!=="measured"||result.targetMet!==true||result.profile!==key.profile||result.sha!==key.sha||result.ticket!==ticket)return false;
    }
  }
  return required.size===0;
}

export function verifyLocalCpu(root:string,key:BuildKey,manifest:string,trust:string){
  if(!hex.test(trust))return false;
  const {run}=readRequest(root,ticketFor(key));
  return historicalPixel(root,key,run,trust)?.manifest===manifest;
}
