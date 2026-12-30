// Local owner host only. An inventory names resources, never executable
// checks, outcomes, permissions or a disposition. Do not load project code.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isProjectScript } from "../dist/core/verification-lane.js";
import { digest, ticketFor } from "../dist/security/windows-broker.js";

const hex = x => typeof x === "string" && /^[0-9a-f]{64}$/.test(x);
const file = x => typeof x === "string" && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,119}$/.test(x);
const exact = (x, fields) => x && typeof x === "object" && !Array.isArray(x) &&
  Object.keys(x).length === fields.split(" ").length && fields.split(" ").every(k=>Object.hasOwn(x,k));
const failure = () => Error("Current resource safety is not established");
function requireProof(value) { if (!value) throw failure(); }

function input(path, max, privateInput = false) {
  const st = lstatSync(path);
  requireProof(st.isFile() && st.nlink === 1 && st.size > 0 && st.size <= max &&
    realpathSync.native(path) === path &&
    (!privateInput || (st.uid === process.getuid() && !(st.mode & 0o077))));
  return readFileSync(path);
}

// Only a separately inspected, commit-specific local Windows Job protocol
// is supported. In particular a script containing a job name is not enough.
export function resources({key,entry,cwd}, pin) {
  requireProof(key.profile === "project-exclusive-v1" && typeof pin === "string" &&
    hex(pin.slice(0,64)) && pin[64] === ":" && isAbsolute(pin.slice(65)) && !pin.slice(65).startsWith(cwd+"/"));
  const data = input(pin.slice(65), 65536, true);
  requireProof(digest(data) === pin.slice(0,64));
  const list = JSON.parse(data);
  requireProof(exact(list,"pythonSha256 resources version") && list.version === 1 &&
    hex(list.pythonSha256) && Array.isArray(list.resources) && list.resources.length <= 64);
  const matches = list.resources.filter(x => x.repository === key.repository && x.sha === key.sha && x.entry === entry);
  const [s] = matches;
  requireProof(matches.length === 1 && exact(s,"entry files guard job journal layout prefix repository sha") &&
    isProjectScript(entry) && entry.endsWith(".py") && isProjectScript(s.guard) && s.guard !== entry &&
    typeof s.job === "string" && /^Global\\[a-zA-Z0-9_][a-zA-Z0-9_.-]{2,119}$/.test(s.job) &&
    file(s.prefix) && s.prefix.length >= 3 && file(s.journal) && Array.isArray(s.layout) &&
    s.layout.length <= 32 && s.layout.every(file) && s.layout.includes(s.journal) &&
    new Set(s.layout.map(v=>v.toLowerCase())).size === s.layout.length &&
    Object.hasOwn(s.files,entry) && Object.hasOwn(s.files,s.guard) && Object.keys(s.files).length <= 64);
  for (const [name,sha] of Object.entries(s.files)) {
    requireProof(name.length <= 256 && name.split("/").every(file) && hex(sha) &&
      digest(input(join(cwd,name),1024*1024)) === sha);
  }
  return {id:digest(JSON.stringify([pin.slice(0,64),s])),python:list.pythonSha256,
    contract:{entry,job:s.job,prefix:s.prefix,layout:[...s.layout].sort(),journal:s.journal}};
}

// Scope is the original local, same-UID checkout; neither a device-wide
// process list nor other users' arguments are returned or retained.
export function treeSnapshot(cwd) {
  requireProof(realpathSync.native(cwd) === cwd && isAbsolute(cwd) && cwd !== "/");
  const entries = [], dirs = [cwd];
  const root = lstatSync(cwd,{bigint:true});
  entries.push([root.dev,root.ino,root.ctimeNs,root.mtimeNs].join(":"));
  while (dirs.length) {
    const d = dirs.pop();
    for (const leaf of readdirSync(d).sort()) {
      const p = join(d,leaf), st = lstatSync(p,{bigint:true});
      requireProof(entries.length < 32768 && (st.isDirectory() || (st.isFile() && st.nlink === 1n)));
      entries.push([p,st.dev,st.ino,st.size,st.ctimeNs,st.mtimeNs].join(":"));
      if (st.isDirectory()) dirs.push(p);
    }
  }
  return digest(JSON.stringify(entries));
}

export function checkUser(cwd,pid) {
  const below = p => p === cwd || p.startsWith(cwd+"/") || p === cwd+" (deleted)";
  const uid = process.getuid();
  requireProof(/^[0-9]+$/.test(pid));
  const dir = "/proc/"+pid;
  const read = f => readFileSync(dir+"/"+f,"utf8");
  const link = f => {
    try { return readlinkSync(dir+"/"+f); }
    catch (e) { if (e.code !== "ENOENT") throw e; }
  };
  try {
    if (lstatSync(dir).uid !== uid) return;
    // Linux may protect its user service manager and PAM child against
    // ptrace. Exclude only those system-owned infrastructure roles.
    if (read("cgroup").trim() === "0::/user.slice/user-"+uid+".slice/user@"+uid+".service/init.scope" &&
        ["systemd","(sd-pam)"].includes(read("comm").trim())) return;
    requireProof(!below(link("cwd") ?? "") && !below(link("exe") ?? ""));
    for (const fd of readdirSync(dir+"/fd")) requireProof(!below(link("fd/"+fd) ?? ""));
  } catch (e) {
    if (e.code !== "ENOENT" || lstatSync(dir,{throwIfNoEntry:false})) throw e;
  }
}

