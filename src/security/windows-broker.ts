/** Shared evidence transport. A local project check and an installed worker have disjoint claims. */
import { createHash } from "node:crypto";
import { isUtf8 } from "node:buffer";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { managedBranch } from "../core/identifiers.js";
import { isExclusiveLane, isExternalLane, isProjectLane, type ExternalLane } from "../core/verification-lane.js";
import { assertBrokerCheckout, localGit } from "./git-broker.js";
import type { SandboxLimits } from "./sandbox.js";

export const digest = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");
const isDigest = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
const leaf = /^[a-z][a-z0-9-]{0,63}$/;
const present = (path: string) => !!lstatSync(path, { throwIfNoEntry: false });

export interface WindowsScope {
  projectId: string;
  orchestraWorkspaceId: string;
  workflowId: string;
  taskId: string;
  generation: number;
}

// Preserve the wire order for the ticket digest. A retained envelope may have
// an obsolete profile; only buildKey can turn an identity into a live key.
function identity<P extends string>(scope: WindowsScope, repository: string, sha: string, profile: P) {
  const { projectId, orchestraWorkspaceId, workflowId, taskId, generation } = scope;
  if (
    ![projectId, orchestraWorkspaceId].every((v) => typeof v === "string" && v.length > 0 && v.length <= 512) ||
    typeof workflowId !== "string" || !leaf.test(workflowId) ||
    typeof taskId !== "string" || !leaf.test(taskId) ||
    !Number.isSafeInteger(generation) || generation < 0 ||
    !isDigest(repository) || typeof sha !== "string" || !/^(?!0{40})[0-9a-f]{40}$/.test(sha) ||
    typeof profile !== "string" || !/^[a-z][a-z0-9-]{0,127}$/.test(profile)
  ) throw Error("Invalid Windows build identity");
  return { profile, projectId, orchestraWorkspaceId, workflowId, taskId, generation, repository, sha };
}

export function buildKey(scope: WindowsScope, repository: string, sha: string, profile: ExternalLane) {
  if (!isExternalLane(profile) || scope.orchestraWorkspaceId !== "main" || scope.generation < 1)
    throw Error("Expected a live Windows verification lane and generation");
  return Object.freeze(identity(scope, repository, sha, profile));
}
export type BuildKey = ReturnType<typeof buildKey>;
export function ticketFor(key: BuildKey) {
  return digest(JSON.stringify(buildKey(key, key.repository, key.sha, key.profile)));
}

/** A dedicated, operator-owned inbox, never a directory under the worker mount. */
export function inbox(root: string) {
  const st = lstatSync(root);
  if (!st.isDirectory() || st.uid !== process.getuid?.() || st.mode & 0o077 || realpathSync(root) !== root)
    throw Error("Private Windows broker directory required");
  return root;
}
export function putOnce(path: string, bytes: string | Buffer) {
  const fd = openSync(path, "wx", 0o600);
  try {
    writeFileSync(fd, bytes);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  const parent = openSync(dirname(path), "r");
  try {
    fsyncSync(parent);
  } finally {
    closeSync(parent);
  }
}

function readBounded(path: string, max: number, privateFile = true) {
  if (!privateFile && (realpathSync(path) !== path || !lstatSync(path).isFile()))
    throw Error("Unsafe Windows evidence input");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size > max ||
        (privateFile && (st.uid !== process.getuid?.() || st.mode & 0o077)))
      throw Error("Unsafe Windows broker file");
    const bytes = Buffer.alloc(st.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!count) throw Error("Windows broker file changed");
      offset += count;
    }
    if (fstatSync(fd).size !== st.size) throw Error("Windows broker file changed");
    return bytes;
  } finally {
    closeSync(fd);
  }
}

const validRun = (run: unknown): run is string => typeof run === "string" && !!run.trim() && run.length <= 128;
function readEnvelope(root: string, ticket: string) {
  if (!isDigest(ticket)) throw Error("Invalid Windows ticket");
  const request = JSON.parse(readBounded(join(inbox(root), ticket + ".request"), 8192).toString());
  const key = identity<string>(request.key, request.key.repository, request.key.sha, request.key.profile);
  if (Object.keys(request).length !== 2 || !validRun(request.run) || digest(JSON.stringify(key)) !== ticket ||
      JSON.stringify(key) !== JSON.stringify(request.key))
    throw Error("Windows request mismatch");
  return { key, run: request.run as string };
}
export function readRequest(root: string, ticket: string): { key: BuildKey; run: string } {
  const { key, run } = readEnvelope(root, ticket);
  if (!isExternalLane(key.profile)) throw Error("Retained Windows request is not executable");
  return { key: buildKey(key, key.repository, key.sha, key.profile), run };
}

