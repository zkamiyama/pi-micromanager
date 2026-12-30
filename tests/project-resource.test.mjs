import test from "node:test";
import assert from "node:assert/strict";
import { closeSync, mkdtempSync, openSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resources, checkUser, treeSnapshot, grant } from "../application/project-resources.mjs";
import { digest } from "../dist/security/windows-broker.js";
import { automaticInspection } from "../dist/host/project-interruption.js";
import { observedRetirement } from "../dist/automation/ledger.js";
import { localPermissions } from "../dist/core/permissions.js";

function fixture(t) {
  const cwd=mkdtempSync(join(tmpdir(),"job-fence-"));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  return cwd;
}

test("A scope is pinned data, not a command, permission or outcome",t=>{
  const cwd=fixture(t),entry="trial.py",guard="guard.py";
  const key={repository:"a".repeat(64),sha:"b".repeat(40),profile:"project-exclusive-v1"};
  const input={cwd,entry,key};
  const file=join(fixture(t),"resources.json");
  const contents="raise SystemExit(1)\n";
  const files={[entry]:digest(contents),[guard]:digest(contents)};
  for(const name of Object.keys(files))writeFileSync(join(cwd,name),contents);
  const one={repository:key.repository,sha:key.sha,entry,files,guard,job:"Global\\Example-v1",
    prefix:"sample-",journal:"watch.log",layout:["work","watch.log"]};
  function pin(list=[one]){
    const data=JSON.stringify({version:1,pythonSha256:"d".repeat(64),resources:list});
    writeFileSync(file,data,{mode:0o600});
    return digest(data)+":"+file;
  }
  assert.deepEqual(resources(input,pin()).contract.layout,["watch.log","work"]);
  for(const bad of [
    {job:"Local\\unrelated"},{job:"Global\\bad\\name"},{command:"shutdown"},{safe:true},
    {repository:"b".repeat(64)},{sha:"a".repeat(40)},{guard:entry},{prefix:"../tmp"},
    {layout:["other"]},{layout:["watch.log","WATCH.log"]},{journal:"../other"},
    {files:{[entry]:digest(contents)}},{files:{...files,"../escape":digest(contents)}},
  ])assert.throws(()=>resources(input,pin([{...one,...bad}])));
  assert.throws(()=>resources(input,pin([one,one])));
  assert.throws(()=>resources({...input,key:{...key,profile:"project-v1"}},pin()));
  const valid=pin();
  writeFileSync(file,"{}");
  assert.throws(()=>resources(input,valid));
  writeFileSync(join(cwd,guard),"print(1)");
  assert.throws(()=>resources(input,pin()));
});

test("Workspace evidence rejects existing users, links and changing snapshots",t=>{
  if(process.platform!=="linux")return;
  const cwd=fixture(t),f=join(cwd,"a");
  writeFileSync(f,"first");
  // Other parallel sandbox suites may deliberately make their /proc
  // entries unreadable. Exercise a known user; never waive EACCES in the host.
  const check=()=>checkUser(cwd,String(process.pid));
  check();
  const prior=treeSnapshot(cwd);
  const open=openSync(f,"a");
  try { assert.throws(check); } finally { closeSync(open); }
  check();
  writeFileSync(f,"second");
  assert.notEqual(treeSnapshot(cwd),prior);
  symlinkSync(f,join(cwd,"link"));
  assert.throws(()=>treeSnapshot(cwd));
});

test("A fresh nonce, original ticket and bounded nonempty observation are mandatory",()=>{
  const req={nonce:"a".repeat(48),ticket:"b".repeat(64)};
  const good={...req,digest:digest("proof"),files:8,samples:4};
  const parse=x=>grant(JSON.stringify(x)+"\r\n",req);
  assert.deepEqual(parse(good),good);
  for(const change of [{nonce:""},{ticket:digest("other")},{files:0},{samples:1},{samples:1.5},
    {digest:"yes"},{files:8193},{samples:32769},{exitCode:0},{join:true}]){
    assert.throws(()=>parse({...good,...change}));
  }
  assert.throws(()=>grant(JSON.stringify(good)+"\n{}",req));
  assert.throws(()=>grant(JSON.stringify(good)+"\n\n",req));
});

test("Technical interruption proof never grants a measurement or changes review policy",()=>{
  const c={runtime:"durable",managedWorktrees:true,test:{execution:"sandbox"},quality:{},recovery:{}};
  const permitted=(permissions,change={})=>automaticInspection({config:{...c,...change}},permissions);
  assert.equal(permitted(localPermissions(true)),true);
  for(const permissions of [undefined,{},localPermissions(false),{default:"allow"}])assert.equal(permitted(permissions),false);
  for(const change of [{quality:null},{recovery:null},{automaticDiagnosis:{}},{publication:{}},
    {finalization:{}},{runtime:"legacy"},{managedWorktrees:false},{test:{execution:"shell"}}])
    assert.equal(permitted(localPermissions(true),change),false);
  const target={ticket:digest("one"),sha:"c".repeat(40),generation:1,job:digest("job"),proof:digest("native")};
  const info={kind:"windows-job-v1",scope:digest("scope"),files:8,samples:4,observation:digest("scan")};
  const receipt=observedRetirement(target,info);
  assert.equal(receipt.state,"retired");
  assert.equal(receipt.exitCode,undefined);
  assert.equal(receipt.manifest,undefined);
  for(const change of [{kind:"owner"},{observation:true},{scope:""},{exitCode:0},{samples:1},{files:0}])
    assert.throws(()=>observedRetirement(target,{...info,...change}));
  for(const change of [{ticket:digest("two")},{sha:"a".repeat(40)},{proof:digest("new")},{generation:3}])
    assert.notEqual(observedRetirement({...target,...change},info).decision,receipt.decision);
});
