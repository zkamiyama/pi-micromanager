import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import {
  buildKey,
  windowsSnapshot,
  requestWindowsBuild,
  windowsEvidence,
  readRequest,
  importEvidence,
  parseReceipt,
  ticketFor,
  digest,
} from "../dist/security/windows-broker.js";
import { windowsTools } from "../dist/runtime/windows-tools.js";
import { parseProductionPolicy } from "../dist/security/policy.js";
import { copyPacket, inventory, exportTree, validateName } from "../application/windows-source.mjs";
import { claim, permit } from "../application/windows-worker.mjs";
import {moduleBytes} from "../application/windows-inspect.mjs";
import { validateLive, validateMonitor, validateShadow } from "../application/windows-hyb.mjs";

const scope = {
  projectId: "p",
  orchestraWorkspaceId: "o",
  workflowId: "wf",
  taskId: "step-2",
  generation: 1,
};
const limits = { maxCommandMs: 5000, maxWorkspaceBytes: 1024 * 1024 };
const git = (cwd, ...args) =>
  execFileSync("/usr/bin/git", args, {
    cwd,
    encoding: "utf8",
    env: { PATH: "/usr/bin:/bin", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  }).trim();
function temp(t) {
  const path = mkdtempSync(join(tmpdir(), "mm-windows-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
function linked(t) {
  const root = temp(t),
    repo = join(root, "repo"),
    group = digest(JSON.stringify([scope.projectId, scope.orchestraWorkspaceId])).slice(0, 16),
    cwd = join(root, "managed-worktrees", group, "wf", "step-2");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "source"), "approved");
  git(repo, "add", ".");
  git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "source");
  git(repo, "worktree", "add", "-q", "-b", `mm/${group}/wf/step-2`, cwd);
  return { root, repo, cwd, head: git(cwd, "rev-parse", "HEAD") };
}
const key = buildKey(scope, "a".repeat(64), "b".repeat(40));
const ticket = ticketFor(key);
const context = { abortSignal: new AbortController().signal };

test("Windows profile requires explicit local-owner opt-in", (t) => {
  const policy = { mode: "local-owner", projectRoots: [temp(t)], models: [{ provider: "p", model: "m" }] };
  assert.equal(parseProductionPolicy(policy).windowsBuild, undefined);
  assert.equal(parseProductionPolicy({ ...policy, windowsBuild: true }).windowsBuild, true);
  for (const windowsBuild of ["true", false, {}, null])
    assert.throws(() => parseProductionPolicy({ ...policy, windowsBuild }));
  assert.throws(() => parseProductionPolicy({ ...policy, mode: "production", windowsBuild: true }));
});
test("only an active unlocked writer can enqueue its own clean snapshot; QC reads only", async (t) => {
  const { root, cwd, head } = linked(t);
  let locked = true,
    checks = 0;
  const tools = windowsTools(
    root,
    cwd,
    scope,
    "impl",
    limits,
    { kind: "implementation", locked: () => locked },
    () => {
      checks++;
    },
  );
  const build = tools.find((tool) => tool.name === "mm_windows_build");
  await assert.rejects(build.execute({}, null, context), /unlocked/);
  locked = false;
  await assert.rejects(build.execute({ command: "powershell" }, null, context), /argument-free/);
  assert.equal(build.replay, "unsafe");
  const result = JSON.parse((await build.execute({}, null, context)).output[0].text);
  assert.equal(result.sha, head);
  assert.equal(checks, 2);
  assert.equal(result.ticket, JSON.parse((await build.execute({}, null, context)).output[0].text).ticket);
  const qc = (sha) => windowsTools(root, cwd, scope, "qc", limits, { kind: "qc", headSha: sha }, () => {});
  assert.deepEqual(
    qc(head).map((t) => t.name),
    ["mm_windows_evidence"],
  );
  assert.match((await qc(head)[0].execute({}, null, context)).output[0].text, /awaiting operator/);
  await assert.rejects(qc("f".repeat(40))[0].execute({}, null, context), /snapshot changed/);
  writeFileSync(join(cwd, "source"), "dirty");
  await assert.rejects(build.execute({}, null, context), /clean/);
});
test("generation, cancellation and post-Git fences fail closed", async (t) => {
  const { root, cwd } = linked(t);
  let n = 0;
  const build = windowsTools(
    root,
    cwd,
    scope,
    "impl",
    limits,
    { kind: "implementation", locked: () => false },
    () => {
      if (++n === 2) throw Error("stale");
    },
  )[1];
  await assert.rejects(build.execute({}, null, context), /stale/);
  await assert.rejects(build.execute({}, null, { abortSignal: AbortSignal.abort() }));
  assert.equal(existsSync(join(root, "windows-builds")), false);
  await assert.rejects(windowsSnapshot(cwd, { ...scope, taskId: "step-1" }, limits), /exact/);
  for (const field of [
    "projectId",
    "taskId",
    "workflowId",
    "orchestraWorkspaceId",
    "generation",
    "repository",
    "sha",
  ]) {
    const changed = { ...key, [field]: field === "generation" ? 2 : "other" };
    assert.notEqual(ticketFor(changed), ticket);
  }
  assert.throws(() => buildKey(scope, key.repository, "abc"));
});
test("claims are create-once, including after interruption, and approvals are bounded", (t) => {
  const root = temp(t),
    approval = { ticket, reviewed: true, sha: key.sha, generation: 1, expiresAt: 500 };
  for (const delta of [
    { sha: "x" },
    { ticket: "x" },
    { generation: 2 },
    { expiresAt: 100 },
    { expiresAt: 9 * 3600_000 },
    { reviewed: 1 },
  ])
    assert.throws(() => claim(root, key, { ...approval, ...delta }, 100));
  assert.equal(permit(key, approval, true, 100), false);
  claim(root, key, approval, 100);
  assert.throws(() => claim(root, key, approval, 100));
});
test("export uses exact Git objects, rejects aliases, unpinned links and Windows devices", (t) => {
  const { repo, cwd, head, root } = linked(t);
  writeFileSync(join(cwd, "source"), "untrusted");
  const out = join(root, "export");
  exportTree(repo, head, out);
  assert.equal(readFileSync(join(out, "source"), "utf8"), "approved");
  assert.equal(existsSync(join(out, ".git")), false);
  assert.throws(() => exportTree(repo, head, join(root, "bad"), { missing: "deadbeef" }), /Incomplete/);
  symlinkSync("source", join(repo, "alias"));
  git(repo, "add", ".");
  git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "alias");
  assert.throws(() => exportTree(repo, git(repo, "rev-parse", "HEAD"), join(root, "symlink")), /symlink/);
  for (const name of [
    "../x",
    "a/.GIT/config",
    "a/b.",
    "bad:x",
    "NUL.txt",
    "COM1",
    "a\\.",
    "C:/x",
    "/absolute",
  ])
    assert.throws(() => validateName(name));
});
test("QC cannot read partial, symlinked, changed, wrong-ticket or incomplete evidence", (t) => {
  const root = temp(t),
    evidence = temp(t),
    body = "{}";
  requestWindowsBuild(root, key, "writer");
  assert.equal(readRequest(root, ticket).run, "writer");
  assert.throws(() => readRequest(root, "../bad"));
  const receipt = {
    ticket,
    sha: key.sha,
    profile: key.profile,
    state: "failed",
    files: [{ name: "outcome.json", bytes: body.length, sha256: digest(body) }],
  };
  const manifest = JSON.stringify(receipt);
  for (const change of [
    { state: "measured" },
    { sha: "x" },
    { ticket: "x" },
    { files: [{ ...receipt.files[0], name: "../x.json" }] },
  ])
    assert.throws(() => parseReceipt(Buffer.from(JSON.stringify({ ...receipt, ...change })), key));
  writeFileSync(join(evidence, "receipt.json"), manifest);
  writeFileSync(join(evidence, "outcome.json"), body);
  assert.throws(() => importEvidence(root, ticket, evidence, "x"), /digest/);
  importEvidence(root, ticket, evidence, digest(manifest));
  assert.equal(windowsEvidence(root, key).state, "failed");
  assert.equal(windowsEvidence(root,key).observations["outcome.json"],body);
  assert.equal(windowsEvidence(root, key, 0).base64, Buffer.from(body).toString("base64"));
  assert.throws(() => windowsEvidence(root, key, 0, -1));
  assert.throws(() => windowsEvidence(root, key, "../x"));
  assert.throws(() => windowsEvidence(root, { ...key, generation: 2 }));
  writeFileSync(join(root, ticket, "0"), "xx");
  assert.throws(() => windowsEvidence(root, key, 0), /changed/);
  assert.throws(() => windowsEvidence(root, key), /changed/);
  const other = temp(t);
  symlinkSync(join(root, ticket + ".request"), join(other, ticket + ".request"));
  assert.throws(() => readRequest(other, ticket));
});
test("HYB supervision is strict at all limits, wrong mode, gaps and missing process evidence", () => {
  const sample = { privateBytes: 10 * 2 ** 30, freeBytes: 20 * 2 ** 30, seconds: 0.1 };
  const row = { pid: 100, seconds: 0.2 };
  const m = {
    ...row,
    exitCode: 0,
    arguments: '--scene "s" --mode 2 --frames 1 --width 64 --height 64 --output "o"',
    samples: [sample],
  };
  validateMonitor(m, row);
  for(const last of [0.7,0.7000001]){
    const r={...row,seconds:last}, start={...sample,seconds:0.2};
    assert.throws(()=>validateMonitor({...m,...r,samples:[start,{...sample,seconds:last}]},r));
    assert.throws(()=>validateMonitor({...m,...r,samples:[start]},r));
  }
  validateMonitor({...m,seconds:0.6999999,samples:[{...sample,seconds:0.2}]},{...row,seconds:0.6999999});
  const trace={...row,samples:[sample],lastTicks:1000000};
  validateLive(trace,m,row);
  for(const diff of [{pid:11},{lastTicks:1},{samples:[{...sample,privateBytes:1}]}])
    assert.throws(()=>validateLive({...trace,...diff},m,row));
  assert.throws(()=>validateMonitor({...m,seconds:0.6},{...row,seconds:0.6}));
  for (const x of [
    { pid: 1 },
    { exitCode: 1 },
    { samples: [] },
    { arguments: m.arguments.replace("mode 2", "mode 1") },
    ...[{ freeBytes: 12 * 2 ** 30 }, { privateBytes: 14 * 2 ** 30 }, { seconds: 0.51 }, { seconds: NaN }].map(
      (d) => ({ samples: [{ ...sample, ...d }] }),
    ),
  ])
    assert.throws(() => validateMonitor({ ...m, ...x }, row));
  assert.throws(() => validateMonitor({ ...m, seconds: 600 }, { ...row, seconds: 600 }));
});
test("both shader shadow files must match", (t) => {
  const root = temp(t);
  for (const p of ["patches", "overlays"]) {
    const dir = join(root, p, "vk_gltf_renderer/src");
    mkdirSync(dir, { recursive: true });
    for (const name of ["renderer_rasterizer.cpp", "raster_shader_cache.hpp"])
      writeFileSync(join(dir, name), name);
  }
  assert.equal(Object.keys(validateShadow(root, root)).length, 2);
  writeFileSync(join(root, "overlays/vk_gltf_renderer/src/raster_shader_cache.hpp"), "stale");
  assert.throws(() => validateShadow(root, root), /mismatch/);
});

