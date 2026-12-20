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
  fake([], { message: "bad", tasks: [{ project: "../outside" }] });
  await assert.rejects(plan(), /Unknown project/);
  fake([], ok, 1);
  await assert.rejects(plan(), /Antigravity/);
  fake([], null);
  await assert.rejects(plan(), /Antigravity/);
});
