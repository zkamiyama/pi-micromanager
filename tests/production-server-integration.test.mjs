import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,symlinkSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {openControlPlane} from '../dist/host/secure-control.js';
import {acquireStateOwner} from '../dist/security/state-owner.js';
import {AutopilotLedger} from '../dist/automation/ledger.js';
import {fixture,workflow,configuration} from './helpers/production-server-fixture.mjs';

test('#79 public server: reject state ancestor, package overlap, foreign project and symlink',async()=>{
  for(const mode of ['state-ancestor','package-ancestor','foreign','contains-foreign','symlink']){
    const x=fixture({stateNested:mode==='state-ancestor',packageNested:mode==='package-ancestor',
      nestedOther:mode==='contains-foreign'});
    try{
      await x.activate();
      if(mode==='foreign')x.setWorkspace(x.other);
      if(mode==='symlink'){
        const alias=join(x.temp,'alias');symlinkSync(x.project,alias);x.setWorkspace(alias);
      }
      await x.peer('create',workflow);
      await x.peer('auto.configure',{workflowId:'wf',config:configuration});
      if(mode==='state-ancestor'||mode==='package-ancestor')x.setWorkspace(x.project);
      await assert.rejects(x.peer('auto.worktree.preview',{workflowId:'wf',taskId:'task'}),
        /overlaps|selected project|canonical|outside|different authorized/i,mode);
    }finally{await x.close();}
  }
});
test('#79 public server: reject managed parent; allow only an exact managed leaf',async()=>{
  const x=fixture();try{
    await x.activate();await x.peer('create',workflow);
    await x.peer('auto.configure',{workflowId:'wf',config:configuration});
    const parent=join(x.state,'managed-worktrees');
    mkdirSync(parent,{recursive:true});
    x.setWorkspace(parent);
    await assert.rejects(x.peer('auto.worktree.preview',{workflowId:'wf',taskId:'task'}),
      /exact managed Worktree leaf/);
    const leaf=join(parent,'a'.repeat(16),'workflow','task');
    mkdirSync(leaf,{recursive:true});x.setWorkspace(leaf);
    // Preview consults the verified selected Workspace and performs Git read
    // checks on the separately authorized source project, never on the leaf.
    const plan=await x.peer('auto.worktree.preview',{workflowId:'wf',taskId:'task'});
    assert.ok(plan.id);
  }finally{await x.close();}
});
test('#79 public activation: persisted production marker cannot be opened in compatibility mode',async()=>{
  const x=fixture();try{
    await x.activate();await x.runtime.dispose();
    await assert.rejects(openControlPlane({...x.host,settings:{}},{workspaces:x.workspaces}),/implicit downgrade/);
  }finally{await x.close();}
});
for(const scenario of ['pause','reconfigure','owner-loss']){
  test('#81 public API: '+scenario+' during asynchronous Git preflight prevents worktree add',
    {timeout:15000},async()=>{
      const x=fixture();
      try{
        await x.activate();
        await x.peer('create',workflow);
        await x.peer('auto.configure',{workflowId:'wf',config:configuration});
        const plan=await x.peer('auto.worktree.preview',{workflowId:'wf',taskId:'task'});
        x.holdPreflight();
        const active=x.peer('auto.worktree.create',{planId:plan.id});
        const rejected=assert.rejects(active,/generation|abort|loss|stopp|control|owner/i);
        await x.waitPreflight;
        if(scenario==='pause')await x.peer('auto.pause',{workflowId:'wf'});
        else if(scenario==='reconfigure')
          await x.peer('auto.configure',{workflowId:'wf',config:{...configuration,maxAttempts:2}});
        else {
          x.lifetime.abort(new Error('Synthetic ownership loss'));
          await assert.rejects(acquireStateOwner(x.state),/owner|locking/,
            'An in-flight Git operation must retain the original owner lock');
        }
        x.releasePreflight();
        await rejected;
        if(scenario==='owner-loss'){
          await x.runtime.dispose();
          const successor=await acquireStateOwner(x.state);
          try{successor.assertHeld();}finally{await successor.release();}
        }
        assert.equal(x.calls.some(c=>c.args.includes('worktree')&&c.args.includes('add')),false,
          'No Git worktree mutation may escape an obsolete operation generation');
        assert.equal(existsSync(plan.path),false);
      }finally{await x.close();}
    });
}