test("source transfer requires an independently pinned complete inventory before executing anything", (t) => {
  const packet = temp(t),
    src = join(packet, "s"),
    out = join(packet, "out");
  mkdirSync(src);
  writeFileSync(join(src, "source"), "one");
  const manifest = JSON.stringify({ files: inventory(src), key });
  writeFileSync(join(packet, "source.json"), manifest);
  assert.throws(() => copyPacket(packet, "bad", key, out), /digest/);
  assert.throws(() => copyPacket(packet, digest(manifest), { ...key, generation: 2 }, out), /ticket/);
  writeFileSync(join(src, "source"), "two");
  assert.throws(() => copyPacket(packet, digest(manifest), key, out), /inventory/);
  symlinkSync(join(src, "source"), join(src, "alias"));
  assert.throws(() => inventory(src));
  assert.equal(existsSync(out), false);
});

test("offline qualification cannot replace a live request, execute a shell or bypass owner review", async (t) => {
  const { root, cwd, head } = linked(t);
  const settings = join(root, "settings.json");
  writeFileSync(settings, JSON.stringify({ ...scope, workspace: cwd }), { mode: 0o600 });
  const cli = (...args) =>
    execFileSync(process.execPath, ["application/windows-worker.mjs", ...args], {
      encoding: "utf8",
      stdio: "pipe",
    });
  assert.match(cli("offline", root, head, settings), /requested/);
  const live = await windowsSnapshot(cwd, scope, limits);
  assert.throws(() => readRequest(root, ticketFor(live)));
  const offline = ticketFor({ ...live, orchestraWorkspaceId: "offline", generation: 0 });
  assert.equal(readRequest(root, offline).key.sha, head);
  assert.throws(() => cli("run", root, offline, settings, digest(readFileSync(settings))), /withdrawn/);
  assert.equal(existsSync(join(root, offline + ".claimed")), false);
  assert.throws(() => cli("powershell", root, offline, settings));
});

