import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import {
  buildKey, digest, importEvidence, inbox, parseReceipt, putOnce, readRequest,
  requestWindowsBuild, ticketFor, verifyLocal, windowsEvidence, windowsSnapshot,
} from "../dist/security/windows-broker.js";
import { windowsTools } from "../dist/runtime/windows-tools.js";
import { capabilities } from "../dist/runtime/capabilities.js";
import { parseProductionPolicy } from "../dist/security/policy.js";
import { windowsQueue } from "../application/gpu-admission.mjs";

const scope = { projectId: "example", orchestraWorkspaceId: "main", workflowId: "flow", taskId: "step", generation: 1 };
const limits = { maxCommandMs: 5000, maxWorkspaceBytes: 1024 * 1024 };
const trust = digest("test policy");
const check = "check-report-" + trust;
const exclusive = "exclusive-device-" + trust;
const key = buildKey(scope, digest("repository"), "a".repeat(40), check);
const ticket = ticketFor(key);
const writer = { kind: "implementation", locked: () => false };
const qc = (headSha) => ({ kind: "qc", headSha });
const context = { abortSignal: new AbortController().signal };
const noop = () => {};
const ask = async (tool, args = {}, ctx = context) => JSON.parse((await tool.execute(args, null, ctx)).output[0].text);
const git = (cwd, ...args) => execFileSync("/usr/bin/git", args, {
  cwd, encoding: "utf8",
  env: { PATH: "/usr/bin:/bin", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
}).trim();
function temp(t) {
  const path = mkdtempSync(join(tmpdir(), "mm-verification-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
function linked(t) {
  const root = temp(t), repo = join(root, "repo");
  const group = digest(JSON.stringify([scope.projectId, scope.orchestraWorkspaceId])).slice(0, 16);
  const cwd = join(root, "managed-worktrees", group, scope.workflowId, scope.taskId);
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "source"), "committed");
  git(repo, "add", ".");
  git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "source");
  git(repo, "worktree", "add", "-q", "-b", `mm/${group}/${scope.workflowId}/${scope.taskId}`, cwd);
  return { root, repo, cwd, head: git(cwd, "rev-parse", "HEAD"), store: join(root, "windows-builds") };
}

// Portable fixture: the adapter writes synthetic data, never runs project code.
function claimFor(k) {
  return { mode: "trust-local-windows-project-code", ticket: ticketFor(k), sourceDigest: digest(k.sha), trustDigest: trust };
}
function packet(t, k, { state = "measured", outcome = {}, extra = {} } = {}) {
  const source = temp(t);
  const header = { ticket: ticketFor(k), sha: k.sha, profile: k.profile, state };
  const data = { ...header, sourceDigest: digest(k.sha), targetMet: state === "measured", ...outcome };
  const files = Object.entries({ "outcome.json": JSON.stringify(data), "logs/details.txt": "valid", ...extra })
    .map(([name, body]) => {
      mkdirSync(join(source, name, ".."), { recursive: true });
      writeFileSync(join(source, name), body);
      return { name, bytes: Buffer.byteLength(body), sha256: digest(body) };
    });
  const receipt = { ...header, files };
  const raw = JSON.stringify(receipt);
  writeFileSync(join(source, "receipt.json"), raw);
  return { source, receipt, pin: digest(raw) };
}
function publish(t, root, k, options = {}) {
  const id = ticketFor(k);
  const { source, pin } = packet(t, k, options);
  if (options.state !== "failed") putOnce(join(root, id + ".claimed"), JSON.stringify(claimFor(k)));
  importEvidence(root, id, source, pin);
  return pin;
}
function adapter(t, overrides = {}) {
  return {
    profiles: [check, exclusive], verificationReady: () => true, verificationTrust: () => trust,
    async execute({ root, ticket, assertCurrent }) {
      assertCurrent();
      putOnce(join(root, ticket + ".job"), "reserved");
      publish(t, root, readRequest(root, ticket).key);
      assertCurrent();
    },
    verify: () => true,
    ...overrides,
  };
}
function tools({ root, cwd }, local, access = writer,
  { lane = check, run = access.kind === "qc" ? "reviewer" : "producer", observed = noop,
    fence = noop, deadline = () => Date.now() + 30000, binding = scope } = {}) {
  return windowsTools(root, cwd, binding, run, limits, access, fence, local, lane, observed, deadline);
}

test("Windows verification requires explicit local-owner opt-in", (t) => {
  const policy = { mode: "local-owner", projectRoots: [temp(t)], models: [{ provider: "p", model: "m" }] };
  assert.equal(parseProductionPolicy(policy).windowsBuild, undefined);
  assert.equal(parseProductionPolicy({ ...policy, windowsBuild: true }).windowsBuild, true);
  for (const windowsBuild of ["true", false, {}, null])
    assert.throws(() => parseProductionPolicy({ ...policy, windowsBuild }));
  assert.throws(() => parseProductionPolicy({ ...policy, mode: "production", windowsBuild: true }));
});

test("tickets bind the whole live key; missing or malformed lanes never select a default", () => {
  assert.equal(ticket, digest(JSON.stringify(key)));
  assert.ok(Object.isFrozen(key));
  for (const delta of [
    { projectId: "other" }, { taskId: "other" }, { workflowId: "other" }, { generation: 2 },
    { repository: digest("elsewhere") }, { sha: "b".repeat(40) },
    { profile: exclusive }, { profile: "check-report-" + digest("replacement") },
  ]) assert.notEqual(ticketFor({ ...key, ...delta }), ticket);
  for (const delta of [
    { orchestraWorkspaceId: "other" }, { generation: 0 }, { generation: NaN }, { taskId: "../bad" },
    { projectId: "" }, { workflowId: "a/b" }, { repository: "bad" }, { sha: "bad" }, { sha: "0".repeat(40) },
    ...[undefined, "portable", "retired-v1", "check-short", exclusive.toUpperCase(), [check]].map(profile => ({ profile })),
  ]) assert.throws(() => ticketFor({ ...key, ...delta }));
  assert.throws(() => buildKey(scope, key.repository, key.sha));
});

test("retained envelopes are validated but never executed, re-keyed or accepted as evidence", t => {
  const root = temp(t);
  const legacy = { ...key, workflowId: "previous", profile: "retired-v1" };
  const id = digest(JSON.stringify(legacy));
  const bytes = JSON.stringify({ key: legacy, run: "original" });
  putOnce(join(root, id + ".request"), bytes);
  assert.throws(() => readRequest(root, id));
  assert.throws(() => requestWindowsBuild(root, legacy, "new"));
  assert.throws(() => windowsEvidence(root, legacy));
  assert.equal(verifyLocal(root, legacy, digest("receipt"), trust), false);
  assert.throws(() => requestWindowsBuild(root, { ...key, workflowId: "previous" }, "different"));
  requestWindowsBuild(root, key, "fresh");
  assert.equal(readFileSync(join(root, id + ".request"), "utf8"), bytes);
  assert.equal(readRequest(root, ticket).run, "fresh");
  writeFileSync(join(root, id + ".request"), JSON.stringify({ key: { ...legacy, generation: 3 }, run: "changed" }));
  assert.throws(() => requestWindowsBuild(root, { ...key, taskId: "different" }, "fresh"), /mismatch/);
});

test("no trust, incomplete adapter, mismatched profile, portable or unfrozen seat means no tools", t => {
  const paths = { root: temp(t), cwd: temp(t) };
  const local = adapter(t);
  for (const incomplete of [undefined, null, async () => {}, { ...local, profiles: [exclusive] },
    ...["verificationReady", "verificationTrust", "execute", "verify"].map(k => ({ ...local, [k]: undefined }))])
    assert.deepEqual(tools(paths, incomplete), []);
  for (const lane of ["portable", "retired-v1", "check-short", check + "0", null])
    assert.deepEqual(tools(paths, { ...local, profiles: [lane] }, writer, { lane }), []);
  for (const role of [qc(), qc("0".repeat(40)), { kind: "planning" }, { kind: "implementation" }])
    assert.deepEqual(tools(paths, local, role), []);
  assert.deepEqual(windowsTools(paths.root, paths.cwd, scope, "producer", limits, writer, noop, local), []);
  assert.deepEqual(tools(paths, local, writer, { binding: { ...scope, generation: 0 } }), []);
});

for (const lane of [check, exclusive]) {
  test(`${lane.split("-")[0]}: only the clean writer can request once, only frozen QC can witness an inventory`, async t => {
    const paths = linked(t);
    const expires = Date.now() + 60000;
    let calls = 0, checks = 0, domain = true, witness, retained, observedManifest;
    const base = adapter(t);
    const local = adapter(t, {
      async execute(input) {
        assert.deepEqual(Object.keys(input).sort(), ["assertCurrent", "cwd", "deadline", "root", "ticket"]);
        assert.equal(input.deadline, expires);
        assert.equal(input.root, paths.store);
        assert.equal(input.cwd, paths.cwd);
        const { key: current, run } = readRequest(input.root, input.ticket);
        assert.equal(run, "producer");
        assert.equal(current.profile, lane);
        assert.equal(current.sha, paths.head);
        assert.equal(current.repository, digest(join(paths.repo, ".git")));
        calls++;
        retained = input.assertCurrent;
        await base.execute(input);
      },
      verify(root, k, pin, actualTrust) {
        checks++;
        assert.equal(actualTrust, trust);
        assert.equal(k.profile, lane);
        assert.equal(windowsEvidence(root, k).manifest, pin);
        return domain;
      },
    });
    const options = { lane, deadline: () => expires, observed: (check, pin) => { witness = check; observedManifest = pin; } };
    const worker = tools(paths, local, writer, options);
    const reviewer = tools(paths, local, qc(paths.head), options);
    assert.deepEqual(worker.map(x => x.name), ["mm_windows_evidence", "mm_windows_build"]);
    assert.deepEqual(reviewer.map(x => x.name), ["mm_windows_evidence"]);
    assert.equal(worker[1].replay, "unsafe");
    assert.equal(reviewer[0].replay, "safe");
    assert.equal((await ask(reviewer[0])).state, "no request");
    assert.equal(existsSync(paths.store), false);
    await assert.rejects(ask(worker[1], { command: "other" }), /argument-free/);
    await assert.rejects(ask(worker[1], { profile: exclusive }), /argument-free/);
    await assert.rejects(ask(reviewer[0], { path: "internal" }), /page/);
    assert.equal(calls, 0);
    const result = await ask(worker[1]);
    assert.equal(result.state, "measured");
    assert.equal(result.profile, lane);
    assert.ok(checks > 0);
    assert.throws(retained, /Inactive/);
    await assert.rejects(ask(worker[1]), /do not replay/i);
    await assert.rejects(ask(tools(paths, local, writer, { ...options, run: "replacement" })[1]), /do not replay/i);
    assert.equal((await ask(worker[0])).manifest, result.manifest);
    assert.equal((await ask(reviewer[0], { index: 1 })).base64, Buffer.from("valid").toString("base64"));
    assert.equal(witness, undefined);
    await assert.rejects(ask(tools(paths, local, qc(paths.head), { ...options, run: "producer" })[0]), /producer/);
    await assert.rejects(ask(tools(paths, local, qc("f".repeat(40)), options)[0]), /snapshot changed/);
    domain = false;
    await assert.rejects(ask(reviewer[0]), /verified/);
    assert.equal(witness, undefined);
    domain = true;
    assert.deepEqual(await ask(reviewer[0]), result);
    assert.equal(observedManifest, result.manifest);
    assert.equal(witness(), true);
    domain = false;
    assert.equal(witness(), false);
    domain = true;
    local.verificationTrust = () => digest("withdrawn");
    assert.equal(witness(), false);
    local.verificationTrust = () => trust;
    const dir = join(paths.store, result.ticket);
    const receipt = readFileSync(join(dir, "receipt"));
    writeFileSync(join(dir, "receipt"), receipt + "\n");
    assert.equal(witness(), false, "the original manifest, not just equivalent parsed data, was observed");
    writeFileSync(join(dir, "receipt"), receipt);
    assert.equal(witness(), true);
    writeFileSync(join(dir, "1"), "stale");
    assert.equal(witness(), false);
    await assert.rejects(ask(reviewer[0]));
    await assert.rejects(ask(reviewer[0], { index: 0 }));
    assert.equal(calls, 1);
  });
}

test("generation, authority, checkout, cancellation, lock and deadline are fenced before reservation", async t => {
  const paths = linked(t), { cwd, root } = paths;
  let calls = 0, checks = 0;
  const local = adapter(t, { execute: async () => { calls++; } });
  const make = (options, role = writer) => tools(paths, local, role, options)[1];
  await assert.rejects(ask(make({}, { ...writer, locked: () => true })), /unlocked/);
  await assert.rejects(ask(make({ deadline: () => 1 })), /deadline/);
  await assert.rejects(ask(make({ deadline: () => Infinity })), /deadline/);
  await assert.rejects(ask(make({}), {}, { abortSignal: AbortSignal.abort() }));
  await assert.rejects(ask(make({ fence() { if (++checks === 2) throw Error("stale"); } })), /stale/);
  await assert.rejects(ask(tools({ root: temp(t), cwd }, local)[1]), /managed/);
  await assert.rejects(windowsSnapshot(cwd, { ...scope, taskId: "other" }, limits, undefined, check), /exact/);
  await assert.rejects(windowsSnapshot(cwd, { ...scope, projectId: "other" }, limits, undefined, check), /exact/);
  await assert.rejects(windowsSnapshot(cwd, scope, limits, undefined), /exact/);
  await assert.rejects(windowsSnapshot(cwd, scope, limits, undefined, "portable"), /exact/);
  local.verificationTrust = () => "invalid";
  await assert.rejects(ask(make({})), /trust/);
  writeFileSync(join(cwd, "source"), "dirty");
  await assert.rejects(ask(make({})), /clean/);
  assert.equal(calls, 0);
  assert.equal(existsSync(join(root, "windows-builds")), false);
});

test("a changed producer before handoff cannot spend the reservation", async t => {
  const paths = linked(t);
  let calls = 0;
  const local = adapter(t, {
    verificationTrust(k) {
      const path = join(paths.store, ticketFor(k) + ".request");
      if (existsSync(path)) writeFileSync(path, JSON.stringify({ key: k, run: "other" }));
      return trust;
    },
    execute: async () => { calls++; },
  });
  await assert.rejects(ask(tools(paths, local)[1]), /producer/);
  assert.equal(calls, 0);
});

for (const change of ["trust", "cancel", "lock", "producer", "domain", "dirty", "new commit", "no receipt"]) {
  test(`no late success or replay when the writer loses the original binding: ${change}`, async t => {
    const paths = linked(t), controller = new AbortController();
    let calls = 0, locked = false, id, currentKey, pin;
    const local = adapter(t, {
      async execute({ root, cwd, ticket, assertCurrent }) {
        calls++;
        assertCurrent();
        id = ticket;
        currentKey = readRequest(root, ticket).key;
        if (change === "no receipt") return;
        pin = publish(t, root, currentKey);
        if (change === "trust") local.verificationTrust = () => digest("new policy");
        if (change === "cancel") controller.abort();
        if (change === "lock") locked = true;
        if (change === "producer") writeFileSync(join(root, id + ".request"), JSON.stringify({ key: currentKey, run: "other" }));
        if (change === "domain") local.verify = () => false;
        if (change === "dirty") writeFileSync(join(cwd, "source"), "mutated");
        if (change === "new commit")
          git(cwd, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "later");
        if (["trust", "cancel", "lock", "producer"].includes(change)) assert.throws(assertCurrent);
      },
    });
    const worker = tools(paths, local, { ...writer, locked: () => locked });
    await assert.rejects(ask(worker[1], {}, { abortSignal: controller.signal }));
    assert.equal(calls, 1);
    assert.ok(existsSync(join(paths.store, id + ".stop")));
    assert.equal(verifyLocal(paths.store, currentKey, pin, trust), false);
    assert.throws(() => requestWindowsBuild(paths.store, currentKey, "replacement"), /do not replay/i);
  });
}

test("missing results are status only; same-source requests never cross a generation", t => {
  const root = temp(t);
  assert.equal(windowsEvidence(root, key).state, "no request");
  requestWindowsBuild(root, key, "writer");
  assert.equal(readRequest(root, ticket).run, "writer");
  for (const [suffix, phase] of [["", "requested"], [".job", "reserved"], [".job.local", "staged"],
    [".claimed", "claimed"], [".busy", "busy"], [".refused", "refused"], [".stop", "revoked"]]) {
    if (suffix) putOnce(join(root, ticket + suffix), "marker");
    const status = windowsEvidence(root, key);
    assert.equal(status.state, "no receipt");
    assert.equal(status.phase, phase);
    assert.equal(status.manifest, undefined);
    assert.throws(() => windowsEvidence(root, key, 0));
    for (const generation of [1, 2])
      assert.throws(() => requestWindowsBuild(root, { ...key, generation }, "replacement"), /do not replay/i);
  }
  assert.notEqual(requestWindowsBuild(root, { ...key, sha: "e".repeat(40) }, "new").ticket, ticket);
  assert.equal(windowsEvidence(root, { ...key, generation: 2 }).state, "no request");
});

test("an exclusive request needs a resolved predecessor even after a commit or generation change", t => {
  const root = temp(t), first = { ...key, profile: exclusive };
  const next = { ...first, generation: 3, sha: "b".repeat(40) };
  requestWindowsBuild(root, first, "first");
  const approve = (previous, manifest, pin) => pin === trust && verifyLocal(root, previous, manifest, trust);
  const request = (k, verify = approve) => requestWindowsBuild(root, k, "next", verify);
  for (const k of [first, { ...first, generation: 2 }, next, { ...next, profile: check }])
    assert.throws(() => request(k), /do not replay/i);
  request({ ...first, taskId: "sibling" });
  publish(t, root, first);
  assert.throws(() => request(next, () => false), /do not replay/i);
  assert.throws(() => requestWindowsBuild(root, next, "next"), /do not replay/i);
  assert.throws(() => request({ ...first, generation: 3 }), /do not replay/i);
  const marker = join(root, ticketFor(first) + ".stop");
  putOnce(marker, "revoked");
  assert.throws(() => request(next));
  rmSync(marker);
  assert.equal(request(next).ticket, ticketFor(next));
  assert.equal(readRequest(root, ticketFor(first)).run, "first");
});

test("a failed observation is never a measurement, a fresh exclusive authorization or QC credit", async t => {
  const paths = linked(t);
  let seen = false;
  const local = adapter(t, { async execute({ root, ticket }) {
    publish(t, root, readRequest(root, ticket).key, { state: "failed" });
  } });
  const options = { lane: exclusive, observed: () => { seen = true; } };
  const proof = await ask(tools(paths, local, writer, options)[1]);
  assert.equal(proof.state, "failed");
  assert.equal((await ask(tools(paths, local, qc(paths.head), options)[0])).state, "failed");
  assert.equal(seen, false);
  const { key: current } = readRequest(paths.store, proof.ticket);
  assert.equal(verifyLocal(paths.store, current, proof.manifest, trust), false);
  assert.throws(() => requestWindowsBuild(paths.store, { ...current, sha: "d".repeat(40) }, "new", () => true));
});

test("private storage rejects aliases, broad permissions, orphan reservations and duplicate claims", t => {
  const root = temp(t), file = join(root, ticket + ".request");
  assert.throws(() => readRequest(root, "../bad"));
  assert.throws(() => requestWindowsBuild(root, key, ""));
  assert.throws(() => requestWindowsBuild(root, key, "x".repeat(129)));
  assert.equal(existsSync(file), false);
  for (const suffix of [".claimed", ".job", ".job.local", ".refused", ".busy", ".stop"]) {
    const previous = temp(t), marker = join(previous, ticket + suffix);
    putOnce(marker, "previous");
    assert.throws(() => putOnce(marker, "overwrite"));
    assert.throws(() => requestWindowsBuild(previous, key, "new"));
    assert.equal(readFileSync(marker, "utf8"), "previous");
  }
  const alias = join(temp(t), "inbox");
  symlinkSync(root, alias);
  assert.throws(() => inbox(alias));
  chmodSync(root, 0o755);
  assert.throws(() => requestWindowsBuild(root, key, "writer"));
  chmodSync(root, 0o700);
  requestWindowsBuild(root, key, "writer");
  const target = join(temp(t), ticket + ".request");
  symlinkSync(file, target);
  assert.throws(() => readRequest(join(target, ".."), ticket));
  linkSync(file, join(root, "alias"));
  assert.throws(() => readRequest(root, ticket));
  rmSync(join(root, "alias"));
  chmodSync(file, 0o644);
  assert.throws(() => readRequest(root, ticket));
});

test("receipt schema rejects unsafe names, aliases, unbounded inventories and mismatched identities", t => {
  const { receipt } = packet(t, key);
  const [outcome, details] = receipt.files;
  const parse = (delta) => parseReceipt(Buffer.from(JSON.stringify({ ...receipt, ...delta })), key);
  assert.deepEqual(parse({}), receipt);
  for (const delta of [
    { state: "success" }, { profile: exclusive }, { ticket: digest("other") }, { sha: "b".repeat(40) },
    { files: [] }, { files: [details] }, { files: [{ ...outcome, bytes: 0 }] }, { files: [outcome, outcome] },
    { files: [outcome, { ...outcome, name: "OUTCOME.json" }] },
    { files: Array.from({ length: 257 }, (_, i) => ({ ...details, name: i + ".txt" })) },
    { files: [outcome, ...Array.from({ length: 8 }, (_, i) => ({ ...details, name: i + ".txt", bytes: 16 * 1024 * 1024 }))] },
  ]) assert.throws(() => parse(delta));
  for (const change of [
    { sha256: [details.sha256] }, { sha256: "bad" }, { bytes: -1 }, { bytes: 1.5 }, { bytes: 16 * 1024 * 1024 + 1 },
    ...["../x.txt", "/root.json", "a\\b.txt", "C:/x.txt", "a/.git/x.txt", "a/b/c/d/e.json",
      "nul.txt", "com1/a.txt", "x".repeat(100) + ".txt", "program.exe"].map(name => ({ name })),
  ]) assert.throws(() => parse({ files: [outcome, { ...details, ...change }] }));
  assert.throws(() => parseReceipt(Buffer.alloc(65537), key), /Oversize/);
});

test("import verifies pins, data and ownership before writing a final receipt", t => {
  for (const change of ["pin", "source", "symlink", "hardlink", "folder", "unclaimed", "wrong claim"]) {
    const root = temp(t), { source, pin } = packet(t, key);
    requestWindowsBuild(root, key, "writer");
    const claimed = claimFor(key);
    if (change === "wrong claim") claimed.sourceDigest = digest("other");
    if (change !== "unclaimed") putOnce(join(root, ticket + ".claimed"), JSON.stringify(claimed));
    const logs = join(source, "logs"), detail = join(logs, "details.txt");
    if (change === "source") writeFileSync(detail, "stale");
    if (change === "symlink") { rmSync(detail); symlinkSync(join(source, "outcome.json"), detail); }
    if (change === "hardlink") linkSync(detail, join(source, "copy"));
    if (change === "folder") {
      rmSync(logs, { recursive: true });
      const other = temp(t);
      writeFileSync(join(other, "details.txt"), "valid");
      symlinkSync(other, logs);
    }
    assert.throws(() => importEvidence(root, ticket, source, change === "pin" ? digest("bad pin") : pin));
    assert.equal(existsSync(join(root, ticket, "receipt")), false);
    assert.equal(verifyLocal(root, key, pin, trust), false);
  }
});

test("matching file hashes cannot repair a contradictory or unbound outcome", t => {
  for (const outcome of [
    { ticket: digest("other") }, { profile: exclusive }, { sha: "b".repeat(40) }, { state: "failed" },
    { targetMet: false }, { targetMet: 1 }, { targetMet: undefined },
    { sourceDigest: undefined }, { sourceDigest: digest("other") },
  ]) {
    const root = temp(t);
    requestWindowsBuild(root, key, "writer");
    assert.throws(() => publish(t, root, key, { outcome }));
    assert.equal(existsSync(join(root, ticket, "receipt")), false);
  }
});

test("manifest, revocation, claimed source and current trust are revalidated on every gate", t => {
  const root = temp(t), prefix = join(root, ticket);
  requestWindowsBuild(root, key, "producer");
  const pin = publish(t, root, key);
  const valid = () => verifyLocal(root, key, pin, trust);
  assert.ok(valid());
  assert.equal(verifyLocal(root, key, pin, digest("withdrawn")), false);
  assert.equal(verifyLocal(root, key, digest("other"), trust), false);
  assert.equal(verifyLocal(root, { ...key, generation: 2 }, pin, trust), false);
  assert.equal(verifyLocal(root, { ...key, profile: exclusive }, pin, trust), false);
  const claim = claimFor(key);
  for (const delta of [
    { mode: "other" }, { ticket: digest("other") }, { sourceDigest: digest("new") },
    { sourceDigest: [claim.sourceDigest] }, { trustDigest: digest("other") }, { trustDigest: "bad" },
  ]) {
    writeFileSync(prefix + ".claimed", JSON.stringify({ ...claim, ...delta }));
    assert.equal(valid(), false);
  }
  writeFileSync(prefix + ".claimed", JSON.stringify(claim));
  assert.ok(valid());
  for (const ext of [".stop", ".busy", ".refused"]) {
    symlinkSync(join(root, "absent"), prefix + ext);
    assert.equal(valid(), false);
    rmSync(prefix + ext);
  }
  const extra = join(prefix, "unlisted");
  putOnce(extra, "extra");
  assert.equal(valid(), false);
  rmSync(extra);
  rmSync(prefix + ".claimed");
  assert.equal(valid(), false);
});

test("every page verifies all stored bytes, not just the requested file or summary", t => {
  const root = temp(t), dir = join(root, ticket), data = Buffer.alloc(24005, 42);
  requestWindowsBuild(root, key, "producer");
  const pin = publish(t, root, key, { extra: { "logs/large.txt": data } });
  const proof = windowsEvidence(root, key);
  assert.equal(proof.manifest, pin);
  assert.deepEqual(Object.keys(proof.observations), ["outcome.json"]);
  assert.equal(JSON.parse(proof.observations["outcome.json"]).ticket, ticket);
  const page = windowsEvidence(root, key, 2);
  assert.equal(page.next, 24000);
  assert.deepEqual(Buffer.from(page.base64, "base64"), data.subarray(0, 24000));
  const tail = windowsEvidence(root, key, 2, page.next);
  assert.equal(tail.next, null);
  assert.deepEqual(Buffer.from(tail.base64, "base64"), data.subarray(24000));
  for (const [index, offset] of [[-1], ["../bad"], [3], [256], [0, -1], [2, 24006], [0, NaN], [undefined, 1]])
    assert.throws(() => windowsEvidence(root, key, index, offset));
  const file = join(dir, "2");
  writeFileSync(file, Buffer.alloc(data.length));
  assert.throws(() => windowsEvidence(root, key), /changed/);
  assert.throws(() => windowsEvidence(root, key, 0), /changed/);
  assert.equal(verifyLocal(root, key, pin, trust), false);
  rmSync(file);
  assert.throws(() => windowsEvidence(root, key, 0));
  const other = join(root, "copy");
  putOnce(other, data);
  symlinkSync(other, file);
  assert.throws(() => windowsEvidence(root, key, 0));
});

test("a restricted writer sees the protected-input boundary before its reproduction freezes", () => {
  const view = (enabled, locked) => capabilities({ messages: [], tools:
    ["mm_red", ...(enabled ? ["mm_windows_build"] : [])].map(name => ({ name })) },
    { kind: "implementation", isolated: true, submitted: false, ...(locked ? { writeTestOnly: "test/mm-example.test.mjs" } : {}) });
  const before = view(true, true);
  assert.match(before.limited.mm_red, /protected/i);
  assert.ok(before.unavailable.mm_windows_build);
  assert.ok(view(true, false).available.includes("mm_windows_build"));
  assert.equal(view(true, false).limited.mm_red, undefined);
  assert.equal(view(false, true).limited.mm_red, undefined);
});

test("the shared FIFO removes revoked waiters and releases after failure without replay", async () => {
  const enqueue = windowsQueue(), seen = [], first = Promise.withResolvers();
  let live = true;
  const start = enqueue(noop, async () => { seen.push(1); await first.promise; throw Error("first failed"); });
  const cancel = enqueue(() => { if (!live) throw Error("stale"); }, () => seen.push(2));
  const third = enqueue(noop, async () => { seen.push(3); return 3; });
  const fourth = enqueue(noop, async () => seen.push(4));
  live = false;
  await assert.rejects(cancel, /stale/);
  assert.deepEqual(seen, [1]);
  first.resolve();
  await assert.rejects(start, /first failed/);
  assert.equal(await third, 3);
  await fourth;
  assert.deepEqual(seen, [1, 3, 4]);
});
