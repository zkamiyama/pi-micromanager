// Exercise the shipped HTTP endpoint and browser. All writes stay in one
// disposable repository. No synthetic host, global credentials or live model.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {openStudio} from '../../studio/server.mjs';

export const model={provider:'faux',model:'faux-1'};
export const profile={
  runtime:'durable',managedWorktrees:true,workspaces:{},maxConcurrentRuns:4,
  models:{implementer:model,qc:model,planner:model,architect:model},
  test:{execution:'sandbox',file:'node',args:['--test','acceptance.test.mjs'],timeoutMs:10000},maxAttempts:2,
};
export function definition(id,names=['alpha']){
  return {id,title:'Studio acceptance '+id,maxQcRounds:2,
    maxParallelByRole:{implementer:4,reviewer:2,architect:2,planner:1},
    permissions:{default:'deny',actions:{'git.commit':'allow','git.integrate':'allow'}},
    tasks:names.map(name=>({id:name,title:'Synthetic '+name,kind:'implementation',role:'implementer',dependsOn:[],
      description:(name==='abort-probe'?'ACCEPTANCE_ABORT_HOLD: ':'')+'Write only acceptance.txt with exactly synthetic acceptance confirmed followed by a newline. Commit using mm_git_commit. Do not publish.',
      acceptanceCriteria:['The marker must match exactly.','Existing acceptance.test.mjs passes without edits.']}))};
}

export async function ownerBrowser(t){
  const root=mkdtempSync(join(tmpdir(),'mm-studio-owner-')),project=join(root,'project'),state=join(root,'state');
  let browser,app,page;
  async function close(){
    await page?.close();
    await app?.close();
    page=app=undefined;
  }
  t.after(async()=>{
    try{await close();rmSync(root,{recursive:true,force:true});}
    finally{await browser?.close();}
  });
  const git=(...args)=>execFileSync('/usr/bin/git',args,{cwd:root,env:{
    PATH:'/usr/bin:/bin',HOME:root,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});
  git('init','-q','-b','main',project);
  git('-C',project,'config','user.name','Studio fixture');
  git('-C',project,'config','user.email','test@example.invalid');
  writeFileSync(join(project,'acceptance.test.mjs'),"import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';assert.equal(readFileSync('acceptance.txt','utf8'),'synthetic acceptance confirmed\\n');\n");
  git('-C',project,'add','acceptance.test.mjs');
  git('-C',project,'commit','-qm','Fixture');
  browser=await chromium.launch({chromiumSandbox:true});
  async function start(){
    app=await openStudio({state,project,models:[model],
      limits:{maxConcurrentRuns:4,maxModelRequests:24,maxToolCalls:64,maxRunMs:300000}});
    page=await browser.newPage({viewport:{width:1520,height:1100}});
    page.setDefaultTimeout(12000);
    await page.addInitScript(() => localStorage.setItem("studio-tip-language", "ja"));
    await page.goto('http://'+app.authority+'/#'+app.secret);
    await page.locator('.mode').filter({hasText:'ローカル保存'}).waitFor();
  }
  await start();
  const wire=(op,input={},key)=>page.evaluate(async({op,input,key})=>{
    const response=await fetch('/api/'+op,{method:'POST',headers:{
      'Content-Type':'application/json',Authorization:'Bearer '+(key??sessionStorage.getItem('key'))},
      body:JSON.stringify(input)});
    return {status:response.status,value:await response.json().catch(()=>null)};
  },{op,input,key});
  async function post(op,input){
    if((op==='auto.start'||op==='auto.pause') && input.expectedGeneration===undefined){
      const {auto}=await post('snapshot',{workflowId:input.workflowId});
      input={...input,expectedGeneration:auto.generation};
    }
    const result=await wire(op,input);
    if(result.status!==200)throw Error(op+' returned '+result.status+': '+result.value?.error);
    return result.value;
  }
  return {state,get page(){return page;},wire,post,async restart(){await close();await start();}};
}