test("local trust is never inferred from YOLO, a workflow, a path or a different project", async (t) => {
  const { windowsProjects } = await import("../application/windows-auto.mjs");
  const { loadWindowsTrust } = await import("../application/windows-trust.mjs");
  const dir = temp(t),
    roots = new Map([["example", dir]]),
    path = join(dir, "local.json");
  assert.equal(windowsProjects(undefined, roots, []).size, 0);
  for (const value of [true, null, [], { other: path }, { example: true }])
    assert.throws(() => windowsProjects(value, roots, []));
  writeFileSync(path, JSON.stringify({ mode: "trust-local-windows-project-code", project: "example" }), {
    mode: 0o600,
  });
  assert.throws(() => windowsProjects({ example: path }, roots, [dir]), /outside/);
  assert.throws(() => loadWindowsTrust(path, "elsewhere"), /Explicit/);
  assert.throws(() => loadWindowsTrust(path, "example"), /input/);
  writeFileSync(path, JSON.stringify({ mode: "local-owner", project: "example", yolo: true }));
  assert.throws(() => loadWindowsTrust(path, "example"), /Explicit/);
  const alias = join(dir, "alias");
  symlinkSync(path, alias);
  assert.throws(() => loadWindowsTrust(alias, "example"), /Unsafe/);
});

