import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Simulate only Git and sandbox I/O. Keep the real snapshot, transport, tools
// and read-credit checks. No interpreter, project code or Windows worker runs.
const transport = `
  import { existsSync, readFileSync } from "node:fs";
  export function assertBrokerCheckout() {}
  export async function localGit(cwd, args) {
    let stdout;
    if (args.includes("--git-common-dir")) stdout = cwd;
    else if (args.includes("HEAD^{commit}")) stdout = readFileSync(cwd + "/head", "utf8");
    else if (args.includes("symbolic-ref")) stdout = "mm/" + cwd.split("/").slice(-3).join("/");
    else if (args.includes("status")) stdout = existsSync(cwd + "/dirty") ? "M check" : "";
    else throw Error("Unexpected Git operation");
    return { exitCode: 0, stdout, stderr: "", truncated: false };
  }
  export const FILE_SERVICE = "fixture";
  export async function sandboxExec(_cwd, argv, readOnly, _limits, _signal, input) {
    const {op, offset = 1, limit = 200} = JSON.parse(input);
    if (!readOnly || argv[2] !== FILE_SERVICE || op !== "read") throw Error("Unexpected sandbox operation");
    const source = ["prepare", "check", "report"];
    const text = source.slice(offset - 1, offset - 1 + limit).join("\\n");
    const stdout = JSON.stringify({firstLine: offset, totalLines: source.length, text, truncated: offset - 1 + limit < source.length});
    return { exitCode: 0, stdout, stderr: "", truncated: false };
  }
`;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if ((context.parentURL?.endsWith("/security/windows-broker.js") && specifier === "./git-broker.js") ||
        (context.parentURL?.endsWith("/runtime/production-tools.js") && specifier === "../security/sandbox.js"))
      return { url: "data:text/javascript," + encodeURIComponent(transport), shortCircuit: true };
    return next(specifier, context);
  },
});
const { digest, putOnce, readRequest, verifyLocal, windowsEvidence } = await import("../dist/security/windows-broker.js");
const { windowsTools, projectPassBlocked } = await import("../dist/runtime/windows-tools.js");
const { productionTools } = await import("../dist/runtime/production-tools.js");
hooks.deregister();

const scope = { projectId: "fixture", orchestraWorkspaceId: "main", workflowId: "flow", taskId: "step", generation: 1 };
const sha = "a".repeat(40), trust = digest("owner"), script = "checks/target.mjs";
const profiles = ["project-v1", "project-exclusive-v1"];
const writer = { kind: "implementation", locked: () => false }, qc = { kind: "qc", headSha: sha };
const noop = () => {};
const ask = async (tool, args = {}, abortSignal) => {
  const result = await tool.execute(args, null, { abortSignal });
  const text = result.output[0].text;
  if (tool.outputLimits) assert.ok(Buffer.byteLength(text) <= tool.outputLimits.maxBytes);
  return JSON.parse(text);
};

function record({ root, ticket, entry }, { transcript = "observed", mode = "owner-project-check",
  state = "measured", outcome = {}, filename = "transcript.txt" } = {}) {
  const { key } = readRequest(root, ticket);
  const dir = join(root, ticket), sourceDigest = digest(JSON.stringify([ticket, entry]));
  putOnce(dir + ".claimed", JSON.stringify({ ticket, mode, trustDigest: trust, sourceDigest }));
  const header = { ticket, profile: key.profile, sha: key.sha, state };
  const result = { ...header, entry, sourceDigest, exitCode: state === "measured" ? 0 : 1, ...outcome };
  mkdirSync(dir, { mode: 0o700 });
  const files = [JSON.stringify(result), transcript].map((body, i) => {
    putOnce(join(dir, String(i)), body);
    return { name: i ? filename : "outcome.json", bytes: Buffer.byteLength(body), sha256: digest(body) };
  });
  putOnce(join(dir, "receipt"), JSON.stringify({ ...header, files }));
}

