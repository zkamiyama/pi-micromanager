/** Local publication rehearsal. No provider, credentials, network, or gh process.
 * Only Git ref writes target the temporary bare repository. Lose each successful
 * response once, keeping the state observed by a reopened publisher. */
import {readFileSync,writeFileSync,renameSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

export const REPOSITORY='fixture/acceptance';
const SHA=/^[a-f0-9]{40}$/;
const fail=message=>{throw new Error(message);};
export function validTrialPrefix(prefix){return /^e2e\/rehearsal-[a-z0-9]{8,40}$/.test(prefix);}
export function assertTrialIdentity(config){
 if(config.repository!==REPOSITORY||!validTrialPrefix(config.prefix)||
   config.base!==config.prefix+'-base'||config.head!==config.prefix+'-final'||
   !SHA.test(config.seedSha)||!/^examples\/acceptance\/[a-z0-9]{8,40}$/.test(config.fixture))fail('trial-scope-refused');
}
export function assertFixtureChanges(paths,fixture){
 const allowed=new Set([fixture+'/a.txt',fixture+'/b.txt']);
 if(paths.length<1||paths.length>2||paths.some(p=>!allowed.has(p)))fail('unexpected-source-change');
}
export function assertApproval(a,trial,expectedSha){
 if(!['git.push','github.pr.create','github.pr.merge'].includes(a.action)||a.taskId!=='mm-final-integration'||
   !SHA.test(a.headSha)||a.headSha!==expectedSha||a.state!=='pending')fail('approval-subject-refused');
 let t;try{t=JSON.parse(a.target);}catch{fail('approval-subject-refused');}
 // PermissionLedger persists the exact destination tuple, not merely an alias.
 if(!t||t.repository!==trial.repository||t.sourceBranch!==trial.head||
   t.pushUrl!=='https://github.com/'+trial.repository+'.git')fail('approval-subject-refused');
}

const ok=(stdout='')=>({exitCode:0,signal:null,stdout,stderr:'',stdoutTruncated:false,stderrTruncated:false});
const valid=r=>r.exitCode===0&&!r.signal&&!r.stdoutTruncated&&!r.stderrTruncated;
export function wrapAcceptanceExec(exec,trial){
 assertTrialIdentity(trial);
 if(!isAbsolute(trial.bare))fail('local-bare-repository-required');
 const snapshot=()=>{
  if(!trial.controlDataDirectory)return undefined;
  const db=new DatabaseSync(join(trial.controlDataDirectory,'autopilot.sqlite'),{readOnly:true,allowExtension:false});
  try{return JSON.stringify(db.prepare('SELECT scope,workflow_id,enabled,generation FROM autopilots ORDER BY scope,workflow_id').all());}
  finally{db.close();}
 };
 const load=()=>JSON.parse(readFileSync(trial.transport,'utf8'));
 const update=fn=>{
  const s=load(),temp=trial.transport+'.next';
  fn(s);
  writeFileSync(temp,JSON.stringify(s),{mode:0o600});
  renameSync(temp,trial.transport);
  return s;
 };
 const count=key=>update(s=>{s[key]=(s[key]??0)+1;if(s[key]>1)fail('duplicate-remote-mutation');});
 const canonical='https://github.com/'+trial.repository+'.git';
 const lose=key=>{update(s=>{s[key]=true;});throw new Error('Synthetic test lost '+key+' reply');};
 return async request=>{
  const {args,file,signal}=request;
  signal.throwIfAborted();
  const generation=snapshot();
  const mutate=async(sha,argv,key)=>{
   if(!SHA.test(sha))fail('unexpected-source-change');
   const result=await exec({...request,file:'git',args:['-C',request.cwd??args[1],'diff','--name-only',trial.seedSha,sha,'--']});
   if(!valid(result))fail('source-inspection-failed');
   assertFixtureChanges(result.stdout.trimEnd().split('\n'),trial.fixture);
   signal.throwIfAborted();
   if(snapshot()!==generation)fail('operator-generation-changed');
   count(key);
   return exec({...request,file:'git',args:argv});
  };
  if(file==='git'||file==='/usr/bin/git'){
   if(args[0]!=='-C')fail('unexpected-command');
   if(['remote','rev-parse','ls-files','diff-files','symbolic-ref','merge-base','status'].includes(args[2]))return exec(request);
   if(args.length!==6||args[4]!==canonical)fail('remote-identity-refused');
   if(args[2]==='ls-remote'&&args[3]==='--heads'&&args[5]==='refs/heads/'+trial.head)
    return exec({...request,args:args.with(4,trial.bare)});
   const match=/^([a-f0-9]{40}):refs\/heads\/(.+)$/.exec(args[5]);
   if(args[2]!=='push'||args[3]!=='--porcelain'||match?.[2]!==trial.head)fail('remote-identity-refused');
   const pushed=await mutate(match[1],args.with(4,trial.bare),'pushCalls');
   if(!valid(pushed))return pushed;
   update(s=>{s.headSha=match[1];});
   lose('pushReplyLost');
  }
  const state=load();
  if(file!=='gh')fail('unexpected-command');
  if(args[0]==='api'){
   const expected=['api','--method','PUT','repos/'+trial.repository+'/pulls/1/merge',
    '--include','-f','sha='+state.headSha,'-f','merge_method=merge'];
   if(!state.pr||state.pr.isDraft||JSON.stringify(args)!==JSON.stringify(expected))fail('remote-operation-refused');
   const merged=await mutate(state.headSha,['--git-dir='+trial.bare,'update-ref','refs/heads/'+trial.base,state.headSha,trial.seedSha],'mergeCalls');
   if(!valid(merged))return merged;
   update(s=>{s.pr.state='MERGED';s.mergeSha=s.headSha;});
   lose('mergeReplyLost');
  }
  const arg=name=>args.includes(name)?args[args.indexOf(name)+1]:undefined;
  if(args[0]!=='pr'||arg('--repo')!==trial.repository)fail('remote-identity-refused');
  if(args[1]==='list'&&arg('--head')===trial.head)return ok(JSON.stringify(state.pr?[state.pr]:[]));
  if(args[1]==='create'&&arg('--head')===trial.head&&arg('--base')===trial.base&&args.includes('--draft')&&state.headSha){
   count('createCalls');
   const created=update(s=>{s.pr={number:1,url:'https://github.com/'+trial.repository+'/pull/1',headRefName:trial.head,
    baseRefName:trial.base,headRefOid:s.headSha,isCrossRepository:false,body:arg('--body'),isDraft:true,state:'OPEN',autoMergeRequest:null};});
   return ok(created.pr.url+'\n');
  }
  if(!state.pr||args[2]!=='1')fail('remote-identity-refused');
  if(args[1]==='view')return ok(JSON.stringify(state.pr));
  if(args[1]==='checks')return ok(JSON.stringify([{name:'simulated-rehearsal-check',bucket:'pass'}]));
  if(args[1]==='ready'){count('readyCalls');update(s=>{s.pr.isDraft=false;});return ok();}
  fail('remote-operation-refused');
 };
}