test("only the host can bind automatic execution; identities are rechecked after the job", async (t) => {
  const { root, cwd, head } = linked(t);
  let calls = 0;
  const run = async ({ root: inbox, cwd: workspace, ticket, assertCurrent }) => {
    assertCurrent();
    calls++;
    assert.equal(cwd, workspace);
    const { key } = readRequest(inbox, ticket);
    assert.equal(key.sha, head);
    writeFileSync(join(cwd, "source"), "post-job mutation");
  };
  const writer = windowsTools(
    root,
    cwd,
    scope,
    "impl",
    limits,
    { kind: "implementation", locked: () => false },
    () => {},
    run,
  )[1];
  await assert.rejects(writer.execute({ powershell: "other project" }, null, context));
  assert.equal(calls, 0);
  await assert.rejects(writer.execute({}, null, context), /clean/);
  assert.equal(calls, 1);
  const qc = windowsTools(root, cwd, scope, "qc", limits, { kind: "qc", headSha: head }, () => {}, run);
  assert.deepEqual(
    qc.map((t) => t.name),
    ["mm_windows_evidence"],
  );
});

test("local cancellation does not deliver evidence or run another operation", async (t) => {
  const { root, cwd } = linked(t);
  const ac = new AbortController();
  let calls = 0;
  const tools = windowsTools(
    root,
    cwd,
    scope,
    "impl",
    limits,
    { kind: "implementation", locked: () => false },
    () => {},
    async (job) => {
      calls++;
      job.assertCurrent();
      ac.abort();
      assert.throws(job.assertCurrent);
    },
  );
  await assert.rejects(tools[1].execute({}, null, { abortSignal: ac.signal }), /abort/i);
  assert.equal(calls, 1);
});

test("Slang header extraction keeps exact little-endian word bytes",()=>{
 const header="const uint32_t a[] = { 0x07230203, 0x00000001, }; const size_t a_sizeInBytes = 8;";
 assert.equal(moduleBytes(Buffer.from(header),true).toString("hex"),"0302230701000000");
 for(const h of [header.replace("= 8","= 4"),header.replace("07230203","00000000"),header.replace("a_size","x_size")])
   assert.throws(()=>moduleBytes(Buffer.from(h),true));
});

// The CPU workflow has its own identity and no way to request the HYB profile.
import { stageCProfile } from "../dist/security/windows-broker.js";
import { stableTools, checkCpuPlan, checkCpuLog, checkGuardLog, pixelTest } from "../dist/security/stage-c.js";
const buildDir = "F:\\fresh\\build";
const target = "aspirin3d_stage_c_skeleton";
const conf = ["-S", "F:\\fresh\\s", "-B", buildDir, "-DASPIRIN3D_BUILD_STAGE_C_CONTRACT_TESTS=ON", "-DASPIRIN3D_BUILD_CABI_LIFECYCLE_TESTS=ON"];
const guardLog = [
  "[Guardrail] Configure argv: " + JSON.stringify(conf),
  "[Guardrail] Verify patch mirrors (patches -> build/overlays, patches -> third_party)",
  "[Guardrail] Patch mirrors are synchronized",
  "[Guardrail] Build argv: " + JSON.stringify(["--build",buildDir,"--config","Release","--target",target,"--parallel","8"]),
  "[Guardrail] OK: " + target + " build finished",
].join("\r\n");
const planItem = {name:pixelTest,config:"Release",command:[buildDir + "/output/_bin/Release/" + pixelTest + ".exe"],
  properties:[{name:"WORKING_DIRECTORY",value:buildDir}]};
const planDoc = (tests = [planItem]) => JSON.stringify({kind:"ctestInfo",version:{major:1},tests});
const rawCtest = `Test project F:/fresh/build
    Start 3: ${pixelTest}
1/1 Test #3: ${pixelTest} ...   Passed    0.01 sec

100% tests passed, 0 tests failed out of 1

Total Test time (real) =   0.01 sec
`;
function cpuReceipt(dir,k,modify = () => {}) {
  const binding = {ticket:ticketFor(k),sha:k.sha,profile:k.profile};
  const docs = {"build.txt":guardLog,"plan.json":planDoc(),"ctest.txt":rawCtest};
  const platform = {target:"Windows x64 /arch:AVX2",materialX:"1.39.5",openUSD:"26.08",
    lock:digest("lock"),manifest:digest("manifest"),mxHeader:digest("mx"),usdHeader:digest("usd"),ninja:digest("ninja")};
  const info = {...binding,platform,build:buildDir,source:k.sha,toolchain:"clang-cl/Ninja/Release",compiler:digest("cc"),
    binary:digest("exe"),cache:digest("cache"),ctest:stableTools.ctest,cmake:stableTools.cmake,cmakeVersion:stableTools.version,shadow:digest("patches"),sourceDigest:digest("source"),
    patchCount:3,fullBuildLog:digest(guardLog),logs:Object.fromEntries(Object.entries(docs).map(([n,b])=>[n,digest(b)]))};
  const out = {...binding,test:pixelTest,state:"measured",targetMet:true,stage:"ctest",buildExit:0,ctestExit:0,planExit:0,binary:info.binary};
  modify(info,out,docs);
  docs["build.json"] = JSON.stringify(info);
  docs["outcome.json"] = JSON.stringify({...out,buildHash:digest(docs["build.json"])});
  const files = Object.entries(docs).map(([name,body])=>{
    writeFileSync(join(dir,name),body);
    return {name,bytes:Buffer.byteLength(body),sha256:digest(body)};
  });
  const receipt = JSON.stringify({...binding,state:"measured",files});
  writeFileSync(join(dir,"receipt.json"),receipt);
  return digest(receipt);
}

