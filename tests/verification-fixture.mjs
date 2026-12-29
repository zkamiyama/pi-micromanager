// Synthetic owner adapter: no environment dependencies, hardware or project execution.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { digest, buildKey, requestWindowsBuild } from "../dist/security/windows-broker.js";
import { windowsProjects } from "../application/windows-auto.mjs";

export const fixtureDriver = [
  "import fs from 'node:fs'; import {createHash} from 'node:crypto';",
  "const sha=v=>createHash('sha256').update(v).digest('hex');",
  "const read=p=>JSON.parse(fs.readFileSync(p));",
  "const save=(path,obj)=>fs.writeFileSync(path,JSON.stringify(obj),{flag:'wx',mode:0o600});",
  "const [verb,file,job]=process.argv.slice(2);",
  "if(verb==='probe'){console.log('free');process.exit(0)}",
  "if(verb!=='run' || process.argv.length!==5)throw Error('protocol');",
  "const socket=new (await import('node:net')).Socket({fd:3,readable:true,writable:true});",
  "const nonce=(await import('node:crypto')).randomBytes(16);",
  "socket.write(nonce);let echo=Buffer.alloc(0);",
  "for await (const b of socket){echo=Buffer.concat([echo,b]);if(echo.length>=16)break}",
  "if(!nonce.equals(echo))throw Error('fence');",
  "const {ticket,trustDigest,profile,root,cwd}=read(job);",
  "if(process.env.HOME || process.env.NODE_OPTIONS || process.env.MODEL_SECRET)throw Error('environment');",
  "const p=root+'/'+ticket,{key}=read(p+'.request');",
  "if(key.profile!==profile+'-'+trustDigest || sha(fs.readFileSync(file))!==trustDigest)throw Error('pin');",
  "const sourceDigest=sha(key.sha);",
  "save(p+'.claimed',{ticket,sourceDigest,trustDigest,mode:'trust-local-windows-project-code'});",
  "fs.mkdirSync(p,{mode:0o700});",
  "const header={ticket,sha:key.sha,profile:key.profile,state:'measured'};",
  "const result={...header,targetMet:true,sourceDigest};",
  "save(p+'/0',result);",
  "const payload=fs.readFileSync(p+'/0');",
  "save(p+'/receipt',{...header,files:[{name:'outcome.json',bytes:payload.length,sha256:sha(payload)}]});",
].join("\n");

export function ownerPolicy(dir, project, repo, driver = fixtureDriver) {
  const store = join(dir, "private");
  mkdirSync(store, { mode: 0o700 });
  const script = join(store, "driver.mjs");
  const file = join(store, "policy.json");
  writeFileSync(script, driver, { mode: 0o600 });
  const policy = {
    project,
    repo,
    mode: "trust-local-windows-project-code",
    runner: { file: script, sha256: digest(driver) },
    dependencies: [],
    profiles: [
      {
        name: "check-totals",
        description: "Check the total amounts",
        terms: ["check-sums"],
        explicit: false,
        exclusions: [],
      },
      {
        name: "exclusive-press",
        description: "Exercise the reserved machine",
        terms: ["press-check"],
        explicit: true,
        exclusions: ["device"],
      },
    ],
    protectedInputs: ["tests/contract.txt"],
    unavailable: ["absent-check"],
  };
  const save = () => {
    const body = JSON.stringify(policy);
    writeFileSync(file, body, { mode: 0o600 });
    return { file, sha256: digest(body) };
  };
  return { script, file, policy, save, binding: save() };
}
export function adapterFixture(t, driver, project = "invoices") {
  const dir = mkdtempSync(join(tmpdir(), "external-verify-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const repo = join(dir, "repo"),
    root = join(dir, "inbox"),
    cwd = join(dir, "managed");
  for (const p of [repo, join(repo, ".git"), cwd, root]) {
    mkdirSync(p, { mode: 0o700 });
    chmodSync(p, 0o700);
  }
  const policy = ownerPolicy(dir, project, repo, driver);
  const open = (binding = policy.binding) =>
    windowsProjects({ [project]: binding }, new Map([[project, repo]]), [repo, root]).get(project);
  const adapter = open();
  const scope = {
    projectId: digest(repo).slice(0, 16),
    orchestraWorkspaceId: "main",
    workflowId: "flow",
    taskId: "item",
    generation: 1,
  };
  const make = (index = 0, extra = {}) =>
    buildKey({ ...scope, ...extra }, digest(join(repo, ".git")), "a".repeat(40), adapter.profiles[index]);
  const request = (key = make()) => {
    const { ticket } = requestWindowsBuild(root, key, "impl-item-1");
    return { root, cwd, ticket, assertCurrent() {}, deadline: Date.now() + 15000 };
  };
  return { dir, repo, root, cwd, open, adapter, make, request, ...policy };
}