const revoked = (prefix: string) => [".stop", ".busy", ".refused"].some((suffix) => present(prefix + suffix));
export function assertCurrentRequest(root: string, key: BuildKey, run: string) {
  const ticket = ticketFor(key);
  if (readRequest(root, ticket).run !== run || revoked(join(root, ticket)))
    throw Error("Windows request revoked or producer changed");
}

/** A parked owner writer may cross a scheduling pause before its first
 * reservation. Never move a ticket (even a partial one) to another epoch. */
export function assertUnissuedProjectWriter(root: string, scope: Omit<WindowsScope, "generation">, run: string) {
  if (!present(root)) return;
  for (const name of readdirSync(inbox(root))) {
    if (!/^[0-9a-f]{64}\.request$/.test(name)) continue;
    const prior = readEnvelope(root, name.slice(0, 64));
    if (prior.key.projectId === scope.projectId && prior.key.orchestraWorkspaceId === scope.orchestraWorkspaceId &&
        prior.key.workflowId === scope.workflowId && prior.run === run)
      throw Error("A reserved project check cannot cross a pause. Inspect the original job; do not replay.");
  }
}

/** Negative settlement needs both the complete tool inventory and an
 * intact inbox. Even an orphan for an unknown key can hide this writer. */
export function assertNoProjectAdmission(root: string, key: BuildKey, run: string) {
  if (!isProjectLane(key.profile)) throw Error("Project admission required");
  assertUnissuedProjectWriter(root, key, run);
  if (!present(root)) return;
  const ticket = ticketFor(key);
  for (const name of readdirSync(inbox(root))) {
    const id = name.slice(0, 64);
    if (!isDigest(id) || id === ticket || !present(join(root, id + ".request")))
      throw Error("Incomplete project reservation. Inspect the original job; do not replay.");
  }
}

/** Consume a request once, even across generation changes. A new version of
 * the same task is not reconciliation of a lost exclusive operation. */
export function requestWindowsBuild(
  root: string,
  key: BuildKey,
  run: string,
  resolved?: (prior: BuildKey, manifest: string, trust: string) => boolean,
  rejected?: (prior: BuildKey, producer: string, manifest: string, trust: string) => boolean,
  retired?: (prior: BuildKey, producer: string) => boolean,
) {
  const ticket = ticketFor(key);
  const prefix = join(inbox(root), ticket);
  if (!validRun(run)) throw Error("Invalid Windows producer");
  if (revoked(prefix) || ["", ".request", ".claimed", ".job", ".job.local"].some((suffix) => present(prefix + suffix)))
    throw Error("Windows reservation already exists. Do not replay.");

  const checked = new Set<string>();
  const checkPrior = () => {
    for (const name of readdirSync(root)) {
      if (!/^[0-9a-f]{64}\.request$/.test(name) || checked.has(name)) continue;
      checked.add(name);
      const id = name.slice(0, 64);
      const { key: prior, run: producer } = readEnvelope(root, id);
      if (prior.repository !== key.repository || prior.projectId !== key.projectId ||
          prior.orchestraWorkspaceId !== key.orchestraWorkspaceId || prior.workflowId !== key.workflowId ||
          prior.taskId !== key.taskId) continue;
      if (prior.profile !== key.profile || prior.sha === key.sha || (isProjectLane(key.profile) && producer === run))
        throw Error("Windows request already exists for this task and source or a different profile. Do not replay.");
      if (isExclusiveLane(key.profile) || isProjectLane(key.profile)) {
        const previous = readRequest(root, id).key;
        const proof = windowsEvidence(root, previous);
        // A later writer needs a different SHA, a sealed interruption and
        // the archived interlock. Never pass a revoked ticket to readClaim.
        if (previous.profile === "project-exclusive-v1" && proof.state === "no receipt" &&
            proof.phase === "revoked" && retired?.(previous, producer) === true) continue;
        if (proof.state !== "measured" && !(proof.state === "failed" && isProjectLane(previous.profile) && rejected))
          throw Error("Unresolved exclusive Windows request. Do not replay.");
        const trust = readClaim(join(root, id), id, previous.profile).trustDigest;
        const settled = proof.state === "failed" ? rejected?.(previous, producer, proof.manifest, trust) :
          resolved?.(previous, proof.manifest, trust);
        if (settled !== true) throw Error("Unverified exclusive Windows request. Do not replay.");
      }
    }
  };
  checkPrior();
  putOnce(prefix + ".request", JSON.stringify({ key: buildKey(key, key.repository, key.sha, key.profile), run }));
  // A concurrent reservation with a different ticket must also be visible
  // before handoff. Uncertain requests are retained, never renewed or erased.
  checked.add(ticket + ".request");
  checkPrior();
  assertCurrentRequest(root, key, run);
  return { ticket, sha: key.sha, profile: key.profile, producer: run, state: "requested" };
}