test("CPU evidence uses an isolated ticket; guard and CTest must prove exactly the named CPU program", () => {
  const cpu = buildKey(scope,key.repository,key.sha,stageCProfile);
  assert.notEqual(ticketFor(cpu),ticket);
  assert.throws(()=>buildKey(scope,key.repository,key.sha,"other"));
  assert.equal(permit(cpu,{ticket:ticketFor(cpu),sha:cpu.sha,generation:cpu.generation,reviewed:true,expiresAt:50},false,0),false);
  checkCpuPlan(Buffer.from(planDoc()),buildDir);
  checkGuardLog(Buffer.from(guardLog),buildDir);
  checkCpuLog(Buffer.from(rawCtest),buildDir);
  const change = "Internal ctest changing into directory: F:/fresh/build\n";
  checkCpuLog(Buffer.from(change+rawCtest),buildDir);
  assert.throws(()=>checkCpuLog(Buffer.from(change.replace("fresh","other")+rawCtest),buildDir));
  assert.throws(()=>checkCpuPlan(Buffer.from(planDoc([{...planItem,config:"Debug"}])),buildDir));
  for(const items of [[],[planItem,planItem],[{...planItem,name:"other"}],[{...planItem,command:["render_cli.exe"]}],
    [{...planItem,command:[...planItem.command,"--mode","1"]}],[{...planItem,properties:[]}],
    [{...planItem,properties:[...planItem.properties,{name:"FIXTURES_SETUP",value:"other"}]}]])
    assert.throws(()=>checkCpuPlan(Buffer.from(planDoc(items)),buildDir));
  for(const patch of [rawCtest.replace("Passed","Skipped"),rawCtest.replace("Start 3","Start 2"),
    rawCtest.replace("1/1","1/2"),rawCtest.replace("0 tests failed","1 tests failed"),
    rawCtest.replaceAll(pixelTest,"other"),rawCtest+"Not Run",rawCtest+rawCtest])
    assert.throws(()=>checkCpuLog(Buffer.from(patch),buildDir));
  for (const patch of [guardLog.replace(target,"all"),guardLog.replace("synchronized","not synchronized"),
    guardLog.replace("=ON","=OFF"),guardLog+"\n[Guardrail] Skip configure requested"])
    assert.throws(()=>checkGuardLog(Buffer.from(patch),buildDir));
});

test("guarded CPU: only the trusted clean writer can launch; QC re-reads every file and fails on lost evidence", async t => {
  const {root, cwd, head} = linked(t);
  const access = {kind:"implementation",locked:()=>false};
  let recheck;
  const make = (role, executor) => windowsTools(root,cwd,scope,"writer",limits,role,()=>{},executor,true,fn=>{recheck=fn;});
  assert.deepEqual(make(access),[]);
  assert.deepEqual(make(access,async()=>{}),[]);
  let launches = 0;
  const run = Object.assign(async({ticket,root:inbox,assertCurrent})=>{
    assertCurrent();launches++;
    const {key:k} = readRequest(inbox,ticket);
    assert.equal(k.profile,stageCProfile);assert.equal(k.sha,head);
    const dir = temp(t);
    importEvidence(inbox,ticket,dir,cpuReceipt(dir,k));
  },{stageC:true});
  const writer = make(access,run), qc = make({kind:"qc",headSha:head},run);
  assert.deepEqual(writer.map(x=>x.name),["mm_windows_stage_c_evidence","mm_windows_stage_c"]);
  assert.equal(writer[1].replay,"unsafe");
  assert.deepEqual(qc.map(x=>x.name),["mm_windows_stage_c_evidence"]);
  await assert.rejects(writer[1].execute({target:"devapp"},null,context),/argument-free/);
  await assert.rejects(make({...access,locked:()=>true},run)[1].execute({},null,context),/unlocked/);
  const ask = tool=>tool.execute({},null,context).then(r=>JSON.parse(r.output[0].text));
  const a = await ask(writer[1]);
  assert.equal(a.state,"measured");
  assert.equal(JSON.parse(a.observations["build.json"]).platform.openUSD,"26.08");
  assert.match(a.observations["ctest.txt"], /1\/1 Test/);
  assert.equal(recheck,undefined);
  assert.deepEqual(await ask(qc[0]),a);
  assert.equal(recheck(),true);
  assert.equal(launches,1);
  await assert.rejects(ask(make({kind:"qc",headSha:"c".repeat(40)},run)[0]),/snapshot changed/);
  const file = join(root,"windows-builds",a.ticket,"2");
  writeFileSync(file,"changed");
  assert.throws(recheck,/digest/);
  await assert.rejects(ask(qc[0]),/digest/);
  await assert.rejects(qc[0].execute({index:0},null,context),/digest/);
  rmSync(file);
  await assert.rejects(ask(qc[0]));assert.equal(launches,1);
});

