import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import * as host from "../dist/runtime/production-tools.js";

const limits={mode:"local-owner",maxCommandMs:15000,maxWorkspaceBytes:4*1024*1024};
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),"history-")),repo=join(root,"main"),wt=join(root,"writer");
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const git=(cwd,...args)=>execFileSync("git",["-C",cwd,"-c","user.name=Fixture","-c","user.email=nobody@example.invalid",...args],
    {encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  git(root,"init","-q","-b","main",repo);
  const commit=(cwd,msg)=>{git(cwd,"add","--all");git(cwd,"commit","-qm",msg);return git(cwd,"rev-parse","HEAD");};
  const path="仕様 書.md";
  writeFileSync(join(repo,path),"Header\n曲率 i88 old\n");
  writeFileSync(join(repo,"other"),"original\n");
  writeFileSync(join(repo,"raw.bin"),Buffer.from([1,0,3]));
  const first=commit(repo,"Document baseline\n\nOriginal details");
  git(repo,"worktree","add","-qb","work",wt,first);
  writeFileSync(join(repo,"other"),"never expose sibling work\n");
  const sibling=commit(repo,"unrelated branch");
  writeFileSync(join(wt,path),"Header\n曲率 i88 new\n");
  writeFileSync(join(wt,"other"),"updated\n");
  const head=commit(wt,"Update conditions");
  writeFileSync(join(wt,path),"dirty copy, not history\n");
  function tool(kind="implementation",check=()=>{},pin=undefined){
    const tools=host.gitHistoryTools(wt,limits,kind,check,pin);
    assert.deepEqual(tools.map(t=>t.name),["mm_git_history"]);
    assert.equal(tools[0].replay,"safe");
    return async(args,signal)=>{
      const out=await tools[0].execute(args,{}, {abortSignal:signal});
      assert.ok(!out.isError);
      return JSON.parse(out.output[0].text);
    };
  }
  return {tool,root,wt,repo,git,first,sibling,path,head};
}

test("History is local-owner only and scoped to implementation or independent QC",async t=>{
  const {tool,wt,head}=fixture(t);
  for(const cfg of [{...limits,mode:"production"},{...limits,mode:undefined}])
    assert.deepEqual(host.gitHistoryTools(wt,cfg,"implementation",()=>{}),[]);
  for(const role of ["planning","diagnosis","synthesis","workflow_plan"])
    assert.deepEqual(host.gitHistoryTools(wt,limits,role,()=>{}),[]);
  const read=tool("qc",()=>{},head);
  assert.equal((await read({action:"log"})).head,head);
  await assert.rejects(tool("qc",()=>{},"a".repeat(40))({action:"log"}));
  await assert.rejects(tool("implementation",()=>{throw Error("inactive");})({action:"log"}));
  await assert.rejects(read({action:"log"},AbortSignal.abort()));
});

test("History tracks changes, exact earlier files, matching lines and both sides of a diff",async t=>{
  const {tool,wt,git,head,first,path}=fixture(t);
  const read=tool();
  const before=git(wt,"status","--porcelain");
  const stable=readFileSync(git(wt,"rev-parse","--path-format=absolute","--git-path","index"));
  const literal=await read({action:"log",path,text:"i88"});
  assert.match(literal.text,/Document baseline/);
  assert.doesNotMatch(literal.text,/Update conditions/);
  const lines=await read({action:"log",path,pattern:"i[0-9]+ (old|new)"});
  assert.match(lines.text,/Update conditions/);
  assert.match((await read({action:"log",message:"conditions"})).text,/Update conditions/);
  assert.equal((await read({action:"log",path:"nonexistent"})).text,"");
  const page=await read({action:"log",limit:1});
  assert.equal(page.nextOffset,1);
  assert.equal((await read({action:"log",offset:page.nextOffset})).text.startsWith(first),true);
  const show=await read({action:"show",revision:first.slice(0,9)});
  assert.equal(show.revision,first);
  assert.match(show.text,/Original details/);
  assert.match(show.text,/仕様 書\.md/);
  assert.match(show.text,/other/);
  const old=await read({action:"file",path,revision:first,offset:1,limit:1});
  assert.equal(old.text,"曲率 i88 old");
  assert.equal(old.nextOffset,null);
  assert.equal((await read({action:"file",path})).text,"Header\n曲率 i88 new");
  const diff=await read({action:"diff",base:first,revision:head,path});
  assert.match(diff.text,/-曲率 i88 old\n\+曲率 i88 new/);
  assert.doesNotMatch(diff.text,/other|dirty copy/);
  assert.match((await read({action:"show",path})).text,/\+曲率 i88 new/);
  const blame=await read({action:"blame",path});
  assert.ok(blame.text.includes(first)&&blame.text.includes(head));
  assert.doesNotMatch(blame.text,/example.invalid|dirty copy/);
  assert.equal((await read({action:"blame",path,limit:1})).nextOffset,1);
  assert.equal((await read({action:"blame",path,offset:1})).nextOffset,null);
  assert.equal(git(wt,"status","--porcelain"),before);
  assert.equal(git(wt,"rev-parse","HEAD"),head);
  assert.deepEqual(readFileSync(git(wt,"rev-parse","--path-format=absolute","--git-path","index")),stable);
});

test("History rejects sibling commits, refs, rev expressions, bad options, ambiguous paths and binary data",async t=>{
  const {tool,root,repo,path,first,sibling,git}=fixture(t), read=tool();
  const out=join(root,"no-output");
  for(const revision of [sibling,sibling.slice(0,9),"main","-p","HEAD@{0}","HEAD^","--output="+out,"a".repeat(40),"da","",first+":other"]){
    await assert.rejects(read({action:"show",revision}));
  }
  for(const bad of ["/etc/passwd","../other",".git/config","a//b",":(top)other","./other","--output="+out,"a\\b","a\u0000b",""]){
    await assert.rejects(read({action:"log",path:bad}));
  }
  for(const q of [{action:"push"},{action:"file",path:"raw.bin"},{action:"diff",base:sibling},
    {action:"diff"},{action:"blame"},{action:"log",text:"bad",pattern:"bad"},{action:"log",pattern:"["},
    {action:"file",path,offset:-1},{action:"log",limit:0},{action:"log",limit:99999},{action:"log",text:""},
    {action:"log",extra:"--output="+out},{action:"show",message:"bad"},{action:"file",path,base:first}]){
    await assert.rejects(read(q));
  }
  assert.equal((await read({action:"log",text:"--output="+out})).text,"");
  assert.equal(existsSync(out),false);
  git(repo,"config","diff.example.textconv","touch "+out);
  await assert.rejects(read({action:"show",path}));
  assert.equal(existsSync(out),false);
  await assert.rejects(host.gitHistoryTools(repo,limits,"implementation",()=>{})[0].execute({action:"log"},{},{}));
});

test("Large UTF-8 sources page by line across pipe chunk boundaries",async t=>{
  const {tool,wt,git}=fixture(t),read=tool();
  const line="観測した画像と条件を照合する".repeat(8);
  writeFileSync(join(wt,"source.txt"),(line+"\n").repeat(800));
  git(wt,"add","source.txt");git(wt,"commit","-qm","large source");
  const item=await read({action:"file",path:"source.txt",offset:795,limit:5});
  assert.equal(item.text,Array(5).fill(line).join("\n"));
  assert.equal(item.nextOffset,null);
  assert.equal((await read({action:"file",path:"source.txt",offset:200,limit:20})).nextOffset,220);
});

test("History never presents overflowing tool output as a complete answer",async t=>{
  const {tool,wt,git}=fixture(t);
  writeFileSync(join(wt,"large"),"a".repeat(200000));
  git(wt,"add","large");git(wt,"commit","-qm","Oversized line");
  await assert.rejects(tool()({action:"file",path:"large"}),/limit|large|narrow/i);
});