function fixture(t, options) {
  const state = mkdtempSync(join(tmpdir(), "mm-project-check-"));
  t.after(() => rmSync(state, { recursive: true, force: true }));
  const group = digest(JSON.stringify([scope.projectId, scope.orchestraWorkspaceId])).slice(0, 16);
  const cwd = join(state, "managed-worktrees", group, scope.workflowId, scope.taskId);
  mkdirSync(cwd, { recursive: true });
  writeFileSync(join(cwd, "head"), sha);
  const calls = [], seen = [], expires = Date.now() + 60000;
  const local = {
    kind: "project", profiles, verificationReady: () => true, verificationTrust: () => trust,
    async execute(input) {
      calls.push(input);
      input.assertCurrent();
      await input.assertSnapshot();
      record(input, options);
    },
    verify: () => true,
  };
  const tools = (access = writer, { lane = profiles[0], provider = local, binding = scope, fence = noop,
    deadline = () => expires, run = access.kind === "qc" ? "qc-step-1" : "impl-step-1" } = {}) =>
    windowsTools(state, cwd, binding, run, {}, access, fence, provider, lane,
      (stillSaved, manifest, entry) => seen.push({ stillSaved, manifest, entry }), deadline);
  return { state, cwd, store: join(state, "project-checks"), local, calls, seen, expires, tools };
}

test("project lanes require the matching host kind, frozen role and exact capability", t => {
  const { tools, local } = fixture(t);
  const old = "check-unit-" + trust;
  for (const lane of ["portable", "project", "project-v2", old])
    assert.deepEqual(tools(writer, { lane, provider: { ...local, profiles: [lane] } }), []);
  for (const provider of [null, { ...local, kind: undefined }, { ...local, kind: "windows" },
    { ...local, profiles: [profiles[1]] }, { ...local, verify: undefined }])
    assert.deepEqual(tools(writer, { provider }), []);
  for (const role of [{ kind: "qc" }, { kind: "planning" }, { kind: "implementation" }])
    assert.deepEqual(tools(role), []);
  assert.deepEqual(tools(writer, { binding: { ...scope, generation: 0 } }), []);
});

test("only a script path is accepted, before any reservation or execution", async t => {
  const x = fixture(t), [evidence, check] = x.tools();
  for (const args of [null, [], {}, { command: "run" }, { entry: script, args: [] }, { entry: script, command: "run" },
    ...[null, 1, [script], "", "../check.py", "./x.sh", "/x.mjs", "x.js", "run --test.sh", "cmd;run.sh", "a\\b.py"].map(entry => ({ entry }))])
    await assert.rejects(ask(check, args), /entry/);
  for (const args of [{ entry: script }, { path: "log" }, { offset: 1 }]) await assert.rejects(ask(evidence, args), /page/);
  await assert.rejects(ask(x.tools({ ...writer, locked: () => true })[1], { entry: script }), /unlocked/);
  await assert.rejects(ask(x.tools(writer, { deadline: () => 1 })[1], { entry: script }), /deadline/);
  await assert.rejects(ask(check, { entry: script }, AbortSignal.abort()));
  writeFileSync(join(x.cwd, "dirty"), "changed");
  await assert.rejects(ask(check, { entry: script }), /clean/);
  assert.equal(existsSync(x.store), false);
  assert.equal(x.calls.length, 0);
});

