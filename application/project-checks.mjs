// The private Roam host owns *execution*, not the names or knowledge of
// individual tests. A committed project program has the local account's
// powers. Only use this host with trusted projects (see SECURITY.md).
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { isExclusiveLane, isProjectLane, isProjectScript } from "../dist/core/verification-lane.js";
import { acquireStateOwner } from "../dist/security/state-owner.js";
import {
  assertCurrentRequest, assertNoProjectAdmission, digest, failedProjectPayload, inbox, putOnce, readRequest, ticketFor, verifyLocal, windowsEvidence,
} from "../dist/security/windows-broker.js";
import { windowsQueue } from "./gpu-admission.mjs";
import { resourceAgent } from "./project-resources.mjs";
import { checkReviewSource, runProjectScript } from "./project-run.mjs";

const profiles = Object.freeze(["project-v1", "project-exclusive-v1"]);

function requireState(ok) {
  if (!ok) throw Error("Project check changed or incomplete. Inspect the original job; do not replay.");
}

function matches(path, bytes) {
  const st = lstatSync(path);
  return st.isFile() && st.uid === process.getuid() && !(st.mode & 0o077) && st.nlink === 1 &&
    st.size === Buffer.byteLength(bytes) && readFileSync(path, "utf8") === bytes;
}

const sourceOf = (ticket, entry) => digest(JSON.stringify([ticket, entry]));
const jobOf = (ticket, run, entry) => JSON.stringify({ ticket, run, entry });
const sealOf = (job, trustDigest, manifest) => JSON.stringify({ job: digest(job), trustDigest, manifest });

// The writer supplies no receipt, target verdict or manifest. A successful
// process exit is evidence for independent QC, never sufficient for PASS.
function record(prefix, key, job, result) {
  const { entry, blob, stdout, stderr, exitCode } = result;
  const ticket = ticketFor(key);
  const invalid = result.outputError === "invalid-utf8";
  const transcript = JSON.stringify({ ...(invalid && {encoding:"base64"}), stdout, stderr });
  const empty = !stdout.trim() && !stderr.trim();
  const header = { ticket, sha: key.sha, profile: key.profile, state: exitCode === 0 && !empty && !invalid ? "measured" : "failed" };
  const outcome = { ...header, entry, blob, exitCode, empty, sourceDigest: sourceOf(ticket, entry),
    ...(invalid && {outputError:result.outputError}) };
  const payloads = [JSON.stringify(outcome), transcript];
  const files = payloads.map((bytes, i) => ({
    name: i ? "transcript.txt" : "outcome.json", bytes: Buffer.byteLength(bytes), sha256: digest(bytes),
  }));
  requireState(matches(prefix + ".job", job));
  mkdirSync(prefix, { mode: 0o700 });
  payloads.forEach((bytes, i) => putOnce(join(prefix, String(i)), bytes));
  const receipt = JSON.stringify({ ...header, files });
  putOnce(join(prefix, "receipt"), receipt);
  // A joined failure stays readable, but it is not a verified measurement.
  return header.state === "measured" ? digest(receipt) : undefined;
}

