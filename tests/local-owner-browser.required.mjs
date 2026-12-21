// No provider requests. These cases require the real compiled Studio frontend,
// a fresh local-owner repository, and sandboxed Chromium for every test.
import test from 'node:test';
import assert from 'node:assert/strict';
import {ownerBrowser,definition,profile} from './helpers/owner-browser.mjs';

const scope={workflowId:'owner'};
const make=()=>definition(scope.workflowId);
test('Studio removes the launch secret from the URL and rejects unauthenticated reads',async t=>{
  const x=await ownerBrowser(t);
  assert.equal(new URL(x.page.url()).hash,'');
  assert.equal((await x.wire('snapshot',{},'')).status,403);
  const response=await x.post('snapshot');
  assert.equal(response.demo,false);
  assert.deepEqual(response.workflows,[]);
});

test('A socket without the launch secret cannot receive refresh events',async t=>{
  const x=await ownerBrowser(t);
  const result=await x.page.evaluate(()=>new Promise(resolve=>{
    const socket=new WebSocket('ws://'+location.host+'/events');
    const timer=setTimeout(()=>{socket.close();resolve('timeout');},5000);
    socket.onopen=()=>socket.send('wrong-secret');
    socket.onmessage=()=>resolve('disclosed');
    socket.onclose=()=>{clearTimeout(timer);resolve('closed');};
  }));
  assert.equal(result,'closed');
});

test('Studio refuses oversized input and simulated task transitions on real projects',async t=>{
  const x=await ownerBrowser(t);
  assert.equal((await x.wire('create',{...make(),title:'x'.repeat(300000)})).status,413);
  assert.deepEqual((await x.post('snapshot')).workflows,[]);
  await x.post('create',make());
  const before=await x.post('snapshot',scope);
  const response=await x.wire('act',{...scope,expectedRevision:before.workflow.revision,
    commandId:'fake-start',action:{type:'start',taskId:'alpha'}});
  assert.equal(response.status,400);
  assert.match(response.value.error,/Simulation is disabled/);
  assert.deepEqual((await x.post('snapshot',scope)).workflow,before.workflow);
});

test('Unknown runs cannot receive commands or supply conversation history',async t=>{
  const x=await ownerBrowser(t);
  await x.post('create',make());
  for(const op of ['agents.command','agents.history']){
    const result=await x.wire(op,{...scope,taskId:'alpha',sessionId:'other',runId:'missing',action:'abort'});
    assert.equal(result.status,400);
    assert.match(result.value.error,/Run target mismatch/);
  }
  const current=await x.post('snapshot',scope);
  assert.deepEqual(current.runs,[]);
  assert.deepEqual(current.journal.local.artifacts,[]);
});

test('Live workflow changes reach the task list and Journal without a reload',async t=>{
  const x=await ownerBrowser(t);
  await x.post('create',make());
  await x.page.locator('.taskcard').filter({hasText:'Synthetic alpha'}).waitFor();
  await x.page.getByRole('button',{name:'Journal',exact:true}).click();
  await x.page.getByRole('heading',{name:'作業記録',exact:true}).waitFor();
  assert.equal((await x.post('snapshot',scope)).workflow.tasks.alpha.status,'ready');
});

test('A restart rotates the launch secret and restores the saved task exactly once',async t=>{
  const x=await ownerBrowser(t);
  await x.post('create',make());
  const key=await x.page.evaluate(()=>sessionStorage.getItem('key'));
  assert.ok(key);
  await x.restart();
  assert.equal((await x.wire('snapshot',scope,key)).status,403);
  await x.page.locator('.taskcard').filter({hasText:'Synthetic alpha'}).waitFor();
  assert.equal((await x.post('snapshot')).workflows.length,1);
  assert.equal(await x.page.locator('.taskcard').count(),1);
});

test('Rejected commit approval survives a full restart and cannot be reversed or replayed',async t=>{
  const x=await ownerBrowser(t);
  await x.post('create',{...make(),permissions:{default:'deny',actions:{'git.commit':'ask'}}});
  await x.post('auto.configure',{...scope,config:profile});
  await x.post('auto.start',scope);
  const page=x.page;
  await page.getByRole('button',{name:/承認依頼を確認/}).click();
  await page.getByText(/git.commit/).first().waitFor();
  const pending=(await x.post('snapshot',scope)).permissions.approvals.find(a=>a.state==='pending');
  assert.equal(pending.action,'git.commit');
  page.once('dialog',dialog=>dialog.accept());
  await page.getByRole('button',{name:'拒否',exact:true}).click();
  await page.getByText(/rejected/).first().waitFor();
  await x.post('auto.pause',scope);
  await x.restart();
  const reversal=await x.wire('auto.permission.decide',{...scope,approvalId:pending.id,decision:'approved'});
  assert.equal(reversal.status,400);
  const after=await x.post('snapshot',scope);
  assert.equal(after.permissions.approvals.find(a=>a.id===pending.id).state,'rejected');
  assert.deepEqual(after.runs,[]);
});
