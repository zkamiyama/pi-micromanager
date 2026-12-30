import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ownerProjectChecks } from "../application/project-checks.mjs";
import { resourceAgent } from "../application/project-resources.mjs";
import { identity } from "../application/repository.mjs";
import { isProjectLane, isExternalLane, isExclusiveLane, isProjectScript, verificationCriteria } from "../dist/core/verification-lane.js";
import { assertUnissuedProjectWriter, digest, windowsSnapshot, ticketFor, verifyLocal, requestWindowsBuild } from "../dist/security/windows-broker.js";
import { windowsTools } from "../dist/runtime/windows-tools.js";
import { StaleControlError } from "../dist/automation/ledger.js";
import { refusedBeforeRequest } from "../dist/runtime/project-admission.js";
import { agentInstructions } from "../dist/automation/quality.js";

const limits = { maxCommandMs: 10000, maxWorkspaceBytes: 1024 ** 2 };
const noop = () => {};
const normal = "project-v1", exclusive = "project-exclusive-v1";
function linked(t, { lane = normal, state, provider, project = "one", body = "printf 'correct total: 23\\n'" } = {}) {
  if (!state) {
    state = mkdtempSync(join(tmpdir(), "mm-real-check-"));
    t.after(() => rmSync(state, { recursive: true, force: true }));
  }
  const root = join(state, "host-" + project), repo = join(state, project);
  mkdirSync(root); mkdirSync(repo);
  const projectId = digest(repo).slice(0, 16);
  const scope = { projectId, orchestraWorkspaceId: "main", workflowId: "workflow", taskId: "step-1", generation: 1 };
  const group = digest(JSON.stringify([projectId, "main"])).slice(0, 16);
  const cwd = join(root, "managed-worktrees", group, "workflow", "step-1");
  const git = (...args) => execFileSync("/usr/bin/git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  const entry = "check.sh";
  writeFileSync(join(repo, entry), body + "\n");
  git("add", entry);
  git("-c", "user.name=Check", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture");
  const sha = git("rev-parse", "HEAD");
  git("worktree", "add", "-q", "-b", "mm/" + group + "/workflow/step-1", cwd);
  const target = { root: repo, key: identity(repo) };
  const host = (provider ?? ownerProjectChecks(state))(repo, { target: (id) => {
    assert.equal(id, scope.workflowId);
    return target;
  } });
  const tools = (qc = false, observed = noop, fence = noop, override = lane) =>
    windowsTools(root, cwd, scope, qc ? "reviewer" : "writer", limits,
      qc ? {kind: "qc", headSha: sha} : {kind: "implementation", locked: () => false},
      fence, host, override, observed, () => Date.now() + 30000);
  return { state, target, root, cwd, entry, sha, scope, host, tools };
}
const call = async (tool, args = {}) =>
  JSON.parse((await tool.execute(args, null, { abortSignal: new AbortController().signal })).output[0].text);

test("Unissued proof rejects orphan tickets, prior claims and a retained workspace marker",async t=>{
  const {state,root,cwd,scope,host,tools,entry}=linked(t,{lane:exclusive});
  const key=await windowsSnapshot(cwd,scope,limits,undefined,exclusive);
  const inbox=join(root,"project-checks"), trust=host.verificationTrust(key);
  const unissued=()=>host.unissued(inbox,key,trust,"writer");
  assert.equal(unissued(),true);
  const fail=()=>{ throw new StaleControlError(); };
  await assert.rejects(call(tools(false,noop,fail).find(t=>t.name==="mm_project_check"),{entry}),
    e=>e.message===refusedBeforeRequest);
  assert.equal(existsSync(inbox),false);
  mkdirSync(inbox,{mode:0o700});
  const lock=join(state,"project-exclusive");
  mkdirSync(lock,{mode:0o700});
  writeFileSync(join(lock,"active"),ticketFor(key));
  assert.equal(unissued(),false);
  rmSync(join(lock,"active"));
  for(const suffix of ["",".claimed",".job",".stop",".verified",".busy",".refused"]){
    const marker=join(inbox,"1".repeat(64)+suffix);
    writeFileSync(marker,"");
    assert.throws(unissued);
    rmSync(marker);
  }
  requestWindowsBuild(inbox,{...key,generation:2},"writer");
  assert.throws(unissued);
});

test("Project resources are disjoint from historical profiles; an entry is not a command", () => {
  for (const lane of [normal, exclusive]) {
    assert.ok(isProjectLane(lane) && isExternalLane(lane));
    assert.equal(isExclusiveLane(lane), lane === exclusive);
    assert.match(verificationCriteria(lane)[0], /QC must inspect/);
    assert.ok(verificationCriteria(lane)[0].length <= 500);
  }
  for (const lane of [null, true, "portable", "project", "project-v01", "project-v1 ", "exclusive-project-" + "0".repeat(64)])
    assert.equal(isProjectLane(lane), false);
  for (const valid of ["a.sh", "scripts/report.mjs", "tests/scene_24/run.test.py"]) assert.ok(isProjectScript(valid));
  for (const entry of [null, {}, 1, "a.sh\0", "a.sh\n", "-x.sh", "/a.sh", "../a.sh", ".git/config.sh", "a/../t.py",
    "x.sh other.sh", "npm run test", "tool.py;exit", "tool.py|sh", "a".repeat(200)+".sh"])
    assert.equal(isProjectScript(entry), false);
  assert.match(agentInstructions("implementation", true, true), /mm_project_check/);
  assert.match(agentInstructions("qc", true, true), /mm_project_evidence/);
  assert.doesNotMatch(agentInstructions("implementation", true), /mm_project_check/);
});

for (const lane of [normal, exclusive]) test("Project code and independent evidence without an adapter: " + lane, async (t) => {
  const { root, state, cwd, scope, tools, entry, host, sha, target } = linked(t, {lane});
  const [read, run] = tools();
  assert.equal(run.name, "mm_project_check");
  assert.equal(read.name, "mm_project_evidence");
  assert.deepEqual(tools(true).map(t => t.name), ["mm_project_evidence"]);
  assert.deepEqual(tools(false, noop, noop, "exclusive-test-" + "0".repeat(64)), []);
  await assert.rejects(call(run, { entry, command: "echo extra" }));
  assert.equal(existsSync(join(root, "project-checks")), false);
  const proof = await call(run, {entry});
  assert.equal(proof.state, "measured");
  assert.equal(proof.sha, sha);
  const observed = [];
  const [review] = tools(true, (...args) => observed.push(args));
  await call(review);
  assert.equal(observed.length, 0, "inventory is not the transcript");
  const page = await call(review, {index:1});
  assert.match(page.text, /correct total: 23/);
  assert.equal(observed.length, 1);
  const [still, manifest] = observed[0];
  assert.ok(still());
  assert.equal(manifest, proof.manifest);
  const key = await windowsSnapshot(cwd, scope, limits, undefined, lane);
  const trust = host.verificationTrust(key);
  const inbox = join(root, "project-checks"), prefix = join(inbox, ticketFor(key));
  assert.ok(verifyLocal(inbox, key, manifest, trust) && host.verify(inbox, key, manifest, trust));
  assert.equal(existsSync(join(root, "windows-builds")), false);
  assert.equal(existsSync(join(state, "project-exclusive", "active")), false);
  await assert.rejects(call(run, {entry}), /replay/i);
  assert.throws(() => requestWindowsBuild(inbox, {...key, sha:"c".repeat(40)}, "writer", () => true), /replay/i);
  const pin = target.key;
  target.key = "changed";
  assert.equal(host.verify(inbox, key, manifest, trust), false);
  target.key = pin;
  assert.ok(still());
  const script = join(cwd,entry), original = readFileSync(script);
  execFileSync("/usr/bin/git",["-C",cwd,"update-index","--assume-unchanged",entry]);
  writeFileSync(script, "echo fabricated\n");
  assert.equal(still(), false, "Git status alone is not proof of the inspected script");
  await assert.rejects(call(review));
  writeFileSync(script,original);
  execFileSync("/usr/bin/git",["-C",cwd,"update-index","--no-assume-unchanged",entry]);
  assert.ok(still());
  const file = prefix + ".verified", prior = readFileSync(file);
  writeFileSync(file, "fake");
  assert.equal(still(), false);
  writeFileSync(file, prior);
  writeFileSync(join(prefix, "1"), "fabricated");
  assert.equal(still(), false);
  await assert.rejects(call(review));
});

test("Silent success and failed tests cannot become measured acceptance", async (t) => {
  for (const body of ["exit 0", "echo no; exit 2"]) {
    const {tools, root, entry, cwd, scope} = linked(t, { body });
    const failure = await call(tools()[1], { entry });
    assert.equal(failure.state, "failed");
    const [read] = tools();
    assert.equal((await call(read)).state,"failed");
    const output = JSON.parse((await call(read, {index:1})).text);
    assert.equal(output.stdout.trim(), body.startsWith("echo") ? "no" : "");
    const key = await windowsSnapshot(cwd, scope, limits, undefined, normal);
    const prefix = join(root, "project-checks", ticketFor(key));
    assert.equal(existsSync(prefix + ".verified"), false);
    assert.equal(existsSync(prefix + ".stop"), false);
    assert.throws(() => requestWindowsBuild(join(root,"project-checks"),
      {...key,generation:2,sha:"b".repeat(40)}, "new", () => true), /replay/i);
    await assert.rejects(call(tools()[1], {entry}), /replay/i);
  }
});

for (const lane of [normal,exclusive]) test("A joined project failure binds the original bytes without a passing seal: "+lane, async t => {
  const { root, state, cwd, scope, tools, host, entry, target } = linked(t, {lane,body:"echo absent; exit 1"});
  const inbox=join(root,"project-checks");
  assertUnissuedProjectWriter(inbox,scope,"writer");
  const proof=await call(tools()[1],{entry});
  const key=await windowsSnapshot(cwd,scope,limits,undefined,lane);
  const trust=host.verificationTrust(key), prefix=join(inbox,proof.ticket);
  const verify=()=>host.failed(inbox,key,proof.manifest,trust,cwd);
  const negative=verify();
  assert.deepEqual(negative,{state:"failed",exitCode:1,ticket:proof.ticket,manifest:proof.manifest,sha:key.sha,generation:1});
  assert.equal(verifyLocal(inbox,key,proof.manifest,trust),false);
  assert.equal(host.verify(inbox,key,proof.manifest,trust,cwd),false);
  assert.throws(()=>assertUnissuedProjectWriter(inbox,scope,"writer"),/do not replay/);
  assertUnissuedProjectWriter(inbox,scope,"other");
  assert.throws(()=>host.failed(inbox,key,"f".repeat(64),trust,cwd));
  assert.throws(()=>host.failed(inbox,key,proof.manifest,"a".repeat(64),cwd));
  const pin=target.key; target.key="changed";assert.throws(verify);target.key=pin;
  for (const file of [prefix+".job",prefix+".claimed",join(prefix,"0"),join(prefix,"1"),
    join(prefix,"receipt"),join(cwd,entry)]) {
    const original=readFileSync(file);
    writeFileSync(file,"{}");assert.throws(verify);writeFileSync(file,original);
  }
  for (const suffix of [".verified",".busy",".stop",".refused"]) {
    writeFileSync(prefix+suffix,"stale",{mode:0o600});
    assert.throws(verify);
    rmSync(prefix+suffix);
  }
  if (lane===exclusive) {
    const active=join(state,"project-exclusive","active");
    writeFileSync(active,proof.ticket,{mode:0o600});assert.throws(verify);rmSync(active);
  }
  assert.deepEqual(verify(),negative);
  const next={...key,generation:3,sha:"b".repeat(40)};
  assert.throws(()=>requestWindowsBuild(inbox,next,"new",()=>true),/replay/i);
  assert.throws(()=>requestWindowsBuild(inbox,next,"new",()=>true,()=>false),/replay/i);
  assert.throws(()=>requestWindowsBuild(inbox,next,"writer",()=>true,()=>true),/replay/i);
  assert.throws(()=>requestWindowsBuild(inbox,{...next,sha:key.sha},"new",()=>true,()=>true),/replay/i);
  assert.throws(()=>requestWindowsBuild(inbox,{...next,profile:lane===exclusive?normal:exclusive},"new",()=>true,()=>true),/replay/i);
});

for (const lane of [normal, exclusive]) test("Joined malformed output is a validated failure, not a revoked check: "+lane, async t => {
  const body="printf '\\377'; sleep 0.05; printf done >&2";
  const {state,root,cwd,scope,tools,host,entry}=linked(t,{lane,body});
  const proof=await call(tools()[1],{entry});
  const key=await windowsSnapshot(cwd,scope,limits,undefined,lane);
  const inbox=join(root,"project-checks"), prefix=join(inbox,proof.ticket);
  const trust=host.verificationTrust(key);
  const check=()=>host.failed(inbox,key,proof.manifest,trust,cwd);
  assert.equal(proof.state,"failed");
  assert.equal(JSON.parse(proof.observations["outcome.json"]).outputError,"invalid-utf8");
  assert.deepEqual(check(),{state:"failed",exitCode:0,ticket:proof.ticket,manifest:proof.manifest,sha:key.sha,
    generation:1,outputError:"invalid-utf8"});
  assert.equal(host.verify(inbox,key,proof.manifest,trust,cwd),false);
  assert.equal(verifyLocal(inbox,key,proof.manifest,trust),false);
  for(const suffix of [".verified",".stop"])assert.ok(!existsSync(prefix+suffix));
  assert.ok(!existsSync(join(state,"project-exclusive","active")));
  const raw=readFileSync(join(prefix,"1"),"utf8");
  assert.deepEqual(JSON.parse(raw),{encoding:"base64",stdout:"/w==",stderr:"ZG9uZQ=="});
  const manifest=JSON.parse(readFileSync(join(prefix,"receipt"),"utf8"));
  for (const stdout of ["AA==","/w","/w==\n","/w==junk"]) {
    const bytes=JSON.stringify({...JSON.parse(raw),stdout});
    writeFileSync(join(prefix,"1"),bytes);
    Object.assign(manifest.files[1],{bytes:bytes.length,sha256:digest(bytes)});
    const json=JSON.stringify(manifest);
    writeFileSync(join(prefix,"receipt"),json);
    assert.throws(()=>host.failed(inbox,key,digest(json),trust,cwd));
  }
});

test("A rejected entry or joined failed check releases the queue; an unknown shutdown does not", async t => {
  const state = mkdtempSync(join(tmpdir(), "mm-check-failure-"));
  t.after(() => rmSync(state, { recursive:true, force:true }));
  const provider = ownerProjectChecks(state);
  const lock = join(state, "project-exclusive", "active");
  const run = (project, body, entry = "check.sh") => {
    const h = linked(t, { project, body, state, provider, lane: exclusive });
    return call(h.tools()[1], {entry});
  };
  await assert.rejects(run("missing", "echo ok", "missing.sh"));
  assert.equal(existsSync(lock), false);
  assert.equal((await run("failed", "echo failure; exit 1")).state,"failed");
  assert.equal(existsSync(lock), false);
  assert.equal((await run("silent", "exit 0")).state,"failed");
  assert.equal(existsSync(lock), false);
  assert.equal((await run("next", "echo joined")).state,"measured");
  await assert.rejects(run("uncertain", "kill -TERM $$"));
  assert.ok(existsSync(lock));
  await assert.rejects(run("held", "echo should-not-run"));
});

test("Resource preview is not release and cannot be reused after a new writer or fence loss",async t=>{
  const {state,root,cwd,scope,tools,host,entry}=linked(t,{lane:exclusive,body:"kill -TERM $$"});
  await assert.rejects(call(tools()[1],{entry}),/abnormally/);
  const key=await windowsSnapshot(cwd,scope,limits,undefined,exclusive);
  const ticket=ticketFor(key),inbox=join(root,"project-checks"),prefix=join(inbox,ticket);
  const active=join(state,"project-exclusive","active"),trust=host.verificationTrust(key);
  const inspect=(preview,confirm)=>host.inspectResources(inbox,key,"writer",trust,cwd,preview,confirm);
  const sample={kind:"windows-job-v1",observation:digest("observation"),scope:digest("scope"),files:8,samples:3};
  let mode="free";
  t.mock.method(resourceAgent,"inspect",async(s,commit)=>{
    assert.equal(s.run,"writer");
    if(mode==="busy")throw Error("in use");
    if(mode==="lost")return true;
    if(mode==="changed")writeFileSync(prefix+".stop","new");
    return commit(sample);
  });
  await inspect(true,(actual,proof)=>actual===entry&&proof===sample);
  assert.equal(readFileSync(active,"utf8"),ticket);
  for(mode of ["busy","lost","changed"]){
    await assert.rejects(inspect(false,()=>true));
    assert.equal(readFileSync(active,"utf8"),ticket);
  }
  writeFileSync(prefix+".stop","revoked");
  mode="free";
  for(const denied of [()=>false,async()=>true,()=>{throw Error("stale generation");}])
    await assert.rejects(inspect(false,denied));
  assert.equal(readFileSync(active,"utf8"),ticket);
  await inspect(false,()=>true);
  assert.equal(readFileSync(join(state,"project-exclusive","retired-"+ticket),"utf8"),ticket);
  assert.equal(readFileSync(prefix+".stop","utf8"),"revoked");
  assert.equal(existsSync(prefix),false);
  await assert.rejects(inspect(false,()=>true));
});

test("A revoked check needs the exact claim, retained lock and synchronous owner witness",async t=>{
  const {state,root,cwd,scope,tools,host,entry,target}=linked(t,{lane:exclusive,body:"kill -TERM $$"});
  await assert.rejects(call(tools()[1],{entry}),/abnormally/);
  const key=await windowsSnapshot(cwd,scope,limits,undefined,exclusive);
  const ticket=ticketFor(key), inbox=join(root,"project-checks"), prefix=join(inbox,ticket);
  const active=join(state,"project-exclusive","active");
  const trust=host.verificationTrust(key);
  const pending=()=>host.interrupted(inbox,key,"writer",trust,false);
  const archive=confirm=>host.retire(inbox,key,"writer",trust,confirm);
  const archived=()=>host.interrupted(inbox,key,"writer",trust,true);
  assert.equal(pending(),entry);
  assert.throws(archived);
  assert.throws(()=>host.interrupted(inbox,key,"other",trust,false));
  assert.throws(()=>host.interrupted(inbox,key,"writer","f".repeat(64),false));
  assert.throws(()=>host.interrupted(inbox,{...key,generation:7},"writer",trust,false));
  const source=target.key;target.key="moved";assert.throws(pending);target.key=source;
  for(const f of [active,prefix+".request",prefix+".job",prefix+".claimed",prefix+".stop"]){
    const old=readFileSync(f);writeFileSync(f,"bad");assert.throws(pending);writeFileSync(f,old);
  }
  for(const s of ["",".verified",".busy",".refused",".other"]){
    writeFileSync(prefix+s,"conflict");assert.throws(pending);rmSync(prefix+s);
  }
  for(const refused of [undefined,()=>false,()=>1,async()=>true,()=>{throw Error("stale");}]){
    await assert.rejects(archive(refused));
    assert.equal(readFileSync(active,"utf8"),ticket);
  }
  const next={...key,sha:"b".repeat(40),generation:4};
  const issue=(approval)=>requestWindowsBuild(inbox,next,"new",()=>true,()=>true,approval);
  assert.throws(()=>issue(),/replay/);
  assert.throws(()=>issue(()=>archived()===entry));
  await archive(e=>e===entry);
  assert.equal(archived(),entry);
  assert.throws(pending);
  assert.equal(readFileSync(prefix+".stop","utf8"),"revoked");
  assert.equal(host.verify(inbox,key,"1".repeat(64),trust,cwd),false);
  assert.equal(existsSync(prefix),false);
  assert.throws(()=>issue(),/replay/);
  assert.throws(()=>issue(()=>false),/replay/);
  assert.throws(()=>requestWindowsBuild(inbox,next,"writer",undefined,undefined,()=>true),/replay/);
  assert.throws(()=>requestWindowsBuild(inbox,{...next,sha:key.sha},"new",undefined,undefined,()=>true),/replay/);
  // A lost workflow write cannot consume a different project's lock.
  writeFileSync(active,"f".repeat(64),{mode:0o600});
  await archive(e=>e===entry);
  assert.equal(readFileSync(active,"utf8"),"f".repeat(64));
  assert.equal(issue((prior,run)=>run==="writer"&&ticketFor(prior)===ticket&&archived()===entry).state,"requested");
});

test("Different projects share the exclusive queue; a retained active lease stops new checks", async (t) => {
  const state = mkdtempSync(join(tmpdir(), "mm-check-queue-"));
  t.after(() => rmSync(state, { recursive: true, force: true }));
  const provider = ownerProjectChecks(state);
  const projects = ["one", "two", "three"].map(project => linked(t, {
    project, state, provider, lane: exclusive,
    body: "echo started; sleep 0.10; echo ended",
  }));
  const run = p => call(p.tools()[1], {entry:p.entry});
  assert.deepEqual((await Promise.all(projects.slice(0, 2).map(run))).map(r => r.state), ["measured","measured"]);
  const lock = join(state, "project-exclusive", "active");
  writeFileSync(lock, "interrupted", { mode: 0o600, flag: "wx" });
  await assert.rejects(run(projects[2]));
  assert.equal(readFileSync(lock, "utf8"), "interrupted");
});
