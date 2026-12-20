import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { runAgy } from "../dist/runtime/agy-cli.js";

const instructions = "Independent review";
const schema = { type: "object", properties: { answer: { type: "string" } } };
const payload = { text: "$HOME\n日本語 + private context" };

function fake(t, script) {
  const dir = mkdtempSync(join(tmpdir(), "fake agy "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "mock.mjs");
  const marker = join(dir, "marker");
  writeFileSync(
    file,
    `#!${process.execPath}
import {readFileSync,writeFileSync} from "node:fs";
import assert from "node:assert/strict";
const marker=${JSON.stringify(marker)};
const agent="micromanager-worker";
const emit=event=>console.log(JSON.stringify(event));
const init={event:"init",conversation_id:"a",init:{agent,tools:[],permission_mode:"request-review",cwd:process.cwd()}};
const result={event:"result",result:{conversation_id:"a",status:"SUCCESS",structured_output:{answer:"有効"},num_turns:1}};
async function input(){
 let buf="";
 for await(const c of process.stdin)buf+=c;
 return JSON.parse(buf);
}
${script}`,
    { mode: 0o700 },
  );
  return {
    file,
    marker,
    run: (signal) => runAgy(file, instructions, schema, payload, signal),
  };
}

test("agy uses a fresh custom agent and scoped stdin, returns only structured output, and removes the workspace", async (t) => {
  const { run, marker } = fake(
    t,
    `
assert.deepEqual(process.argv.slice(2),["--agent",agent,"--input-format","stream-json","--output-format","stream-json","--json-schema","schema.json"]);
assert.equal(process.env.MM_FAKE_SECRET,undefined);
const spec=readFileSync(".agents/agents/"+agent+".md","utf8");
assert.match(spec,/excludeDefaultComponents: true/);
assert.match(spec,/tools: \\[\\]/);
assert.deepEqual(JSON.parse(readFileSync("schema.json","utf8")),${JSON.stringify(schema)});
emit(init);
const msg=await input();
assert.equal(msg.event,"user");
assert.deepEqual(JSON.parse(msg.message.content),${JSON.stringify({ instructions, payload })});
writeFileSync(marker,process.cwd());
emit({event:"step_update",step_update:{conversation_id:"a",step_type:"agent_response",text_delta:"private reasoning"}});
process.stderr.write("private context");
const buf=Buffer.from(JSON.stringify(result)+"\\n");
const split=buf.indexOf("有")+1;
process.stdout.write(buf.subarray(0,split));
process.stdout.write(buf.subarray(split));`,
  );
  process.env.MM_FAKE_SECRET = "secret";
  try {
    assert.deepEqual(await run(), { answer: "有効" });
    assert.equal(existsSync(readFileSync(marker, "utf8")), false);
  } finally {
    delete process.env.MM_FAKE_SECRET;
  }
});

test("agy refuses an unexpected agent, available tools, or permissive mode before sending context", async (t) => {
  for (const change of [
    "agent:'other'",
    "tools:['run_command']",
    "permission_mode:'always-proceed'",
  ]) {
    const { run, marker } = fake(
      t,
      `
Object.assign(init.init,{${change}});
emit(init);
process.stdin.on("data",()=>writeFileSync(marker,"received"));
`,
    );
    await assert.rejects(run(), /tool-free/);
    assert.equal(existsSync(marker), false);
  }
});

test("agy discards malformed, stale, failed, duplicate and oversized responses", async (t) => {
  for (const script of [
    "console.log('private context');",
    "result.result.conversation_id='other'; emit(result);",
    "result.result.status='ERROR'; emit(result);",
    "delete result.result.structured_output; emit(result);",
    "emit(result); emit(result);",
    "emit(result); process.exitCode=1;",
    'emit({event:"step_update",step_update:{step_type:"tool"}});emit(result);',
    'process.stdout.write("a".repeat(3*1024*1024));',
  ]) {
    const { run } = fake(
      t,
      `emit(init);await input();process.stderr.write("private context");${script}`,
    );
    await assert.rejects(
      run(),
      (e) =>
        e.message.includes("Antigravity") &&
        !e.message.includes("private context"),
    );
  }
});

test("agy aborts before or during a call and handles a missing binary", async (t) => {
  const { file, marker, run } = fake(
    t,
    `emit(init);await input();writeFileSync(marker,process.cwd());setInterval(()=>{},1000);`,
  );
  await assert.rejects(
    runAgy("agy", instructions, schema, payload),
    /absolute/,
  );
  await assert.rejects(
    runAgy(file + "-missing", instructions, schema, payload),
    /Antigravity/,
  );
  await assert.rejects(run(AbortSignal.abort()), { name: "AbortError" });
  const controller = new AbortController();
  const done = assert.rejects(run(controller.signal), { name: "AbortError" });
  for (let i = 0; i < 200 && !existsSync(marker); i++) await delay(10);
  controller.abort();
  await done;
  assert.equal(existsSync(readFileSync(marker, "utf8")), false);
});
