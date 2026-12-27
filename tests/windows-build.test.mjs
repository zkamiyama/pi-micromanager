import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import {
  buildKey,
  windowsSnapshot,
  requestWindowsBuild,
  windowsEvidence,
  readRequest,
  importEvidence,
  parseReceipt,
  ticketFor,
  digest,
} from "../dist/security/windows-broker.js";
import { windowsTools } from "../dist/runtime/windows-tools.js";
import { parseProductionPolicy } from "../dist/security/policy.js";
import { copyPacket, inventory, exportTree, validateName } from "../application/windows-source.mjs";
import { claim, permit } from "../application/windows-worker.mjs";
import {moduleBytes} from "../application/windows-inspect.mjs";
import { validateLive, validateMonitor, validateShadow } from "../application/windows-hyb.mjs";

const scope = {
  projectId: "p",
  orchestraWorkspaceId: "o",
  workflowId: "wf",
  taskId: "step-2",
  generation: 1,
};
const limits = { maxCommandMs: 5000, maxWorkspaceBytes: 1024 * 1024 };
const git = (cwd, ...args) =>
  execFileSync("/usr/bin/git", args, {
    cwd,
    encoding: "utf8",
    env: { PATH: "/usr/bin:/bin", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  }).trim();
function temp(t) {
  const path = mkdtempSync(join(tmpdir(), "mm-windows-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
function linked(t) {
  const root = temp(t),
    repo = join(root, "repo"),
    group = digest(JSON.stringify([scope.projectId, scope.orchestraWorkspaceId])).slice(0, 16),
    cwd = join(root, "managed-worktrees", group, "wf", "step-2");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "source"), "approved");
  git(repo, "add", ".");
  git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "source");
  git(repo, "worktree", "add", "-q", "-b", `mm/${group}/wf/step-2`, cwd);
  return { root, repo, cwd, head: git(cwd, "rev-parse", "HEAD") };
}
const key = buildKey(scope, "a".repeat(64), "b".repeat(40));
const ticket = ticketFor(key);
const context = { abortSignal: new AbortController().signal };

test("Windows profile requires explicit local-owner opt-in", (t) => {
  const policy = { mode: "local-owner", projectRoots: [temp(t)], models: [{ provider: "p", model: "m" }] };
  assert.equal(parseProductionPolicy(policy).windowsBuild, undefined);
  assert.equal(parseProductionPolicy({ ...policy, windowsBuild: true }).windowsBuild, true);
  for (const windowsBuild of ["true", false, {}, null])
    assert.throws(() => parseProductionPolicy({ ...policy, windowsBuild }));
  assert.throws(() => parseProductionPolicy({ ...policy, mode: "production", windowsBuild: true }));
});
test("only an active unlocked writer can enqueue its own clean snapshot; QC reads only", async (t) => {
  const { root, cwd, head } = linked(t);
  let locked = true,
    checks = 0;
  const tools = windowsTools(
    root,
    cwd,
    scope,
    "impl",
    limits,
    { kind: "implementation", locked: () => locked },
    () => {
      checks++;
    },
  );
  const build = tools.find((tool) => tool.name === "mm_windows_build");
  await assert.rejects(build.execute({}, null, context), /unlocked/);
  locked = false;
  await assert.rejects(build.execute({ command: "powershell" }, null, context), /argument-free/);
  assert.equal(build.replay, "unsafe");
  const result = JSON.parse((await build.execute({}, null, context)).output[0].text);
  assert.equal(result.sha, head);
  assert.equal(checks, 2);
  assert.equal(result.ticket, JSON.parse((await build.execute({}, null, context)).output[0].text).ticket);
  const qc = (sha) => windowsTools(root, cwd, scope, "qc", limits, { kind: "qc", headSha: sha }, () => {});
  assert.deepEqual(
    qc(head).map((t) => t.name),
    ["mm_windows_evidence"],
  );
  assert.match((await qc(head)[0].execute({}, null, context)).output[0].text, /awaiting operator/);
  await assert.rejects(qc("f".repeat(40))[0].execute({}, null, context), /snapshot changed/);
  writeFileSync(join(cwd, "source"), "dirty");
  await assert.rejects(build.execute({}, null, context), /clean/);
});
test("generation, cancellation and post-Git fences fail closed", async (t) => {
  const { root, cwd } = linked(t);
  let n = 0;
  const build = windowsTools(
    root,
    cwd,
    scope,
    "impl",
    limits,
    { kind: "implementation", locked: () => false },
    () => {
      if (++n === 2) throw Error("stale");
    },
  )[1];
  await assert.rejects(build.execute({}, null, context), /stale/);
  await assert.rejects(build.execute({}, null, { abortSignal: AbortSignal.abort() }));
  assert.equal(existsSync(join(root, "windows-builds")), false);
  await assert.rejects(windowsSnapshot(cwd, { ...scope, taskId: "step-1" }, limits), /exact/);
  for (const field of [
    "projectId",
    "taskId",
    "workflowId",
    "orchestraWorkspaceId",
    "generation",
    "repository",
    "sha",
  ]) {
    const changed = { ...key, [field]: field === "generation" ? 2 : "other" };
    assert.notEqual(ticketFor(changed), ticket);
  }
  assert.throws(() => buildKey(scope, key.repository, "abc"));
});
test("claims are create-once, including after interruption, and approvals are bounded", (t) => {
  const root = temp(t),
    approval = { ticket, reviewed: true, sha: key.sha, generation: 1, expiresAt: 500 };
  for (const delta of [
    { sha: "x" },
    { ticket: "x" },
    { generation: 2 },
    { expiresAt: 100 },
    { expiresAt: 9 * 3600_000 },
    { reviewed: 1 },
  ])
    assert.throws(() => claim(root, key, { ...approval, ...delta }, 100));
  assert.equal(permit(key, approval, true, 100), false);
  claim(root, key, approval, 100);
  assert.throws(() => claim(root, key, approval, 100));
});
test("export uses exact Git objects, rejects aliases, unpinned links and Windows devices", (t) => {
  const { repo, cwd, head, root } = linked(t);
  writeFileSync(join(cwd, "source"), "untrusted");
  const out = join(root, "export");
  exportTree(repo, head, out);
  assert.equal(readFileSync(join(out, "source"), "utf8"), "approved");
  assert.equal(existsSync(join(out, ".git")), false);
  assert.throws(() => exportTree(repo, head, join(root, "bad"), { missing: "deadbeef" }), /Incomplete/);
  symlinkSync("source", join(repo, "alias"));
  git(repo, "add", ".");
  git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "alias");
  assert.throws(() => exportTree(repo, git(repo, "rev-parse", "HEAD"), join(root, "symlink")), /symlink/);
  for (const name of [
    "../x",
    "a/.GIT/config",
    "a/b.",
    "bad:x",
    "NUL.txt",
    "COM1",
    "a\\.",
    "C:/x",
    "/absolute",
  ])
    assert.throws(() => validateName(name));
});
test("QC cannot read partial, symlinked, changed, wrong-ticket or incomplete evidence", (t) => {
  const root = temp(t),
    evidence = temp(t),
    body = "{}";
  requestWindowsBuild(root, key, "writer");
  assert.equal(readRequest(root, ticket).run, "writer");
  assert.throws(() => readRequest(root, "../bad"));
  const receipt = {
    ticket,
    sha: key.sha,
    profile: key.profile,
    state: "failed",
    files: [{ name: "outcome.json", bytes: body.length, sha256: digest(body) }],
  };
  const manifest = JSON.stringify(receipt);
  for (const change of [
    { state: "measured" },
    { sha: "x" },
    { ticket: "x" },
    { files: [{ ...receipt.files[0], name: "../x.json" }] },
  ])
    assert.throws(() => parseReceipt(Buffer.from(JSON.stringify({ ...receipt, ...change })), key));
  writeFileSync(join(evidence, "receipt.json"), manifest);
  writeFileSync(join(evidence, "outcome.json"), body);
  assert.throws(() => importEvidence(root, ticket, evidence, "x"), /digest/);
  importEvidence(root, ticket, evidence, digest(manifest));
  assert.equal(windowsEvidence(root, key).state, "failed");
  assert.equal(windowsEvidence(root,key).observations["outcome.json"],body);
  assert.equal(windowsEvidence(root, key, 0).base64, Buffer.from(body).toString("base64"));
  assert.throws(() => windowsEvidence(root, key, 0, -1));
  assert.throws(() => windowsEvidence(root, key, "../x"));
  assert.throws(() => windowsEvidence(root, { ...key, generation: 2 }));
  writeFileSync(join(root, ticket, "0"), "xx");
  assert.throws(() => windowsEvidence(root, key, 0), /changed/);
  assert.throws(() => windowsEvidence(root, key), /changed/);
  const other = temp(t);
  symlinkSync(join(root, ticket + ".request"), join(other, ticket + ".request"));
  assert.throws(() => readRequest(other, ticket));
});
test("HYB supervision is strict at all limits, wrong mode, gaps and missing process evidence", () => {
  const sample = { privateBytes: 10 * 2 ** 30, freeBytes: 20 * 2 ** 30, seconds: 0.1 };
  const row = { pid: 100, seconds: 0.2 };
  const m = {
    ...row,
    exitCode: 0,
    arguments: '--scene "s" --mode 2 --frames 1 --width 64 --height 64 --output "o"',
    samples: [sample],
  };
  validateMonitor(m, row);
  const trace={...row,samples:[sample],lastTicks:1000000};
  validateLive(trace,m,row);
  for(const diff of [{pid:11},{lastTicks:1},{samples:[{...sample,privateBytes:1}]}])
    assert.throws(()=>validateLive({...trace,...diff},m,row));
  assert.throws(()=>validateMonitor({...m,seconds:0.6},{...row,seconds:0.6}));
  for (const x of [
    { pid: 1 },
    { exitCode: 1 },
    { samples: [] },
    { arguments: m.arguments.replace("mode 2", "mode 1") },
    ...[{ freeBytes: 12 * 2 ** 30 }, { privateBytes: 14 * 2 ** 30 }, { seconds: 0.51 }, { seconds: NaN }].map(
      (d) => ({ samples: [{ ...sample, ...d }] }),
    ),
  ])
    assert.throws(() => validateMonitor({ ...m, ...x }, row));
  assert.throws(() => validateMonitor({ ...m, seconds: 600 }, { ...row, seconds: 600 }));
});
test("both shader shadow files must match", (t) => {
  const root = temp(t);
  for (const p of ["patches", "overlays"]) {
    const dir = join(root, p, "vk_gltf_renderer/src");
    mkdirSync(dir, { recursive: true });
    for (const name of ["renderer_rasterizer.cpp", "raster_shader_cache.hpp"])
      writeFileSync(join(dir, name), name);
  }
  assert.equal(Object.keys(validateShadow(root, root)).length, 2);
  writeFileSync(join(root, "overlays/vk_gltf_renderer/src/raster_shader_cache.hpp"), "stale");
  assert.throws(() => validateShadow(root, root), /mismatch/);
});