test("CPU result cannot be published from torn, contradictory, wrong SHA or nonzero observations",t=>{
  const k=buildKey(scope,key.repository,key.sha,stageCProfile);
  for(const change of [info=>info.cmakeVersion="3.31.0-rc3",info=>info.ctest=digest("other"),info=>info.platform.openUSD="26.03",info=>info.platform.target="x86",info=>delete info.platform.ninja,
    info=>info.source="e".repeat(40),(_,out)=>out.ctestExit=1,(_,out)=>out.buildExit=1,
    (_,out)=>out.planExit=1,(_,out)=>out.targetMet=false,(_,out)=>out.binary=digest("other"),
    (_,out)=>out.profile=key.profile,(_,out)=>out.sha=key.repository,(_,out,docs)=>delete docs["ctest.txt"],
    (_,out,docs)=>docs["plan.json"]=planDoc([]),(_,out,docs)=>docs["build.txt"]=""]){
    const root=temp(t),dir=temp(t);
    const {ticket}=requestWindowsBuild(root,k,"producer");
    const pin=cpuReceipt(dir,k,change);
    assert.throws(()=>importEvidence(root,ticket,dir,pin));
    assert.equal(existsSync(join(root,ticket,"receipt")),false);
  }
});

import {stageCPlatform} from "../application/windows-stage-c.mjs";
test("the CPU worker verifies the installed header versions, lock, Release object flags and actual PE target", t=>{
  const dir=temp(t);
  const put=(name,data)=>{const path=join(dir,name);mkdirSync(join(path,".."),{recursive:true});writeFileSync(path,data);};
  const mx="include/MaterialXCore/Generated.h",usd="usd/include/pxr/pxr.h";
  const rule=`build CMakeFiles\\${pixelTest}.dir\\tests\\${pixelTest}.cpp.obj: CC input\n  FLAGS = /EHsc /arch:AVX2\n`;
  const image=Buffer.alloc(120);
  image.writeUInt16LE(0x5a4d);image.writeUInt32LE(64,60);image.writeUInt32LE(0x4550,64);image.writeUInt16LE(0x8664,68);
  const versions={materialx:{version:"1.39.5",ref:"7".repeat(40)},openusd:{version:"26.08",ref:"e".repeat(40)}};
  const inputs={
    [mx]:"#define MATERIALX_MAJOR_VERSION 1\n#define MATERIALX_MINOR_VERSION 39\n#define MATERIALX_BUILD_VERSION 5",
    [usd]:"#define PXR_VERSION 2608\n",
    "build.ninja":rule,
    "contracts/native_dependencies.lock.json":JSON.stringify({source_identity:versions}),
    "revision-manifest.json":"\ufeff"+JSON.stringify({materialx:{version:"v1.39.5",revision:versions.materialx.ref},
      openusd:{version:"26.08",revision:versions.openusd.ref}}),
    [`output/_bin/Release/${pixelTest}.exe`]:image,
  };
  for(const [name,data] of Object.entries(inputs))put(name,data);
  const verify=()=>stageCPlatform(dir,dir,dir,dir);
  assert.equal(verify().ninja,digest(rule));
  for (const [name,bad] of [[mx,inputs[mx].replace("VERSION 5","VERSION 4")],[usd,"#define PXR_VERSION 2603"],
    ["build.ninja",rule.replace("AVX2","AVX")],["build.ninja",rule.replace("AVX2","AVX2 /arch:AVX")],
    ["revision-manifest.json",inputs["revision-manifest.json"].replace(versions.openusd.ref,"d".repeat(40))],
    [`output/_bin/Release/${pixelTest}.exe`,Buffer.alloc(120)]]){
    put(name,bad);assert.throws(verify);put(name,inputs[name]);
  }
});

test("trusted lane is FIFO before reservation, cancels queued jobs, releases after failure and never replays", async () => {
  const {windowsQueue} = await import("../application/windows-auto.mjs");
  const enqueue=windowsQueue(), seen=[], first=Promise.withResolvers();
  const active=()=>{};
  let live=true;
  const start=enqueue(active,async()=>{seen.push(1);await first.promise;throw Error("first failed");});
  const cancel=enqueue(()=>{if(!live)throw Error("stale");},()=>seen.push(2));
  const third=enqueue(active,async()=>{seen.push(3);return 3;});
  const fourth=enqueue(active,async()=>seen.push(4));
  live=false;
  await assert.rejects(cancel,/stale/);
  assert.deepEqual(seen,[1]);
  first.resolve();await assert.rejects(start,/first failed/);
  assert.equal(await third,3);await fourth;assert.deepEqual(seen,[1,3,4]);
});