// One queue per workspace, not per project. Keep the on-disk interlock
// across a crash or loss of supervision; taking a new flock is NOT proof
// that the old equipment is idle. Device-specific locks belong to the test.
export function ownerProjectChecks(state) {
  const queue = windowsQueue();
  async function exclusive(ticket, current, perform) {
    const lock = await acquireStateOwner(join(state, "project-exclusive"));
    const active = join(lock.root, "active");
    try {
      current();
      lock.assertHeld();
      putOnce(active, ticket);
      const asserted = () => {
        current();
        lock.assertHeld();
        requireState(matches(active, ticket));
      };
      let inFlight = false;
      try {
        await perform(asserted, {
          onLaunch() { inFlight = true; },
          onJoined() { inFlight = false; },
        });
      } finally {
        // A rejected entry never started. A fully joined nonzero exit also
        // leaves the device available, but neither result earns a seal.
        if (!inFlight) {
          lock.assertHeld();
          requireState(matches(active, ticket));
          unlinkSync(active);
        }
      }
    } finally {
      await lock.release();
    }
  }

  return function forProject(projectRoot, repository) {
    const projectId = digest(projectRoot).slice(0, 16);
    function verificationReady(source) {
      const dir = join(source, ".git");
      return realpathSync(dir) === dir && lstatSync(dir).isDirectory();
    }
    function verificationTrust(key) {
      requireState(isProjectLane(key.profile) && key.projectId === projectId &&
        key.orchestraWorkspaceId === "main" && Number.isSafeInteger(key.generation) && key.generation > 0);
      const dest = repository.target(key.workflowId);
      requireState(verificationReady(dest.root) && key.repository === digest(join(dest.root, ".git")));
      return digest(JSON.stringify(["owner-project-check-v1", projectId, key.repository, dest.key]));
    }
    function verify(root, key, manifest, trust, currentCheckout) {
      try {
        const ticket = ticketFor(key), prefix = join(inbox(root), ticket);
        if (verificationTrust(key) !== trust || !verifyLocal(root, key, manifest, trust)) return false;
        const proof = windowsEvidence(root, key);
        if (proof.state !== "measured" || proof.manifest !== manifest || proof.files.length !== 2 ||
            proof.files[0].name !== "outcome.json" || proof.files[1].name !== "transcript.txt") return false;
        const out = JSON.parse(proof.observations["outcome.json"]);
        const { run } = readRequest(root, ticket);
        const job = jobOf(ticket, run, out.entry);
        // Historical tickets are checked against their seals; a live
        // writer or reviewer must also have the exact script on disk.
        if (currentCheckout !== undefined) checkReviewSource(currentCheckout, out.entry, out.blob);
        return isProjectScript(out.entry) && /^[0-9a-f]{40}$/.test(out.blob) && out.exitCode === 0 && out.empty === false && out.outputError === undefined &&
          out.sourceDigest === sourceOf(ticket, out.entry) && matches(prefix + ".job", job) &&
          matches(prefix + ".verified", sealOf(job, trust, manifest));
      } catch {
        return false;
      }
    }
    // record() publishes the receipt last, only after a joined process,
    // closed output streams, a clean snapshot and the live authority checks.
    // Older such receipts can disprove success, never supply it.
    function failed(root, key, manifest, trust, currentCheckout) {
      const ticket = ticketFor(key), prefix = join(inbox(root), ticket);
      const { run, outcome, sourceDigest, empty, outputError } = failedProjectPayload(root, key, manifest, trust);
      const { entry, blob, exitCode } = JSON.parse(outcome);
      requireState(verificationTrust(key) === trust && isProjectScript(entry) &&
        typeof blob === "string" && /^[0-9a-f]{40}$/.test(blob) &&
        Number.isInteger(exitCode) && exitCode >= 0 && exitCode <= 255 && (exitCode !== 0 || empty || outputError === "invalid-utf8") &&
        sourceDigest === sourceOf(ticket, entry) && matches(prefix + ".job", jobOf(ticket, run, entry)) &&
        outcome === JSON.stringify({ticket, sha:key.sha, profile:key.profile, state:"failed",
          entry, blob, exitCode, empty, sourceDigest, outputError}));
      if (isExclusiveLane(key.profile)) {
        const active = join(state, "project-exclusive", "active");
        // Never release a lock or infer a join from a missing process.
        if (lstatSync(active, {throwIfNoEntry:false})) requireState(!matches(active, ticket));
      }
      if (currentCheckout !== undefined) checkReviewSource(currentCheckout, entry, blob);
      assertCurrentRequest(root, key, run);
      return {state:"failed", ticket, manifest, sha:key.sha, generation:key.generation, exitCode, ...(outputError && {outputError})};
    }
    async function execute({ root, cwd, ticket, entry, assertCurrent, assertSnapshot, deadline }) {
      requireState(isProjectScript(entry) && typeof assertSnapshot === "function" && Number.isSafeInteger(deadline));
      const { key, run } = readRequest(root, ticket);
      const trustDigest = verificationTrust(key);
      const prefix = join(root, ticket);
      const current = () => {
        assertCurrent();
        requireState(Date.now() < deadline && verificationTrust(key) === trustDigest);
        assertCurrentRequest(root, key, run);
      };
      const perform = async (check, lifecycle) => {
        check();
        await assertSnapshot();
        check();
        const job = jobOf(ticket, run, entry);
        putOnce(prefix + ".job", job);
        putOnce(prefix + ".claimed", JSON.stringify({
          ticket, mode: "owner-project-check", trustDigest, sourceDigest: sourceOf(ticket, entry),
        }));
        const active = () => {
          check();
          requireState(matches(prefix + ".job", job));
        };
        const result = await runProjectScript({ cwd, entry, sha: key.sha, deadline, assertCurrent: active, ...lifecycle });
        active();
        await assertSnapshot();
        active();
        requireState(result.entry === entry);
        const manifest = record(prefix, key, job, result);
        active();
        if (!manifest) return;
        requireState(verifyLocal(root, key, manifest, trustDigest));
        putOnce(prefix + ".verified", sealOf(job, trustDigest, manifest));
        active();
        requireState(verify(root, key, manifest, trustDigest, cwd));
      };
      current();
      return isExclusiveLane(key.profile)
        ? queue(current, () => exclusive(ticket, current, perform))
        : perform(current);
    }
    // There is no process receipt for this case. Match the exact revoked
    // reservation, not just the task name or a missing PID. Never modify it.
    function interrupted(root, key, run, trust, archived, source) {
      const ticket = ticketFor(key), prefix = join(inbox(root), ticket);
      const dir = inbox(join(state, "project-exclusive"));
      const active = join(dir, "active"), previous = join(dir, "retired-" + ticket);
      requireState(key.profile === "project-exclusive-v1" && verificationTrust(key) === trust &&
        readRequest(root, ticket).run === run && matches(prefix + ".request", JSON.stringify({key,run})) &&
        matches(prefix + ".stop", "revoked") && !lstatSync(prefix,{throwIfNoEntry:false}) &&
        JSON.stringify(readdirSync(root).filter(n => n.startsWith(ticket)).map(n => n.slice(64)).sort()) ===
          JSON.stringify([".claimed",".job",".request",".stop"]));
      const st = lstatSync(prefix + ".job");
      requireState(st.isFile() && st.size <= 4096 && st.nlink === 1);
      const { entry } = JSON.parse(readFileSync(prefix + ".job","utf8"));
      requireState(isProjectScript(entry) && matches(prefix + ".job", jobOf(ticket,run,entry)) &&
        matches(prefix + ".claimed",JSON.stringify({ticket,mode:"owner-project-check",trustDigest:trust,
          sourceDigest:sourceOf(ticket,entry)})));
      if (source) checkReviewSource(source.cwd,entry,source.blob);
      if (archived === undefined) archived = !!lstatSync(previous,{throwIfNoEntry:false});
      if (archived) {
        requireState(matches(previous,ticket) &&
          (!lstatSync(active,{throwIfNoEntry:false}) || !matches(active,ticket)));
      } else requireState(!lstatSync(previous,{throwIfNoEntry:false}) && matches(active,ticket));
      return entry;
    }
    // Keep the host lock across the independent observation. The only
    // mutation is a synchronous archive after a durable, matching decision.
    async function reconcile(root, key, run, trust, confirm, probe) {
      requireState(typeof confirm === "function");
      const lock = await acquireStateOwner(join(state, "project-exclusive"));
      try {
        const previous = join(lock.root, "retired-" + ticketFor(key));
        const archived = !!lstatSync(previous,{throwIfNoEntry:false});
        const entry = interrupted(root,key,run,trust,archived);
        let consumed = false;
        function check() {
          lock.assertHeld();
          requireState(interrupted(root,key,run,trust,archived) === entry);
        }
        function commit(observation) {
          requireState(!consumed);
          consumed = true;
          check();
          requireState(confirm(entry,observation) === true);
          check();
          if (probe?.preview) return true;
          if (!archived) renameSync(join(lock.root,"active"),previous);
          const fd = openSync(lock.root,"r");
          try { fsyncSync(fd); } finally { closeSync(fd); }
          lock.assertHeld();
          requireState(interrupted(root,key,run,trust,true) === entry);
          return true;
        }
        if (!probe) return commit();
        requireState(!archived);
        const scope = {root,key,run,entry,cwd:probe.cwd};
        requireState(await resourceAgent.inspect(scope,commit) === true && consumed);
      } finally { await lock.release(); }
    }
    async function retire(root,key,run,trust,confirm) {
      await reconcile(root,key,run,trust,confirm);
    }
    async function inspectResources(root,key,run,trust,cwd,preview,confirm) {
      requireState(typeof preview === "boolean");
      await reconcile(root,key,run,trust,confirm,{cwd,preview});
    }
    function unissued(root, key, trust, run) {
      assertNoProjectAdmission(root, key, run);
      return verificationTrust(key) === trust &&
        !lstatSync(join(state, "project-exclusive", "active"), { throwIfNoEntry:false });
    }
    return Object.freeze({ kind: "project", profiles, verificationReady, verificationTrust, verify, failed, unissued, interrupted, retire, inspectResources, execute });
  };
}