function idleTree(cwd) {
  const snapshot=treeSnapshot(cwd);
  for (const pid of readdirSync("/proc")) if (/^[0-9]+$/.test(pid)) checkUser(cwd,pid);
  return snapshot;
}

export function grant(bytes, request) {
  requireProof(typeof bytes === "string" && bytes.length <= 1024 && /^[^\r\n]+\r?\n$/.test(bytes));
  const r = JSON.parse(bytes);
  requireProof(exact(r,"digest files nonce samples ticket") && r.ticket === request.ticket &&
    r.nonce === request.nonce && hex(r.digest) &&
    Number.isSafeInteger(r.files) && r.files >= 2 && r.files <= 8192 &&
    Number.isSafeInteger(r.samples) && r.samples >= 2 && r.samples <= 32768);
  return r;
}

function nativeFence(file, request, accept) {
  const code = readFileSync(new URL("./windows-resource.py",import.meta.url),"utf8");
  return new Promise((resolve,reject)=>{
    const child = spawn(file,["-I","-B","-S","-u","-c",code],{
      cwd:"/mnt/c/Windows/System32",stdio:["pipe","pipe","pipe"],windowsHide:true,
      env:{PATH:"/usr/bin:/bin",...(process.env.WSL_INTEROP && {WSL_INTEROP:process.env.WSL_INTEROP})},
    });
    let data="", failed=false, result, granted=false;
    const deadline = performance.now()+15000;
    const stop = () => {
      if (failed) return;
      failed = true;
      child.stdin.destroy();
      child.kill("SIGKILL");
      reject(failure());
    };
    const timer = setTimeout(stop,15000);
    child.on("error",stop);
    for (const stream of [child.stdin,child.stdout,child.stderr]) stream.on("error",stop);
    child.stderr.on("data",stop);
    child.stdout.on("data",chunk=>{
      if (failed) return;
      try {
        data += chunk.toString("utf8");
        requireProof(!granted && data.length <= 1024);
        if (!data.includes("\n")) return;
        const observation = grant(data,request);
        const current = () => requireProof(!failed && !child.killed && child.exitCode === null &&
          child.signalCode === null && performance.now() < deadline);
        current();
        // No asynchronous gap between revalidation and the host's CAS.
        result = accept(observation,current);
        requireProof(result === true);
        granted = true;
        child.stdin.end(request.nonce+"\n");
      } catch { stop(); }
    });
    child.once("close",(code,signal)=>{
      clearTimeout(timer);
      if (granted && !failed && code === 0 && !signal) resolve(result);
      else reject(failure());
    });
    child.stdin.write(JSON.stringify(request)+"\n");
  });
}

export const resourceAgent = {
  async inspect(scope, commit) {
    requireProof(process.platform === "linux" && process.env.WSL_DISTRO_NAME && typeof commit === "function");
    const pin = process.env.MM_WINDOWS_JOB_SCOPES;
    const profile = resources(scope,pin);
    const candidates = [...new Set(process.env.PATH.split(":"))].filter(p=>/^\/mnt\/[a-z]\/Python[0-9]+$/.test(p))
      .map(p=>join(p,"python.exe")).filter(p=>digest(input(p,4*1024*1024))===profile.python);
    requireProof(candidates.length === 1);
    const {root,key,cwd} = scope, ticket = ticketFor(key);
    const boundary = suffix => Math.floor(lstatSync(join(root,ticket+suffix)).mtimeMs);
    const claimed = boundary(".claimed"), stopped = boundary(".stop");
    requireProof(claimed > 0 && stopped > claimed && stopped <= Date.now() && stopped-claimed <= 86400000);
    const before = idleTree(cwd);
    const request = {...profile.contract,claimed,stopped,sha:key.sha,workflow:key.workflowId,
      ticket,nonce:randomBytes(24).toString("hex")};
    return nativeFence(candidates[0],request,(r,current)=>{
      requireProof(idleTree(cwd) === before && boundary(".claimed") === claimed && boundary(".stop") === stopped &&
        resources(scope,process.env.MM_WINDOWS_JOB_SCOPES).id === profile.id);
      current();
      return commit({kind:"windows-job-v1",scope:profile.id,files:r.files,samples:r.samples,
        observation:digest(JSON.stringify([ticket,claimed,stopped,r.digest,before]))});
    });
  },
};