test("parallel local jobs share the OS lock; a foreign holder still vetoes claim",async t=>{
  const {windowsQueue}=await import("../application/windows-auto.mjs");
  const {locked}=await import("../application/windows-worker.mjs");
  const enqueue=windowsQueue(),root=temp(t),claims=[];
  const jobs=Array.from({length:5},(_,i)=>enqueue(()=>{},()=>locked(root,()=>{
    claims.push(i);
    let busy=false;
    assert.throws(()=>locked(root,()=>assert.fail(),()=>{busy=true;}));
    assert.equal(busy,true);
  })));
  await Promise.all(jobs);assert.deepEqual(claims,[0,1,2,3,4]);
});

test("missing CPU evidence is not an operator handoff, source replay or an observation",t=>{
  const root=temp(t),k=buildKey(scope,key.repository,key.sha,stageCProfile);
  assert.equal(windowsEvidence(root,k).state,"no CPU request");
  const {ticket}=requestWindowsBuild(root,k,"writer");
  for(const [ext,phase] of [["","requested"],[".job","reserved"],[".job.local","staged"],[".busy","busy before claim"],[".claimed","claimed"],[".stop","revoked"]]){
    if(ext)writeFileSync(join(root,ticket+ext),ticket,{flag:"wx"});
    const state=windowsEvidence(root,k);assert.equal(state.phase,phase);
    assert.equal(state.state,"no CPU receipt");assert.equal(state.manifest,undefined);
    assert.throws(()=>windowsEvidence(root,k,0));
    for(const generation of [1,2])assert.throws(()=>requestWindowsBuild(root,{...k,generation},"later"),/already exists/);
  }
  assert.notEqual(requestWindowsBuild(root,{...k,sha:"c".repeat(40)},"new").ticket,ticket);
});

test("only this producer's exact immutable pre-claim local CPU rejection supports a diagnosis",async t=>{
  const {provedStageRefusal}=await import("../dist/security/windows-broker.js");
  const {recordStageRefusal}=await import("../application/windows-auto.mjs");
  for(const extra of [".claimed",".job.local",".busy",".stop","tamper"]){
    const {root,repo,cwd,head}=linked(t);
    const k=buildKey({...scope,orchestraWorkspaceId:"main"},digest(join(repo,".git")),head,stageCProfile);
    const {ticket}=requestWindowsBuild(root,k,"writer"),prefix=join(root,ticket);
    const proof=()=>provedStageRefusal(root,k,"writer",cwd,repo);
    assert.equal(proof(),false);
    writeFileSync(prefix+".job",JSON.stringify({repo,workspace:cwd,packet:join(repo,"_tmp","mm","w"+ticket.slice(0,12),"cache"),localProject:true}),{mode:0o600});
    writeFileSync(prefix+".refused",ticket,{mode:0o600});
    recordStageRefusal(root,ticket,join(root,"evidence"),()=>{});
    assert.equal(proof(),true);
    assert.equal(provedStageRefusal(root,k,"other",cwd,repo),false);
    assert.equal(provedStageRefusal(root,k,"writer",cwd+"2",repo),false);
    assert.throws(()=>provedStageRefusal(root,{...k,generation:2},"writer",cwd,repo));
    if(extra==="tamper"){
      writeFileSync(join(prefix,"0"),"not a receipt");assert.throws(proof);
    }else{writeFileSync(prefix+extra,ticket);assert.equal(proof(),false);}
  }
});

test("a CPU writer learns about the fixed test boundary while its proposed reproduction is still editable", async () => {
  const {capabilities} = await import("../dist/runtime/capabilities.js");
  const view = (cpu, locked) => capabilities({messages:[], tools: ["mm_red", ...(cpu ? ["mm_windows_stage_c"] : [])].map(name => ({name}))},
    {kind:"implementation", isolated:true, submitted:false, ...(locked ? {writeTestOnly:"test/mm-example.test.mjs"} : {})});
  const before = view(true, true);
  assert.match(before.limited.mm_red, /pinned Stage C/);
  assert.ok(before.unavailable.mm_windows_stage_c);
  assert.ok(view(true, false).available.includes("mm_windows_stage_c"));
  assert.equal(view(true, false).limited.mm_red, undefined);
  assert.equal(view(false, true).limited.mm_red, undefined);
});

import {historicalPixel,verifyLocalCpu} from '../dist/security/windows-broker.js';
test('Reviewed history never rekeys a CPU observation or transfers it between writers', t=>{
  const root=temp(t),dir=temp(t),k=buildKey({...scope,orchestraWorkspaceId:'main'},key.repository,key.sha,stageCProfile);
  const producer='impl-work-4',trust=digest('reviewed'),ticket=ticketFor(k);
  requestWindowsBuild(root,k,producer);importEvidence(root,ticket,dir,cpuReceipt(dir,k));
  const file=join(root,ticket+'.claimed');
  const valid=()=>verifyLocalCpu(root,k,windowsEvidence(root,k).manifest,trust);
  assert.equal(valid(),false);
  assert.equal(historicalPixel(root,k,producer,trust),undefined);
  const claim={mode:'trust-local-windows-project-code',ticket,sourceDigest:digest('source'),trustDigest:trust};
  writeFileSync(file,JSON.stringify(claim),{mode:0o600});
  assert.equal(valid(),true);
  assert.equal(historicalPixel(root,k,producer,trust).manifest,windowsEvidence(root,k).manifest);
  assert.equal(historicalPixel(root,k,'impl-work-3',trust),undefined);
  assert.equal(historicalPixel(root,k,producer,digest('other')),undefined);
  const rotated={...k,generation:k.generation+1};
  assert.equal(historicalPixel(root,rotated,producer,trust),undefined);
  assert.equal(windowsEvidence(root,rotated).state,'no CPU request');
  writeFileSync(file,JSON.stringify({...claim,sourceDigest:digest('other')}));
  assert.equal(historicalPixel(root,k,producer,trust),undefined);
  assert.equal(valid(),false);
  writeFileSync(file,JSON.stringify(claim));writeFileSync(join(root,ticket+'.stop'),'stop');
  assert.equal(valid(),false);
  assert.equal(historicalPixel(root,k,producer,trust),undefined);
});