for (const [lane, entry] of [[profiles[0], script], [profiles[1], "test/verify.py"]]) {
  test(`${lane}: one writer reservation, separate inbox and independent evidence for the frozen commit`, async t => {
    const x = fixture(t), worker = x.tools(writer, { lane }), reviewer = x.tools(qc, { lane });
    assert.deepEqual(worker.map(t => [t.name, t.replay]), [["mm_project_evidence", "safe"], ["mm_project_check", "unsafe"]]);
    assert.deepEqual(reviewer.map(t => t.name), ["mm_project_evidence"]);
    assert.equal((await ask(reviewer[0])).state, "no request");
    const proof = await ask(worker[1], { entry });
    assert.equal(proof.state, "measured");
    assert.equal(proof.profile, lane);
    assert.equal(proof.entry, entry);
    assert.equal(existsSync(join(x.state, "windows-builds")), false);
    const [input] = x.calls;
    assert.equal(input.entry, entry);
    assert.equal(input.root, x.store);
    assert.equal(input.cwd, x.cwd);
    assert.equal(input.deadline, x.expires);
    assert.throws(input.assertCurrent, /Inactive/);
    await assert.rejects(input.assertSnapshot(), /Inactive/);
    const { key, run } = readRequest(input.root, input.ticket);
    assert.equal(run, "impl-step-1");
    assert.equal(key.sha, sha);
    assert.equal(verifyLocal(x.store, key, proof.manifest, trust), true);
    await assert.rejects(ask(worker[1], { entry: "different.sh" }), /do not replay/i);
    assert.equal(x.calls.length, 1);
    assert.deepEqual(await ask(worker[0]), proof);
    assert.equal((await ask(worker[0], { index: 1 })).text, "observed");
    await assert.rejects(ask(x.tools(qc, { lane, run })[0]), /producer/);
    await assert.rejects(ask(x.tools({ ...qc, headSha: "f".repeat(40) }, { lane })[0]), /snapshot changed/);
    assert.equal((await ask(reviewer[0], { index: 1 })).text, "observed");
    await ask(reviewer[0], { index: 0 });
    assert.equal(x.seen.length, 0, "neither writer reads nor individual QC pages constitute inventory inspection");
    assert.deepEqual(await ask(reviewer[0]), proof);
    assert.equal(x.seen[0].manifest, proof.manifest);
    assert.equal(x.seen[0].entry, entry);
    await ask(x.tools(qc, { lane, run: "replacement" })[0]);
    assert.equal(x.seen.length, 1, "a new QC cannot inherit transcript coverage");
  });
}

test("QC must inspect every UTF-8 byte, including gaps between out-of-order pages, and the actual script", async t => {
  const transcript = "a".repeat(23999) + "🔎" + " observed result";
  const x = fixture(t, { transcript }), [review] = x.tools(qc);
  await ask(x.tools()[1], { entry: script });
  await ask(review);
  const first = await ask(review, { index: 1 });
  assert.equal(first.truncated, true);
  assert.equal(first.next, 23999, "do not split a code point at the transport boundary");
  assert.equal(first.text, "a".repeat(first.next));
  const tail = await ask(review, { index: 1, offset: first.next + 4 });
  assert.equal(tail.next, null);
  await ask(review, { index: 1, offset: 0 });
  await assert.rejects(ask(review, { index: 1, offset: first.next + 1 }));
  assert.equal(x.seen.length, 0);
  const last = await ask(review, { index: 1, offset: first.next });
  assert.equal(last.truncated, false);
  assert.equal(first.text + last.text, transcript);
  assert.equal(x.seen.length, 1);

  const ranges = new Map(), lines = new Map();
  const read = productionTools(x.cwd, false, [], {}, noop, undefined,
    (path, start, end) => ranges.set(path, [...ranges.get(path) ?? [], [start, end]]),
    (path, count) => lines.set(path, count)).find(tool => tool.name === "read");
  const blocked = () => projectPassBlocked(x.seen[0].entry, ranges, lines);
  await ask(read, { path: "another.mjs" });
  assert.ok(blocked().includes(script));
  await ask(read, { path: script, offset: 3 });
  await ask(read, { path: script, limit: 1 });
  await assert.rejects(ask(read, { path: script, offset: 4 }));
  assert.match(blocked(), /line: 2/);
  await ask(read, { path: "./" + script, offset: 2, limit: 1 });
  assert.equal(blocked(), "");
  assert.match(projectPassBlocked(undefined, ranges, lines), /mm_project_evidence/);
});

test("even highly escaped text is paged losslessly within the model-visible byte limit", async t => {
  const transcript = "\x01".repeat(24000) + "x".repeat(128 * 1024 - 24000);
  const x = fixture(t, { transcript }), [review] = x.tools(qc);
  await ask(x.tools()[1], { entry: script });
  await ask(review);
  let output = "", offset = 0;
  do {
    assert.equal(x.seen.length, 0);
    const page = await ask(review, { index: 1, offset });
    assert.ok(page.text.length);
    output += page.text;
    offset = page.next;
  } while (offset !== null);
  assert.equal(output, transcript);
  assert.equal(x.seen.length, 1);
});

