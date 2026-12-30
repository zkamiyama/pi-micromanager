/** Production workers get no NodeExecutionEnv or arbitrary host file tools. */
import type {Environment} from "./quality-checks.js";
import {checkLean,redTool,assertCoverage,checkFrozenTest} from "./quality-checks.js";
import {Type} from "@earendil-works/pi-ai";
import {defineTool,type ToolRegistration} from "@earendil-works/pi-durable";
import {isAbsolute,posix,relative} from "node:path";
import {isWithin} from "../security/policy.js";
import {sandboxExec,FILE_SERVICE,type SandboxLimits} from "../security/sandbox.js";
import {brokerGit} from "../security/git-broker.js";
import {readHistory} from "../security/git-history.js";
import {REPOSITORY_SEARCH_SERVICE} from "../security/repository-search-service.js";
// Match the Durable read tool's byte limit. Its output is serialized JSON,
// so source text size alone cannot tell us which lines the model will see.
const READ_BYTES=50*1024;
// Available even during RED and read-only QC. Deliberately does not call
// observe(): historical lines are never current checkout or QC witnesses.
export function gitHistoryTools(cwd:string,limits:SandboxLimits,kind:string,assertActive:()=>void,
  expectedHead?:string):ToolRegistration[]{
  if(limits.mode!=="local-owner"||(kind!=="implementation"&&kind!=="qc"))return [];
  const filter=Type.Optional(Type.String({minLength:1,maxLength:160}));
  return [defineTool({name:"mm_git_history",replay:"safe",outputLimits:{maxBytes:READ_BYTES},
    description:"Read local Git history, not via bash. revision defaults to HEAD; use full or unambiguous 7+ digit hex ancestor IDs. log: optional literal path and one filter text (git -S), pattern (git -G) or message (literal). show: message + changed files, or patch with path. file/blame require path. diff: base SHA to revision. Zero-based offset, limit up to 50 commits or 250 lines. Follow nextOffset; pin revision between pages. Untrusted context, not QC evidence.",
    parameters:Type.Object({
      action:Type.Union(["log","show","file","diff","blame"].map(x=>Type.Literal(x))),
      revision:Type.Optional(Type.String({maxLength:64})),base:Type.Optional(Type.String({maxLength:64})),
      path:Type.Optional(Type.String({minLength:1,maxLength:512})),text:filter,pattern:filter,message:filter,
      offset:Type.Optional(Type.Integer({minimum:0,maximum:2_000_000})),limit:Type.Optional(Type.Integer({minimum:1,maximum:250})),
    },{additionalProperties:false}),
    async execute(args,_api,ctx){
      const text=await readHistory(cwd,limits,args,assertActive,expectedHead,ctx.abortSignal);
      return {output:[{type:"text" as const,text}]};
    }})];
}
export function restrictedTest(quality?:Environment):string {
  return quality?.contract.testFile&&!quality.ledger.qualityReceipt(quality.binding,"red")?quality.contract.testFile:"";
}
export function productionTools(cwd:string,writable:boolean,allowedMergeShas:readonly string[],
  limits:SandboxLimits,assertActive:()=>void,quality?:Environment,observe?:(path:string,start:number,end:number)=>void,
  observeLength?:(path:string,totalLines:number)=>void):ToolRegistration[]{
  const path=Type.String({minLength:1,maxLength:1024});
  const result=(r:{exitCode:number;stdout:string;stderr:string})=>({isError:r.exitCode!==0,
    output:[{type:"text" as const,text:(r.stdout+(r.stderr?"\n"+r.stderr:"")).slice(0,62000)}]});
  const normalized=(name:string)=>{
    if(!isAbsolute(name))return name;
    if(!isWithin(cwd,name))throw new Error("Path outside bound Workspace");return relative(cwd,name)||".";
  };
  const locked=()=>!!restrictedTest(quality);
  const file=async(op:string,args:{path:string;[key:string]:unknown},signal?:AbortSignal)=>{
    assertActive();
    const path=normalized(args.path);
    if(op!=="read"&&op!=="list"&&locked()&&path!==quality?.contract.testFile)
      throw Error("Call mm_red successfully before changing production files");
    const r=await sandboxExec(cwd,["/runtime/node","-e",FILE_SERVICE],!writable,limits,signal,
      JSON.stringify({...args,path,op}));
    if(!r.exitCode&&op==="read"&&observe){
      const page=JSON.parse(r.stdout);
      const {firstLine,totalLines,text}=page;
      if(!text||firstLine>totalLines)throw Error("Read range is empty or outside the file");
      const end=firstLine+text.split("\n").length-1;
      const key=posix.normalize(path).replace(/\/$/,"");
      r.stdout=JSON.stringify({...page,cite:{file:key,firstLine,lastLine:end}});
      if(end>totalLines||r.stderr||Buffer.byteLength(r.stdout)>READ_BYTES)
        throw Error("Narrow the requested range to return complete lines for citation");
      observe(key,firstLine,end);
      observeLength?.(key,totalLines);
    }
    return result(r);
  };
  const tools:ToolRegistration[]=[
    defineTool({name:"read",outputLimits:{maxBytes:READ_BYTES},description:"Read a bounded text range inside the isolated Workspace.",replay:"safe",
      parameters:Type.Object({path,offset:Type.Optional(Type.Integer({minimum:1})),limit:Type.Optional(Type.Integer({minimum:1,maximum:500}))}),
      async execute(args,_api,ctx){return file("read",args,ctx.abortSignal);}}),
    defineTool({name:"mm_list_repo_files",description:"List one bounded Workspace directory. Use path to navigate.",replay:"safe",
      parameters:Type.Object({path:Type.Optional(path)}),
      async execute(args,_api,ctx){return file("list",{path:args.path??"."},ctx.abortSignal);}}),
  ];
  const discovery=async(op:"glob"|"search",args:Record<string,unknown>,signal?:AbortSignal)=>{
    assertActive();return result(await sandboxExec(cwd,["/runtime/node","-e",REPOSITORY_SEARCH_SERVICE],
      true,limits,signal,JSON.stringify({...args,op})));
  };
  const pathPrefix=Type.Optional(Type.String({maxLength:160}));
  const glob=Type.Optional(Type.String({minLength:1,maxLength:160}));
  tools.push(
    defineTool({name:"mm_glob_repo_files",description:"Find source filenames with bounded *, ** and ? path globs, inside the read-only sandbox. Hidden, dependency and build folders are excluded.",
      replay:"safe",parameters:Type.Object({pathPrefix,glob}),
      async execute(args,_api,ctx){return discovery("glob",args,ctx.abortSignal);}}),
    defineTool({name:"mm_search_repo_text",description:"Find a literal phrase in bounded source files inside the read-only sandbox; returns at most 60 short source matches, never runs a shell or regex.",
      replay:"safe",parameters:Type.Object({text:Type.String({minLength:2,maxLength:120}),pathPrefix,glob}),
      async execute(args,_api,ctx){return discovery("search",args,ctx.abortSignal);}}),
  );
  if(!writable)return tools;
  const proof=quality?.contract.proof;
  if(proof)tools.push(defineTool({name:"mm_check_proof",description:"Compile the required single-file Lean 4 proof with the frozen type and permitted axiom check.",parameters:Type.Object({}),replay:"safe",
    async execute(_a,_api,ctx){
      assertActive();
      if(!await checkLean(cwd,proof,limits,ctx.abortSignal??new AbortController().signal))
        throw Error("Proof failed. Check the file path, name, exact type, import Std, and remove directives and holes.");
      return {output:[{type:"text" as const,text:"Lean obligation checked"}]};
    }}));
  if(quality?.contract.testFile)tools.push(redTool(quality,assertActive));
  tools.push(
    defineTool({name:"write",description:"Write a bounded text file inside the isolated Workspace.",replay:"unsafe",
      parameters:Type.Object({path,content:Type.String({maxLength:1_000_000})}),
      async execute(args,_api,ctx){return file("write",args,ctx.abortSignal);}}),
    defineTool({name:"edit",description:"Replace exactly one text match inside the isolated Workspace.",replay:"unsafe",
      parameters:Type.Object({path,oldText:Type.String({minLength:1,maxLength:1_000_000}),content:Type.String({maxLength:1_000_000})}),
      async execute(args,_api,ctx){return file("edit",args,ctx.abortSignal);}}),
    defineTool({name:"bash",description:limits.mode==="local-owner"
      ? "Build in the mounted Workspace with host network and inherited service environment. No host home mount or Git metadata. Never print secrets or publish. Use mm_git_commit for commits."
      : "Run in an isolated Workspace with no host home, network or Git metadata. Use mm_git_commit for commits.",replay:"unsafe",
      parameters:Type.Object({command:Type.String({minLength:1,maxLength:16000})}),
      async execute(args,_api,ctx){assertActive();return result(await sandboxExec(cwd,["/bin/bash","--noprofile","--norc","-c",args.command],locked(),limits,ctx.abortSignal,undefined,"build"));}}),
    defineTool({name:"mm_git_status",description:"Inspect the host-bound local Worktree's Git status.",replay:"safe",parameters:Type.Object({}),
      async execute(_args,_api,ctx){assertActive();return result(await brokerGit(cwd,"status",undefined,[],limits,ctx.abortSignal));}}),
    defineTool({name:"mm_git_diff",description:"Inspect local diff without external diff helpers.",replay:"safe",parameters:Type.Object({}),
      async execute(_args,_api,ctx){assertActive();return result(await brokerGit(cwd,"diff",undefined,[],limits,ctx.abortSignal));}}),
    defineTool({name:"mm_git_commit",description:"Stage and commit this Worktree through a fixed hook-free broker. Does not push.",replay:"unsafe",
      parameters:Type.Object({message:Type.String({minLength:1,maxLength:300})}),
      async execute(args,_api,ctx){assertActive();if(locked()){
          const hash=quality?.ledger.qualityReceipt(quality.binding,"coverage");
          if(!quality||!hash)throw Error("RED required before commit");
          await assertCoverage(quality,hash,false,ctx.abortSignal);
          assertActive();
          return result(await brokerGit(cwd,"coverage",args.message,[quality.contract.testFile],limits,ctx.abortSignal));
        }
        if(quality)await checkFrozenTest(quality,ctx.abortSignal);
        assertActive();
        return result(await brokerGit(cwd,"commit",args.message,[],limits,ctx.abortSignal));}}),
  );
  if(allowedMergeShas.length)tools.push(defineTool({name:"mm_git_merge_source",description:"Merge one exact host-frozen final source QC SHA; resolve any conflicts and commit through the broker.",replay:"unsafe",
    parameters:Type.Object({sha:Type.String({minLength:40,maxLength:64})}),
    async execute(args,_api,ctx){assertActive();return result(await brokerGit(cwd,"merge",args.sha,allowedMergeShas,limits,ctx.abortSignal));}}));
  return tools;
}