export interface Entry {
  name: string;
  sha256: string;
  bytes: number;
}
export interface Receipt {
  ticket: string;
  sha: string;
  profile: ExternalLane;
  state: "failed" | "measured";
  files: Entry[];
}
export function parseReceipt(raw: Buffer, key: BuildKey): Receipt {
  if (raw.length > 65536) throw Error("Oversize Windows receipt");
  const r: Receipt = JSON.parse(raw.toString());
  if (r.ticket !== ticketFor(key) || r.sha !== key.sha || r.profile !== key.profile ||
      !["failed", "measured"].includes(r.state) || !Array.isArray(r.files) ||
      !r.files.length || r.files.length > 256)
    throw Error("Windows receipt mismatch");
  const names = new Set<string>();
  let total = 0;
  const files = r.files.map(({ name, sha256, bytes }) => {
    if (typeof name !== "string" || name.length > 100 ||
        !/^(?:[a-zA-Z0-9_-]+\/){0,3}[a-zA-Z0-9_-]+\.(?:txt|json|png)$/.test(name) ||
        /(?:^|\/)(?:con|aux|prn|nul|com\d|lpt\d)[./]/i.test(name) || names.has(name.toLowerCase()) ||
        !isDigest(sha256) || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > 16 * 1024 * 1024 ||
        (total += bytes) > 128 * 1024 * 1024)
      throw Error("Invalid Windows evidence inventory");
    names.add(name.toLowerCase());
    return { name, sha256, bytes };
  });
  if (!files.some(({ name, bytes }) => name === "outcome.json" && bytes > 0))
    throw Error("Incomplete Windows evidence");
  return { ticket: r.ticket, sha: r.sha, profile: r.profile, state: r.state, files };
}

function readClaim(prefix: string, ticket: string, profile: ExternalLane): { sourceDigest: string; trustDigest: string } {
  const claim = JSON.parse(readBounded(prefix + ".claimed", 4096).toString());
  const mode = isProjectLane(profile) ? "owner-project-check" : "trust-local-windows-project-code";
  if (claim.ticket !== ticket || claim.mode !== mode ||
      !isDigest(claim.sourceDigest) || !isDigest(claim.trustDigest) || revoked(prefix))
    throw Error("Invalid or revoked Windows claim");
  return { sourceDigest: claim.sourceDigest, trustDigest: claim.trustDigest };
}

function checkedPayload(file: Entry, bytes: Buffer) {
  if (bytes.length !== file.bytes || digest(bytes) !== file.sha256) throw Error("Windows evidence changed");
  return bytes;
}

/** The signed-off interpretation of any additional evidence belongs to the
 * adapter. Always validate the entire stored inventory, even for a page. */
