import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { projectDocument } from "../application/project-document.mjs";

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "planner-source-"));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const git=(...args)=>execFileSync("/usr/bin/git",["-c","user.name=Test","-c","user.email=test@example.test",
    "-c","core.hooksPath=/dev/null",...args],{cwd,encoding:"utf8"}).trim();
  git("init","-q");
  const path = "docs/検証.md";
  mkdirSync(join(cwd,"docs"));
  writeFileSync(join(cwd,path),["original instructions","secret marker placeholder",...Array(199).fill("line"),"end"].join("\n"));
  writeFileSync(join(cwd,"hidden.md"),"tracked title");
  writeFileSync(join(cwd,"bad.md"),Buffer.of(0xff));
  symlinkSync("hidden.md",join(cwd,"alias.md"));
  git("add",".");git("commit","-qm","initial");
  writeFileSync(join(cwd,path),"uncommitted edits");
  writeFileSync(join(cwd,"new.md"),"untracked");
  return { cwd,path,git };
}

test("Planner reads bounded committed Markdown only; pagination cannot straddle revisions",async t=>{
  const {cwd,path,git}=fixture(t), read=projectDocument(()=>cwd);
  const first=await read({path,line:1});
  assert.equal(first.sha,git("rev-parse","HEAD"));
  assert.deepEqual(first.lines.slice(0,2),["original instructions","[withheld]"]);
  assert.equal(first.next,201);
  const last=await read({path,line:first.next});
  assert.deepEqual(last.lines,["line","end"]);
  assert.equal(last.next,null);
  git("commit","-qam","new");
  await assert.rejects(read({path,line:1}),/HEAD changed/);
});

test("Planner cannot choose another repository, pass commands or read links and private paths",async t=>{
  const {cwd,path}=fixture(t);
  let root=cwd;
  const read=projectDocument(()=>root);
  for(const name of ["/etc/hosts","../other.md",".git/config.md","docs/../hidden.md","docs/*","alias.md",
    "spec.txt","bad.md","new.md","-z.md","a.md\n","C:\\file.md",".config/auth.md"]) {
    assert.ok((await read({path:name,line:1})).error);
  }
  for(const args of [undefined,{}, {path,line:0},{path,line:1,argv:[]},{path,line:999}])
    assert.ok((await read(args)).error);
  root=fixture(t).cwd;
  await assert.rejects(read({path,line:1}),/source changed/);
});