test("a completed tool's signal is not the Run's lifetime; live cancellation and revocation still block credit", async t => {
  const x = fixture(t);
  let active = true;
  const [review] = x.tools(qc, { fence() { if (!active) throw Error("revoked"); } });
  await ask(x.tools()[1], { entry: script });
  const inventory = new AbortController();
  await ask(review, {}, inventory.signal);
  inventory.abort();
  const cancelled = new AbortController();
  x.local.verify = () => { cancelled.abort(); return true; };
  await assert.rejects(ask(review, { index: 1 }, cancelled.signal));
  assert.equal(x.seen.length, 0);
  x.local.verify = () => true;
  const completed = new AbortController();
  const page = await ask(review, { index: 1 }, completed.signal);
  completed.abort(); // Durable closes the tool context before the next call (mm_qc_report).
  const [{ stillSaved }] = x.seen;
  assert.equal(stillSaved(), true);
  active = false;
  assert.equal(stillSaved(), false);
  active = true;
  x.local.verificationTrust = () => digest("changed");
  assert.equal(stillSaved(), false);
  x.local.verificationTrust = () => trust;
  putOnce(join(x.store, page.ticket + ".stop"), "revoked");
  assert.equal(stillSaved(), false);
});

test("a later deadline cannot extend the lifetime of the QC observation", async t => {
  const x = fixture(t), now = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now });
  const [review] = x.tools(qc, { deadline: () => Date.now() + 1000 });
  await ask(x.tools()[1], { entry: script });
  await ask(review);
  await ask(review, { index: 1 });
  assert.equal(x.seen[0].stillSaved(), true);
  t.mock.timers.setTime(now + 1000);
  assert.equal(x.seen[0].stillSaved(), false);
});

test("QC cannot combine reads across a new producer or even an equivalent reserialized manifest", async t => {
  const x = fixture(t), [review] = x.tools(qc);
  const proof = await ask(x.tools()[1], { entry: script });
  await ask(review);
  const dir = join(x.store, proof.ticket), request = dir + ".request";
  const original = readRequest(x.store, proof.ticket);
  writeFileSync(request, JSON.stringify({ ...original, run: "other" }));
  await assert.rejects(ask(review, { index: 1 }), /changed during review/);
  writeFileSync(request, JSON.stringify(original));
  const receipt = join(dir, "receipt");
  writeFileSync(receipt, readFileSync(receipt, "utf8") + "\n");
  assert.notEqual(windowsEvidence(x.store, original.key).manifest, proof.manifest);
  await assert.rejects(ask(review, { index: 1 }), /changed during review/);
  assert.equal(x.seen.length, 0);
});

test("the exclusive provider can recheck the exact clean snapshot after waiting, before invocation", async t => {
  const x = fixture(t);
  let invoked = false, ticket;
  x.local.execute = async input => {
    ticket = input.ticket;
    writeFileSync(join(x.cwd, "head"), "b".repeat(40));
    await input.assertSnapshot();
    invoked = true;
  };
  const [, check] = x.tools(writer, { lane: profiles[1] });
  await assert.rejects(ask(check, { entry: "check.sh" }), /checkout changed/);
  assert.equal(invoked, false);
  assert.ok(existsSync(join(x.store, ticket + ".stop")));
});

test("a failed observation, legacy claim, false success or wrong entry cannot satisfy a project check", async t => {
  const failed = fixture(t, { state: "failed" }), [review] = failed.tools(qc);
  assert.equal((await ask(failed.tools()[1], { entry: script })).state, "failed");
  await ask(review);
  await ask(review, { index: 1 });
  assert.equal(failed.seen.length, 0);
  for (const invalid of [{ mode: "trust-local-windows-project-code" }, { filename: "log.txt" },
    { outcome: { targetMet: true, exitCode: 1 } }, { outcome: { entry: "../other.py" } }, { outcome: { entry: "other.py" } }]) {
    const x = fixture(t, invalid);
    await assert.rejects(ask(x.tools()[1], { entry: script }));
    assert.ok(existsSync(join(x.store, x.calls[0].ticket + ".stop")));
  }
});