test("source transfer requires an independently pinned complete inventory before executing anything", (t) => {
  const packet = temp(t),
    src = join(packet, "s"),
    out = join(packet, "out");
  mkdirSync(src);
  writeFileSync(join(src, "source"), "one");
  const manifest = JSON.stringify({ files: inventory(src), key });
  writeFileSync(join(packet, "source.json"), manifest);
  assert.throws(() => copyPacket(packet, "bad", key, out), /digest/);
  assert.throws(() => copyPacket(packet, digest(manifest), { ...key, generation: 2 }, out), /ticket/);
  writeFileSync(join(src, "source"), "two");
  assert.throws(() => copyPacket(packet, digest(manifest), key, out), /inventory/);
  symlinkSync(join(src, "source"), join(src, "alias"));
  assert.throws(() => inventory(src));
  assert.equal(existsSync(out), false);
});

test("offline qualification cannot replace a live request, execute a shell or bypass owner review", async (t) => {
  const { root, cwd, head } = linked(t);
  const settings = join(root, "settings.json");
  writeFileSync(settings, JSON.stringify({ ...scope, workspace: cwd }), { mode: 0o600 });
  const cli = (...args) =>
    execFileSync(process.execPath, ["application/windows-worker.mjs", ...args], {
      encoding: "utf8",
      stdio: "pipe",
    });
  assert.match(cli("offline", root, head, settings), /requested/);
  const live = await windowsSnapshot(cwd, scope, limits);
  assert.throws(() => readRequest(root, ticketFor(live)));
  const offline = ticketFor({ ...live, orchestraWorkspaceId: "offline", generation: 0 });
  assert.equal(readRequest(root, offline).key.sha, head);
  assert.throws(() => cli("run", root, offline, settings, digest(readFileSync(settings))), /withdrawn/);
  assert.equal(existsSync(join(root, offline + ".claimed")), false);
  assert.throws(() => cli("powershell", root, offline, settings));
});

