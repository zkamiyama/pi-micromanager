/** Fixed, read-only observations for the managed local-owner clarification path.
 * Neither model chooses a path, command line, interpreter, variable or digest.
 * The worker receives only a closed projection, never raw probe output. */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, lstat, open, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, normalize } from "node:path";
import { boundedProcess } from "./sandbox.js";

export const probes = Object.freeze(["host-tools", "windows-tools", "windows-temp", "windows-build", "windows-prefixes"] as const);
export type Probe = typeof probes[number];

function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Host observation unavailable");
}
export function selectProbe(text: string): Probe | undefined {
  check(text.length <= 8192);
  const data = JSON.parse(text);
  if (data?.action !== "observe") return;
  check(Object.keys(data).length === 2 && probes.includes(data.source));
  return data.source;
}

// Opaque, single-use data, not an owner message or general-purpose text channel.
// SHA-256 values here are file digests produced by the reader, not model text.
const issued = new WeakMap<object, { inputId:string; text:string }>();
export interface HostFact { readonly topic: Probe }
export function hostReply(fact: HostFact, inputId: string) {
  const value = issued.get(fact);
  check(value && value.inputId===inputId);
  issued.delete(fact);
  return value.text;
}

const system = "/mnt/c/Windows/System32";
const tools = ["node.exe","pwsh.exe","ctest.exe"] as const;
const build = ["cmake.exe","ninja.exe","clang-cl.exe","python.exe"] as const;
const ps = String.raw`
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath 'C:\Windows\System32'
$env:PSModulePath = $PSHOME + '\Modules'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
function LocalDrive([string] $path) {
  if ($path -notmatch '^[A-Za-z]:\\' -or [IO.DriveInfo]::new($path.Substring(0,3)).DriveType -ne 'Fixed') { throw 'Nonlocal' }
}
`;
const tempScript = String.raw`
$p = [IO.Path]::GetTempPath().TrimEnd('\')
LocalDrive $p
if ($p -ne (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Temp')) { throw 'Custom Temp' }
$owner = (Get-Acl -LiteralPath $p).GetOwner([Security.Principal.SecurityIdentifier])
if ($owner.Value -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) { throw 'Owner' }
$dir = Get-Item -Force -LiteralPath $p
while ($dir) {
  if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse point' }
  $dir = $dir.Parent
}
@{path=$p; free=[math]::Floor([IO.DriveInfo]::new($p.Substring(0,3)).AvailableFreeSpace/1GB)} | ConvertTo-Json -Compress
`;
// Return only the names of pre-existing build hints with local directories.
// No recursive tree search, user-defined variable, path or environment value.
const prefixes = ["CMAKE_PREFIX_PATH","VCPKG_ROOT","CONDA_PREFIX","WindowsSdkDir","VULKAN_SDK","CUDA_PATH"] as const;
const prefixScript = String.raw`
$items = @{}
foreach ($name in $names) {
  $value = [Environment]::GetEnvironmentVariable($name,'Process')
  $items[$name] = 0
  if (!$value) { continue }
  $dirs = $value.Split(';')
  if ($dirs.Count -gt 32) { throw 'Too many prefixes' }
  foreach ($p in $dirs) {
    if (!$p) { continue }
    LocalDrive $p
    if ($p.Length -gt 512 -or $p.Substring(2).Contains(':')) { throw 'Invalid prefix' }
    $path = $p.Substring(0,3)
    foreach ($part in $p.Substring(3).Split('\')) {
      if (!$part) { continue }
      if ($part -in @('.','..')) { throw 'Relative prefix' }
      $path = [IO.Path]::Combine($path,$part)
      $attrs = [IO.File]::GetAttributes($path)
      if (($attrs -band [IO.FileAttributes]::ReparsePoint) -or !($attrs -band [IO.FileAttributes]::Directory)) { throw 'Non-directory' }
    }
    $items[$name]++
  }
}
$items | ConvertTo-Json -Compress
`;
// These are built-in application names only. Never invoke the discovered files.
const toolScript = String.raw`
$items = @{}
foreach ($name in $names) {
  $cmd = Get-Command -Name $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (!$cmd) { $items[$name]=$null; continue }
  $path = $cmd.Source
  LocalDrive $path
  $file = Get-Item -LiteralPath $path -Force
  if ($file.Length -lt 1 -or $file.Length -gt 128MB -or $file.Name -ine $name -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'File' }
  $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
  $items[$name]=@{path=$path; hash=$hash; version=$file.VersionInfo.ProductVersion}
}
$items | ConvertTo-Json -Compress
`;

async function fixed(file: string, args: string[], signal: AbortSignal) {
  const r = await boundedProcess(file, args, {
    cwd: system, signal, timeoutMs: 12000, maxOutputBytes: 8192,
    env: { PATH:"/usr/bin:/bin", ...(process.env.WSL_INTEROP && {WSL_INTEROP:process.env.WSL_INTEROP}) },
  });
  check(!r.exitCode && !r.truncated && !r.stderr && !r.stdout.includes("\ufffd"));
  return r.stdout.trim();
}