import {verifyLocalHyb} from "../dist/security/windows-broker.js";

test("Guarded HYB cannot retry uncertain execution across generation or a cosmetic SHA change",t=>{
  const root=temp(t), k=buildKey({...scope,orchestraWorkspaceId:"main"},key.repository,key.sha);
  requestWindowsBuild(root,k,"first",true);
  for(const change of [{},{generation:5},{sha:"d".repeat(40)}])
    assert.throws(()=>requestWindowsBuild(root,{...k,...change},"second",true),/do not replay/i);
  assert.equal(readRequest(root,ticketFor(k)).run,"first");
});

test("Local HYB PASS requires current trust, claim, target, live files and unchanged evidence bytes", t=>{
  const root=temp(t), trust=digest("test-only"),sourceDigest=digest("packet");
  const k=buildKey({...scope,orchestraWorkspaceId:"main"},key.repository,key.sha), id=ticketFor(k);
  requestWindowsBuild(root,k,"first",true);
  const dir=join(root,id);mkdirSync(dir,{mode:0o700});
  const save=(path,text)=>writeFileSync(path,text,{mode:0o600});
  const claim={ticket:id,trustDigest:trust,sourceDigest,mode:"trust-local-windows-project-code"};
  save(dir+".claimed",JSON.stringify(claim));
  // Synthetic private storage, not a renderer test. The worker is responsible
  // for validating every trial before it publishes this measured inventory.
  const fields={ticket:id,sha:k.sha,profile:k.profile,state:"measured"};
  const files=[];
  const add=(name,obj={})=>{
    const bytes=JSON.stringify(obj);save(join(dir,String(files.length)),bytes);
    files.push({name,bytes:bytes.length,sha256:digest(bytes)});
  };
  add("outcome.json",{...fields,targetMet:true});
  add("build.json",{source:k.sha,binary:digest("exe"),closure:{sourceDigest}});
  for(const name of ["audit.json","spirv.json","pair.json"])add(name);
  for(const flag of ["on","off"]){
    add(flag+"/result.json",{summary:{candidate:{targetMet:true}}});add(flag+"/trials.json");
    for(const side of ["control","candidate"])for(const series of ["a","b","c"])
      for(const phase of ["Cold","Warm1","Warm2"])for(const f of ["monitor.json","request.json","image.png","err.txt","out.txt","live.json"])
        add(`${flag}/${side}-${series}/${phase}/${f}`);
  }
  const receipt=()=>{
    const raw=JSON.stringify({...fields,files});save(join(dir,"receipt"),raw);return digest(raw);
  };
  const pin=receipt();assert.equal(verifyLocalHyb(root,k,pin,trust),true);
  assert.equal(verifyLocalHyb(root,k,pin,digest("withdrawn")),false);
  for(const flag of ["on","off"]){
    const index=files.findIndex(f=>f.name===flag+"/result.json");
    const file=join(dir,String(index)),before=readFileSync(file),entry=files[index];
    const missed=JSON.stringify({summary:{candidate:{targetMet:false}}});
    save(file,missed);files[index]={...entry,bytes:missed.length,sha256:digest(missed)};
    assert.equal(verifyLocalHyb(root,k,receipt(),trust),false);
    save(file,before);files[index]=entry;assert.equal(receipt(),pin);
  }
  save(dir+".claimed",JSON.stringify({...claim,sourceDigest:digest("stale")}));
  assert.equal(verifyLocalHyb(root,k,pin,trust),false);
  save(dir+".claimed",JSON.stringify(claim));
  const last=files.pop();assert.equal(verifyLocalHyb(root,k,receipt(),trust),false);files.push(last);
  assert.equal(receipt(),pin);save(join(dir,String(files.length-1)),"[]");
  assert.equal(verifyLocalHyb(root,k,pin,trust),false);
  save(join(dir,String(files.length-1)),"{}");
  const failed=JSON.stringify({...fields,targetMet:false});save(join(dir,"0"),failed);
  files[0]={name:"outcome.json",bytes:failed.length,sha256:digest(failed)};
  assert.equal(verifyLocalHyb(root,k,receipt(),trust),false);
});