function inspect(dir: string, receipt: Receipt, index?: number) {
  const observations: Record<string, string> = {};
  let page: Buffer | undefined;
  let sourceDigest: unknown;
  for (const [i, file] of receipt.files.entries()) {
    const bytes = checkedPayload(file, readBounded(join(dir, String(i)), file.bytes));
    if (i === index) page = bytes;
    if (file.name !== "outcome.json") continue;
    const raw = bytes.toString();
    const out = JSON.parse(raw);
    // Project code cannot certify that a business target passed. The host
    // observes exit status; the reviewer judges the method and transcript.
    const success = isProjectLane(receipt.profile) ? out.exitCode === 0 && out.empty !== true && out.outputError === undefined : out.targetMet === true;
    if (out.ticket !== receipt.ticket || out.sha !== receipt.sha || out.profile !== receipt.profile ||
        out.state !== receipt.state || success !== (receipt.state === "measured"))
      throw Error("Windows outcome mismatch");
    sourceDigest = out.sourceDigest;
    if (bytes.length <= 8192) observations[file.name] = raw;
  }
  let trust: string | undefined;
  if (receipt.state === "measured") {
    const claim = readClaim(dir, receipt.ticket, receipt.profile);
    if (claim.sourceDigest !== sourceDigest) throw Error("Windows evidence source mismatch");
    trust = claim.trustDigest;
  }
  return { observations, page, trust };
}

/** Publish the receipt last, after confirming the exact bytes saved privately. */
export function importEvidence(root: string, ticket: string, source: string, pin: string) {
  const { key, run } = readRequest(root, ticket);
  const manifest = readBounded(join(source, "receipt.json"), 65536, false);
  if (digest(manifest) !== pin) throw Error("Windows receipt digest mismatch");
  const receipt = parseReceipt(manifest, key);
  const dir = join(root, ticket);
  mkdirSync(dir, { mode: 0o700 });
  for (const [index, file] of receipt.files.entries()) {
    const bytes = checkedPayload(file, readBounded(join(source, file.name), file.bytes, false));
    putOnce(join(dir, String(index)), bytes);
  }
  inspect(inbox(dir), receipt);
  if (readRequest(root, ticket).run !== run) throw Error("Windows producer changed");
  putOnce(join(dir, "receipt"), manifest);
}

function stored(dir: string, key: BuildKey, index?: number) {
  const raw = readBounded(join(inbox(dir), "receipt"), 65536);
  const receipt = parseReceipt(raw, key);
  if (readdirSync(dir).length !== receipt.files.length + 1) throw Error("Unexpected Windows evidence files");
  return { receipt, manifest: digest(raw), ...inspect(dir, receipt, index) };
}

export function windowsEvidence(root: string, key: BuildKey, index?: number, offset = 0) {
  const ticket = ticketFor(key);
  const binding = { ticket, sha: key.sha, profile: key.profile };
  if (!Number.isSafeInteger(offset) || offset < 0 || (index === undefined ? offset !== 0 :
      !Number.isSafeInteger(index) || index < 0 || index > 255)) throw Error("Invalid Windows evidence page");
  const dir = join(root, ticket);
  if (!present(root) || !present(join(inbox(root), ticket + ".request"))) {
    if (index !== undefined) throw Error("No Windows evidence page");
    return { ...binding, state: "no request" as const };
  }
  readRequest(root, ticket);
  if (!present(dir)) {
    if (index !== undefined) throw Error("No Windows evidence page");
    const has = (suffix: string) => present(dir + suffix);
    const phase = has(".stop") ? "revoked" : has(".refused") ? "refused" : has(".busy") ? "busy" :
      has(".claimed") ? "claimed" : has(".job.local") ? "staged" : has(".job") ? "reserved" : "requested";
    return { ...binding, state: "no receipt" as const, phase,
      message: "No completed local observation. Preserve the request for review. Do not replay." };
  }
  const { receipt, manifest, observations, page } = stored(dir, key, index);
  const result = { ...binding, state: receipt.state, manifest };
  if (index === undefined) return { ...result, observations, files: receipt.files };
  const file = receipt.files[index];
  if (!file || !page || offset > file.bytes) throw Error("Invalid Windows evidence page");
  const end = Math.min(offset + 24000, page.length);
  return { ...result, ...file, offset, next: end < page.length ? end : null,
    base64: page.subarray(offset, end).toString("base64") };
}

/** Return only a bounded, integrity-checked terminal record to the owner
 * adapter. This is negative evidence, never a measurement or a QC read. */