test('S05 public security.readiness differentiates proved application controls and unverified deployment facts',async()=>{
 const x=fixture();
 try{
  await x.activate();
  const evidence=await x.peer('security.readiness',null);
  assert.equal(evidence.mode,'production');
  assert.equal(evidence.universalSafetyGuarantee,false);
  assert.equal(evidence.checks.find(c=>c.id==='host-policy')?.status,'pass');
  assert.equal(evidence.checks.find(c=>c.id==='state-owner')?.status,'pass');
  const unknown=evidence.checks.filter(c=>c.status==='not-verified');
  assert.ok(unknown.length>=4);
  assert.ok(unknown.every(c=>typeof c.evidence==='string'&&c.evidence.length>10));
  assert.ok(unknown.some(c=>c.id==='worker-isolation-on-deployment-host'));
  assert.ok(unknown.some(c=>c.id==='ingress-auth-and-tls'));
 }finally{await x.close();}
});
test('S05 public production peer denies native/runtime/test/permission/model policy downgrades',async()=>{
 const x=fixture();
 try{
  await x.activate();
  await x.peer('create',workflow);
  const proposed=[
   {...configuration,runtime:'pi-web'},
   {...configuration,test:{execution:'trusted-host',file:'node',args:[]}},
   {...configuration,models:{...configuration.models,qc:{provider:'foreign',model:'unexpected'}}},
  ];
  for(const cfg of proposed)await assert.rejects(
    x.peer('auto.configure',{workflowId:'wf',config:cfg}),/Production|allowlist/);
  await assert.rejects(x.peer('auto.propose',{
    goal:'Do not run',provider:'foreign',model:'unknown',runtime:'durable'}),/allowlist/);
  await assert.rejects(x.peer('auto.propose',{
    goal:'Do not run',provider:'faux',model:'faux-1',runtime:'pi-web'}),/Durable/);
  await assert.rejects(x.peer('agents.create',{}),/forbidden/);
  await x.peer('auto.configure',{workflowId:'wf',config:configuration});
 }finally{await x.close();}
});
test('S05 public startup rejects persisted enabled compatibility config before scheduling recovery',async()=>{
 const x=fixture();
 try{
  await x.activate();await x.peer('create',workflow);
  await x.runtime.dispose();
  const db=new AutopilotLedger(join(x.state,'autopilot.sqlite'));
  try{
   db.save('p','orchestra','wf',{...configuration,runtime:'pi-web',
     test:{execution:'trusted-host',file:'node',args:['--test']}});
   db.setStatus('p','orchestra','wf',true,'Synthetic invalid restored profile');
  }finally{db.close();}
  await assert.rejects(x.activate(),/Production requires/);
 }finally{await x.close();}
});

test('Studio starts without native sessions and refuses an injected transport before recovery',async()=>{
  const x=fixture();
  try{
    const unexpected=async()=>assert.fail('Production must never call a native session transport');
    const options={workspaces:x.workspaces,sessions:{create:unexpected},events:{connect:unexpected}};
    await assert.rejects(openControlPlane(x.host,options),/forbidden/);
    // A rejected startup releases its lock before another open is admitted.
    await x.activate();
    assert.deepEqual(await x.peer('list',null),[]);
    assert.equal(x.calls.length,0);
  }finally{await x.close();}
});

test('Local requests and activity subscriptions enforce scope, cancellation and shutdown',async()=>{
  const x=fixture();
  try{
    const runtime=await x.activate();
    const stop=new AbortController();
    const context={
      project:{id:'p',path:x.project,name:'Test project'},
      workspace:{id:'orchestra',projectId:'p',path:x.project,isMain:true},
      signal:stop.signal,send:()=>assert.fail('No activity expected'),
    };
    const foreign={...context,workspace:{...context.workspace,projectId:'other'}};
    assert.throws(()=>runtime.watchActivity(foreign),/scope/);
    await assert.rejects(runtime.request({...foreign,operation:'list',input:null}),/scope/);
    const unsubscribe=runtime.watchActivity(context);
    stop.abort();
    unsubscribe();
    assert.throws(()=>runtime.watchActivity(context),/abort/i);
    await Promise.all([runtime.dispose(),runtime.dispose()]);
    assert.throws(()=>runtime.watchActivity({...context,signal:x.lifetime.signal}),/stopping/);
  }finally{await x.close();}
});

test('Managed worktree lookup rejects a stale workspace before invoking Git',async()=>{
  const x=fixture();
  try{
    const resolve=x.workspaces.resolve;
    x.workspaces.resolve=async selection=>{
      const result=await resolve(selection);
      return {...result,workspace:{...result.workspace,id:'wrong-workspace'}};
    };
    await x.activate();
    await x.peer('create',workflow);
    await x.peer('auto.configure',{workflowId:'wf',config:configuration});
    await assert.rejects(x.peer('auto.worktree.preview',{workflowId:'wf',taskId:'task'}),/authority/);
    assert.equal(x.calls.length,0);
  }finally{await x.close();}
});
