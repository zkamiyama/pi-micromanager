import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workspace } from "../studio/workspace.mjs";

test("Home delegates only preview to a tool-free agy process", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "agy test "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "mock agy");
  const cfg = {
    projects: {},
    newProjectRoot: join(root, "projects"),
    state: join(root, "state"),
    models: [{ provider: "faux", model: "faux-1" }],
    agyPlanner: file,
  };
  await assert.rejects(
    workspace({ ...cfg, agyPlanner: "agy" }, () => {}),
    /absolute/,
  );
  const w = await workspace(cfg, () => {});
  t.after(() => w.close());
  assert.equal(
    (await w.execute("overview", {})).homePlanner,
    "Antigravity (agy)",
  );
  const plan = () => w.execute("plan", { text: "check $(false); secret" });
  const fake = (tools, output, code = 0) =>
    writeFileSync(
      file,
      `#!/usr/bin/env node
const fs=require("node:fs");
const args=process.argv;
const agent=args[args.indexOf("--agent")+1];
if(args.join(" ").includes("secret") || !JSON.parse(args[args.indexOf("--json-schema")+1]).properties.tasks || !fs.readFileSync(".agents/agents/"+agent+".md","utf8").includes("excludeDefaultComponents: true"))process.exit(1);
console.log(JSON.stringify({event:"init",init:{agent,tools:${JSON.stringify(tools)},permission_mode:"request-review"}}));
let data="";
process.stdin.on("data",c=>{data+=c;fs.writeFileSync(${JSON.stringify(join(root, "sent"))},"yes")});
process.stdin.on("end",()=>{
const body=JSON.parse(JSON.parse(data).message.content);
if(body.request!=="check $(false); secret") process.exit(2);
const goal=body.intent==="new-goal";
const schema=JSON.parse(args[args.indexOf("--json-schema")+1]);
const prompt=fs.readFileSync(".agents/agents/"+agent+".md","utf8");
if(goal!==(schema.properties.tasks.minItems===1) || goal!==prompt.includes("New goal"))process.exit(3);
console.log(JSON.stringify({event:"result",result:{status:"SUCCESS",structured_output:${JSON.stringify(output)}}}));
process.exitCode=${code};
});
`,
      { mode: 0o700 },
    );
  const ok = { message: "ready", tasks: [] };
  fake(["run_command"], ok);
  await assert.rejects(plan(), /Antigravity/);
  assert.equal(existsSync(join(root, "sent")), false);
  fake([], ok);
  assert.deepEqual(await plan(), ok);
  assert.deepEqual(await w.execute("plan", { intent: "new-goal", text: "check $(false); secret" }), ok);
  fake([], { message: "bad", tasks: [{ project: "../outside" }] });
  await assert.rejects(plan(), /Unknown project/);
  fake([], ok, 1);
  await assert.rejects(plan(), /Antigravity/);
  fake([], null);
  await assert.rejects(plan(), /Antigravity/);
});

test("Tool-free agy routes each Home follow-up through its reviewed response schema", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "agy-home-"));
  const file = join(root, "test-agy");
  const cfg = {
    projects: {},
    newProjectRoot: join(root, "projects"),
    state: join(root, "state"),
    models: [{ provider: "faux", model: "faux-1" }],
    agyPlanner: file,
  };
  const task = {
    project: "alpha",
    goal: "Local report",
    steps: [
      {
        title: "Write report",
        requirements: "Read local data",
        constraints: "Offline",
        nonGoals: "No publishing",
        criteria: ["Preserve ordering", "Show errors"],
        after: [],
      },
    ],
  };
  writeFileSync(
    file,
    `#!/usr/bin/env node
const args=process.argv;
const fields=JSON.parse(args[args.indexOf("--json-schema")+1]).properties;
const init={agent:args[args.indexOf("--agent")+1],tools:[],permission_mode:"request-review"};
const prompt=require("node:fs").readFileSync(".agents/agents/"+init.agent+".md","utf8");
if(prompt.includes("mermaid") !== Boolean(fields.message))process.exit(3);
console.log(JSON.stringify({event:"init",init}));
let data="";
process.stdin.on("data",c=>data+=c);
process.stdin.on("end",()=>{
  const input=JSON.parse(JSON.parse(data).message.content);
  const plan={message:"Ready",tasks:[${JSON.stringify(task)}]};
  if(fields.recommend && input.originalRequest!=="Inspect locally")process.exit(2);
  const answer=fields.tasks || input.ownerReply==="wrong schema" ? plan :
    fields.change ? {change:{kind:"decline",reason:"No change needed"}} :
    {message:"Check the scope",recommend:"rejected"};
  console.log(JSON.stringify({event:"result",result:{status:"SUCCESS",structured_output:answer}}));
});
`,
    { mode: 0o700 },
  );
  const w = await workspace(cfg, () => {});
  t.after(async () => {
    await w.close();
    rmSync(root, { recursive: true, force: true });
  });
  const plan = await w.execute("plan", { text: "Inspect locally" });
  const {
    results: [result],
  } = await w.execute("launch", { ...plan, follow: true, batch: "follow" });
  assert.equal(result.started, true, result.error);
  let post;
  for (let i = 0; i < 100; i++) {
    [post] = (await w.execute("overview")).projects[0].tasks[0].home.posts;
    if (post?.approval) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal(post.planner, "Antigravity (agy)");
  const ref = { project: "alpha", workflowId: result.workflowId, id: post.id };
  assert.equal((await w.execute("home.brief", ref)).recommend, "rejected");
  await assert.rejects(
    w.execute("home.ask", { ...ref, text: "wrong schema" }),
    /Antigravity/,
  );
  await assert.rejects(
    w.execute("home.change", {
      ...ref,
      source: "home",
      text: "Split the task",
    }),
    /No change needed/,
  );
  assert.equal(
    (await w.execute("overview")).projects[0].tasks[0].home.posts[0].id,
    post.id,
  );
});