export function failedProjectPayload(root: string, key: BuildKey, manifest: string, trust: string) {
  const ticket = ticketFor(key), dir = join(inbox(root), ticket);
  const { run } = readRequest(root, ticket);
  if (!isProjectLane(key.profile) || present(dir + ".verified") || present(dir + ".job.local"))
    throw Error("Conflicting project result");
  const claim = readClaim(dir, ticket, key.profile);
  const saved = stored(dir, key, 1), files = saved.receipt.files;
  if (claim.trustDigest !== trust || saved.manifest !== manifest || saved.receipt.state !== "failed" ||
      files.length !== 2 || files[0]?.name !== "outcome.json" || files[1]?.name !== "transcript.txt" ||
      !saved.page || saved.page.length > 800000 ||
      digest(JSON.stringify({ ...saved.receipt, files: files.map(({ name, bytes, sha256 }) =>
        ({ name, bytes, sha256 })) })) !== manifest)
    throw Error("Invalid failed project observation");
  const outcome = saved.observations["outcome.json"];
  if (!outcome) throw Error("Missing failed project outcome");
  const { stdout, stderr } = JSON.parse(saved.page.toString("utf8"));
  const {outputError} = JSON.parse(outcome);
  if (typeof stdout !== "string" || typeof stderr !== "string")
    throw Error("Invalid failed project transcript");
  if (outputError !== undefined) {
    const out = Buffer.from(stdout,"base64"), err = Buffer.from(stderr,"base64");
    if (outputError !== "invalid-utf8" || out.length + err.length > 128 * 1024 ||
        out.toString("base64") !== stdout || err.toString("base64") !== stderr ||
        (isUtf8(out) && isUtf8(err)) ||
        digest(JSON.stringify({ encoding:"base64", stdout, stderr })) !== files[1].sha256)
      throw Error("Invalid project byte transcript");
    return { run, sourceDigest:claim.sourceDigest, outcome, empty:false, outputError:"invalid-utf8" as const };
  }
  if (Buffer.byteLength(stdout) + Buffer.byteLength(stderr) > 128 * 1024 ||
      digest(JSON.stringify({ stdout, stderr })) !== files[1].sha256)
    throw Error("Invalid failed project transcript");
  return { run, sourceDigest: claim.sourceDigest, outcome, empty: !stdout.trim() && !stderr.trim() };
}

/** Transport evidence only. A caller must also require the configured adapter's
 * own verification and the relevant producer or independent QC manifest fence. */
export function verifyLocal(root: string, key: BuildKey, manifest: string, trust: string): boolean {
  if (!isDigest(trust) || !isDigest(manifest)) return false;
  try {
    const ticket = ticketFor(key);
    readRequest(root, ticket);
    const saved = stored(join(root, ticket), key);
    return saved.receipt.state === "measured" && saved.manifest === manifest && saved.trust === trust;
  } catch {
    return false;
  }
}

export async function windowsSnapshot(
  cwd: string,
  scope: WindowsScope,
  limits: SandboxLimits,
  signal: AbortSignal | undefined,
  profile: ExternalLane,
) {
  signal?.throwIfAborted();
  const group = basename(dirname(dirname(cwd)));
  const expected = digest(JSON.stringify([scope.projectId, scope.orchestraWorkspaceId])).slice(0, 16);
  if (!isExternalLane(profile) || group !== expected || basename(cwd) !== scope.taskId ||
      basename(dirname(cwd)) !== scope.workflowId || realpathSync(cwd) !== cwd)
    throw Error("Windows broker requires the exact managed task workspace and lane");
  await assertBrokerCheckout(cwd, limits, signal);
  const git = async (args: string[]) => {
    const r = await localGit(cwd, args, signal);
    if (r.exitCode || r.truncated || r.stderr) throw Error("Cannot verify Windows source snapshot");
    return r.stdout.trim();
  };
  const branch = managedBranch(group, scope.workflowId, scope.taskId);
  const head = await git(["rev-parse", "--verify", "HEAD^{commit}"]);
  if ((await git(["symbolic-ref", "--short", "HEAD"])) !== branch ||
      (await git(["--no-optional-locks", "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"])))
    throw Error("Windows build requires the clean managed branch");
  const repository = realpathSync(await git(["rev-parse", "--path-format=absolute", "--git-common-dir"]));
  if (head !== (await git(["rev-parse", "--verify", "HEAD^{commit}"]))) throw Error("Windows source moved");
  signal?.throwIfAborted();
  return buildKey(scope, digest(repository), head, profile);
}
