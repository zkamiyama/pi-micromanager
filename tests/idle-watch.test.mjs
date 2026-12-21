import test from "node:test";
import assert from "node:assert/strict";
import {IdleWatch} from "../dist/runtime/idle-watch.js";
import {parseProductionPolicy} from "../dist/security/policy.js";

test("The owner may opt in to bounded idle advisories",()=>{
  const read=limits=>parseProductionPolicy({
    mode:"local-owner",projectRoots:[process.cwd()],models:[{provider:"faux",model:"faux-1"}],limits,
  }).limits.idleWarningMs;
  assert.equal(read({}),0);
  for(const ms of [0,1000,3600000])assert.equal(read({idleWarningMs:ms}),ms);
  for(const ms of [-1,200,1000.5,3600001,null,"1000"])assert.throws(()=>read({idleWarningMs:ms}),/idleWarningMs/);
});

test("Idle signals exclude approvals, running tools and shutdown, and fire once per silence",t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const tick=ms=>t.mock.timers.tick(ms);
  let warnings=0;
  const watch=new IdleWatch(1000,()=>warnings++);
  watch.progress();tick(5000);
  assert.equal(warnings,0);
  watch.start();
  tick(900);watch.progress();tick(900);
  assert.equal(warnings,0);
  watch.beginTool();watch.progress();tick(8000);
  assert.equal(warnings,0);
  watch.endTool();tick(1000);tick(60000);
  assert.equal(warnings,1);
  watch.progress();tick(1000);
  assert.equal(warnings,2);
  watch.progress();watch.close();watch.progress();tick(5000);
  assert.equal(warnings,2);
});