async function projectPath(win: unknown, signal: AbortSignal) {
  check(typeof win === "string" && /^[a-z]:\\/i.test(win) && win.length <= 512 &&
    !/[\x00-\x1f:*?"<>|/]/.test(win.slice(2)) && !win.split("\\").some(p=>p==="."||p===".."));
  const mapped = await fixed("/usr/bin/wslpath", ["-u",win], signal);
  const path = await realpath(mapped);
  check(/^\/mnt\/[a-z]\//.test(mapped) && /^\/mnt\/[a-z]\//.test(path));
  const final = await fixed("/usr/bin/wslpath", ["-w",path], signal);
  check(/^[a-z]:\\/i.test(final) && await fixed("/usr/bin/wslpath", ["-u",final], signal) === path);
  return { path, mapped, alias: win.toLowerCase() !== final.toLowerCase() };
}

async function toolFact(name: string, item: {path:unknown;hash:unknown;version:unknown}, signal: AbortSignal) {
  const {path,mapped,alias} = await projectPath(item.path, signal);
  check(basename(path).toLowerCase()===name && typeof item.hash==="string" && /^[0-9a-f]{64}$/i.test(item.hash));
  const h = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = await h.stat({bigint:true});
    check(st.isFile() && st.size>0n && st.size<=128n*1024n*1024n);
    const hash = createHash("sha256");
    const stream = h.createReadStream({autoClose:false,signal,end:Number(st.size)-1});
    for await (const chunk of stream) hash.update(chunk);
    const digest = hash.digest("hex");
    const now = await stat(mapped,{bigint:true});
    check(now.dev===st.dev && now.ino===st.ino && now.size===st.size && now.mtimeNs===st.mtimeNs &&
      now.ctimeNs===st.ctimeNs && await realpath(mapped)===path && digest===item.hash.toLowerCase());
    const version = typeof item.version==="string" ? /^\d{1,5}(?:\.\d{1,5}){1,3}(?!\d)/.exec(item.version)?.[0] : undefined;
    return name+(version?" "+version:"")+(alias?" alias (use canonical target)":" direct")+" sha256="+digest;
  } finally { await h.close(); }
}

async function inspect(topic: Probe, signal: AbortSignal) {
  if (topic==="host-tools") {
    const dirs = [...new Set([dirname(process.execPath),...(process.env.PATH??"/usr/bin:/bin").split(":")])]
      .filter(d=>isAbsolute(d) && normalize(d)===d && !/[\x00-\x1f]/.test(d));
    check(dirs.length<=128);
    const found = [];
    for (const name of ["node","python3","git","cmake","ctest","ninja","clang","wslpath","powershell.exe","pwsh.exe","node.exe","ctest.exe"]) {
      for (const dir of dirs) {
        signal.throwIfAborted();
        try {
          const p=join(dir,name);
          await access(p,constants.X_OK);
          if ((await stat(p)).isFile()) { found.push(name); break; }
        } catch (e) {
          if (!["ENOENT","EACCES","ENOTDIR"].includes((e as NodeJS.ErrnoException).code??"")) throw e;
        }
      }
    }
    return "Host build search path, executable files found (not run): "+(found.join(", ")||"none")+". Not a Windows Get-Command inventory.";
  }
  const names = topic==="windows-tools"?tools:topic==="windows-prefixes"?prefixes:build;
  const script = topic==="windows-temp" ? tempScript :
    "$names=@('"+names.join("','")+"')\n"+(topic==="windows-prefixes"?prefixScript:toolScript);
  const data = JSON.parse(await fixed(system+"/WindowsPowerShell/v1.0/powershell.exe",
    ["-NoProfile","-NonInteractive","-Command",ps+script],signal));
  if (topic==="windows-temp") {
    const {path,mapped,alias}=await projectPath(data.path,signal);
    check(!alias && mapped===path && (await lstat(path)).isDirectory() &&
      Number.isSafeInteger(data.free) && data.free>=0);
    await access(path,constants.W_OK|constants.X_OK);
    return "Windows [IO.Path]::GetTempPath() is the account's local Temp. Fixed "+data.path[0].toUpperCase()+
      ":; owned, non-reparse parents, WSL write access check and wslpath round trip OK; length "+
      data.path.length+", spaces="+/\s/.test(data.path)+", free GiB="+data.free+". No write attempted. Recheck before use.";
  }
  if (topic==="windows-prefixes") {
    const hints=[];
    for (const key of prefixes) {
      const n=data[key];
      check(Number.isInteger(n) && n>=0 && n<=32);
      if(n) hints.push(key+" ("+n+")");
    }
    return "Windows dependency search hints with existing local directories (counts): "+
      (hints.join(", ")||"none of "+prefixes.join(", "))+
      ". Resolve by name on Windows and verify the required package, version and provenance independently.";
  }
  const facts=[];
  for (const name of names) {
    check(Object.hasOwn(data,name));
    facts.push(data[name]===null?name+" not resolved":await toolFact(name,data[name],signal));
  }
  return "Windows Get-Command vs WSL realpath; resolved file hashes match; recheck before use. "+facts.join("; ");
}

export async function observeHost(topic: Probe, parent: AbortSignal, inputId:string): Promise<HostFact> {
  check(probes.includes(topic) && typeof inputId==="string" && inputId.length>0 && inputId.length<=128);
  const signal=AbortSignal.any([parent,AbortSignal.timeout(20000)]);
  signal.throwIfAborted();
  try {
    const text=await inspect(topic,signal);
    signal.throwIfAborted();
    check(text.length>0 && text.length<=700);
    const handle=Object.freeze({topic});
    issued.set(handle,{inputId,text});
    return handle;
  } catch { throw Error("Host observation unavailable"); }
}