test("local trust is never inferred from YOLO, a workflow, a path or a different project", async (t) => {
  const { windowsProjects } = await import("../application/windows-auto.mjs");
  const { loadWindowsTrust } = await import("../application/windows-trust.mjs");
  const dir = temp(t),
    roots = new Map([["example", dir]]),
    path = join(dir, "local.json");
  assert.equal(windowsProjects(undefined, roots, []).size, 0);
  for (const value of [true, null, [], { other: path }, { example: true }])
    assert.throws(() => windowsProjects(value, roots, []));
  writeFileSync(path, JSON.stringify({ mode: "trust-local-windows-project-code", project: "example" }), {
    mode: 0o600,
  });
  assert.throws(() => windowsProjects({ example: path }, roots, [dir]), /outside/);
  assert.throws(() => loadWindowsTrust(path, "elsewhere"), /Explicit/);
  assert.throws(() => loadWindowsTrust(path, "example"), /input/);
  writeFileSync(path, JSON.stringify({ mode: "local-owner", project: "example", yolo: true }));
  assert.throws(() => loadWindowsTrust(path, "example"), /Explicit/);
  const alias = join(dir, "alias");
  symlinkSync(path, alias);
  assert.throws(() => loadWindowsTrust(alias, "example"), /Unsafe/);
});

test("only the host can bind automatic execution; identities are rechecked after the job", async (t) => {
  const { root, cwd, head } = linked(t);
  let calls = 0;
  const run = async ({ root: inbox, cwd: workspace, ticket, assertCurrent }) => {
    assertCurrent();
    calls++;
    assert.equal(cwd, workspace);
    const { key } = readRequest(inbox, ticket);
    assert.equal(key.sha, head);
    writeFileSync(join(cwd, "source"), "post-job mutation");
  };
  const writer = windowsTools(
    root,
    cwd,
    scope,
    "impl",
    limits,
    { kind: "implementation", locked: () => false },
    () => {},
    run,
  )[1];
  await assert.rejects(writer.execute({ powershell: "other project" }, null, context));
  assert.equal(calls, 0);
  await assert.rejects(writer.execute({}, null, context), /clean/);
  assert.equal(calls, 1);
  const qc = windowsTools(root, cwd, scope, "qc", limits, { kind: "qc", headSha: head }, () => {}, run);
  assert.deepEqual(
    qc.map((t) => t.name),
    ["mm_windows_evidence"],
  );
});

test("local cancellation does not deliver evidence or run another operation", async (t) => {
  const { root, cwd } = linked(t);
  const ac = new AbortController();
  let calls = 0;
  const tools = windowsTools(
    root,
    cwd,
    scope,
    "impl",
    limits,
    { kind: "implementation", locked: () => false },
    () => {},
    async (job) => {
      calls++;
      job.assertCurrent();
      ac.abort();
      assert.throws(job.assertCurrent);
    },
  );
  await assert.rejects(tools[1].execute({}, null, { abortSignal: ac.signal }), /abort/i);
  assert.equal(calls, 1);
});

test("Slang header extraction keeps exact little-endian word bytes",()=>{
 const header="const uint32_t a[] = { 0x07230203, 0x00000001, }; const size_t a_sizeInBytes = 8;";
 assert.equal(moduleBytes(Buffer.from(header),true).toString("hex"),"0302230701000000");
 for(const h of [header.replace("= 8","= 4"),header.replace("07230203","00000000"),header.replace("a_size","x_size")])
   assert.throws(()=>moduleBytes(Buffer.from(h),true));
});
