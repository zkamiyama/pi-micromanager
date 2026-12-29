// Detached, operator-installed adapters. No plan, repository or model can
// select a program, supply arguments or enable external execution.
import { spawn } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isExclusiveLane } from "../dist/core/verification-lane.js";
import {
  digest,
  inbox,
  putOnce,
  readRequest,
  ticketFor,
  verifyLocal,
  windowsEvidence,
} from "../dist/security/windows-broker.js";
import { requireDeadline, serveFence } from "./windows-fence.mjs";
import { gpuQueue, windowsQueue } from "./gpu-admission.mjs";
import { loadWindowsTrust } from "./windows-trust.mjs";

const present = (path) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

function check(ok, message = "Verification denied; inspect the private reservation. Do not replay.") {
  if (!ok) throw Error(message);
}

// The bytes sent to the interpreter are the exact verified bytes, not a
// module re-opened from mutable disk. Only the two protocol verbs exist.
// The adapter must enforce its own independent OS containment and watchdog.
function invoke(code, file, job, current, deadline) {
  const probe = job === undefined;
  current();
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-", probe ? "probe" : "run", file, ...(probe ? [] : [job])],
      {
        cwd: dirname(file),
        env: { PATH: "/usr/bin:/bin", WSL_INTEROP: process.env.WSL_INTEROP },
        stdio: ["pipe", probe ? "pipe" : "ignore", "ignore", "pipe"],
      },
    );
    let invalid = false,
      response = "",
      admitted = false;
    const until = Math.min(deadline, probe ? Date.now() + 10000 : deadline);
    function stop() {
      if (invalid) return;
      invalid = true;
      child.stdio[3].destroy();
      child.kill("SIGKILL");
    }
    serveFence(child.stdio[3], () => {
      current();
      admitted = true;
    });
    child.stdout?.on("data", (data) => {
      response += data.toString("utf8");
      if (response.length > 16) stop();
    });
    child.stdin.on("error", stop);
    const watch = setInterval(() => {
      try {
        requireDeadline(until);
        current();
      } catch {
        stop();
      }
    }, 250);
    child.once("error", () => {
      clearInterval(watch);
      reject(Error("Verification adapter failed to start"));
    });
    child.once("close", (exit, signal) => {
      clearInterval(watch);
      if (invalid || signal || exit !== 0 || (!probe && !admitted) || Date.now() >= until)
        return reject(Error("Verification interrupted or failed; reconcile the original job"));
      try {
        current();
        if (probe) check(/^(free|busy)\n?$/.test(response));
        resolve(response.trim());
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.end(code);
  });
}

function seal(key, trustDigest, manifest, run, job) {
  return JSON.stringify({ ticket: ticketFor(key), trustDigest, manifest, run, jobDigest: digest(job) });
}
function sealed(path, bytes) {
  const s = lstatSync(path);
  return (
    s.isFile() &&
    s.nlink === 1 &&
    s.uid === process.getuid() &&
    !(s.mode & 0o077) &&
    s.size === Buffer.byteLength(bytes) &&
    readFileSync(path, "utf8") === bytes
  );
}

export function windowsProjects(config, roots, excluded) {
  const out = new Map();
  if (config === undefined) return out;
  check(
    config && typeof config === "object" && !Array.isArray(config),
    "Expected a private verification map",
  );
  // One installation-wide queue, not a separate GPU grant per project.
  const enqueue = windowsQueue(),
    wait = gpuQueue(enqueue);
  for (const [id, binding] of Object.entries(config)) {
    check(
      roots.has(id) && binding && typeof binding === "object" && !Array.isArray(binding),
      "Windows trust requires a registered project and pinned policy; migrate legacy settings explicitly",
    );
    const pin = Object.freeze({ ...binding });
    const initial = loadWindowsTrust(pin, id, excluded);
    const projectRoot = roots.get(id);
    const projectId = digest(projectRoot).slice(0, 16);
    const profiles = Object.freeze(initial.catalog.map((p) => p.lane));
    function live() {
      const current = loadWindowsTrust(pin, id, excluded);
      check(current.identity === initial.identity && current.repository === initial.repository);
      return current;
    }
    function verificationTrust(key) {
      check(
        profiles.includes(key.profile) &&
          key.projectId === projectId &&
          key.orchestraWorkspaceId === "main" &&
          Number.isSafeInteger(key.generation) &&
          key.generation > 0 &&
          key.repository === live().repository,
      );
      return pin.sha256;
    }
    function verify(root, key, manifest, trust) {
      const ticket = ticketFor(key);
      const prefix = join(inbox(root), ticket);
      const job = prefix + ".job";
      const s = lstatSync(job, { throwIfNoEntry: false });
      if (!s?.isFile() || s.size > 16384 || !present(prefix + ".verified")) return false;
      const body = readFileSync(job, "utf8");
      return (
        verificationTrust(key) === trust &&
        sealed(job, body) &&
        sealed(prefix + ".verified", seal(key, trust, manifest, readRequest(root, ticket).run, body)) &&
        verifyLocal(root, key, manifest, trust)
      );
    }
    async function execute({ root, cwd, ticket, assertCurrent, deadline }) {
      assertCurrent();
      requireDeadline(deadline);
      const { key, run } = readRequest(inbox(root), ticket);
      const trustDigest = verificationTrust(key);
      const profile = initial.catalog.find((p) => p.lane === key.profile);
      const prefix = join(root, ticket);
      const job = prefix + ".job";
      const fresh = () => {
        check(
          ["", ".job", ".claimed", ".stop", ".refused", ".busy", ".verified"].every(
            (suffix) => !present(prefix + suffix),
          ),
        );
      };
      const current = () => {
        assertCurrent();
        requireDeadline(deadline);
        check(
          verificationTrust(key) === trustDigest &&
            !present(prefix + ".stop") &&
            readRequest(root, ticket).run === run,
        );
      };
      current();
      fresh();
      const perform = async () => {
        current();
        fresh();
        const body = JSON.stringify({
          project: id,
          projectRoot,
          repo: initial.repo,
          root,
          cwd,
          ticket,
          profile: profile.name,
          trustDigest,
          deadline,
        });
        putOnce(job, body);
        try {
          const active = () => {
            current();
            check(sealed(job, body));
          };
          await invoke(initial.code, pin.file, job, active, deadline);
          active();
          const result = windowsEvidence(root, key);
          // Never grandfather an incomplete, failed, stale or malformed receipt.
          check(
            result.state === "measured" &&
              result.manifest &&
              verifyLocal(root, key, result.manifest, trustDigest),
          );
          active();
          putOnce(prefix + ".verified", seal(key, trustDigest, result.manifest, run, body));
          active();
        } catch {
          if (!present(prefix + ".stop")) putOnce(prefix + ".stop", "reconcile");
          throw Error(
            "External verification failed or interrupted. Preserve the reservation; do not replay.",
          );
        }
      };
      if (!isExclusiveLane(key.profile)) return enqueue(current, perform);
      return wait(current, () => invoke(initial.code, pin.file, undefined, current, deadline), perform);
    }
    out.set(
      id,
      Object.freeze({
        profiles,
        catalog: initial.catalog,
        protectedInputs: initial.protectedInputs,
        unavailable: initial.unavailable,
        verificationReady: (source) => source === live().repo,
        verificationTrust,
        execute,
        verify,
      }),
    );
  }
  return out;
}

/** Compatibility for a standalone installation without a Roam owner socket.
 * Never opened by the owner workspace, including on policy migration. */
export function installedChecks(config, roots, paths, source) {
  const check = (ok, message) => {
    if (!ok) throw Error(message);
  };
  // Enrollment is explicit and independent of a project's name. Removing a
  // worker does not remove the requirement to review a scoped resource plan.
  const enrolled = config.verificationProjects === undefined ? [] : config.verificationProjects;
  check(Array.isArray(enrolled) && new Set(enrolled).size === enrolled.length && enrolled.every(id => roots.has(id)),
    "Expected registered verification projects");
  check(config.windowsBuildProjects === undefined ||
    (Array.isArray(config.windowsBuildProjects) && !config.windowsBuildProjects.length),
    "Old external build queues require an explicit operator migration");
  const windowsLocal = windowsProjects(config.trustedWindowsProjects, roots, paths);
  for (const id of windowsLocal.keys()) check(enrolled.includes(id), "Enroll the verification project first");
  // A migration may preserve named obligations before the operator trusts
  // a new executable. Do not construct a runner for a pending policy.
  const pending = config.pendingVerificationProjects === undefined ? {} : config.pendingVerificationProjects;
  check(pending && typeof pending==="object" && !Array.isArray(pending), "Expected pending verification map");
  const inactive = new Map();
  for (const [id, pin] of Object.entries(pending)) {
    check(enrolled.includes(id) && !windowsLocal.has(id), "A pending policy cannot be enabled");
    const { catalog, unavailable } = loadWindowsTrust(pin, id, paths);
    inactive.set(id, {
      profiles: [], unavailable: [...unavailable, ...catalog.flatMap(p=>[p.name,...p.terms])],
      ready: () => false,
    });
  }
  const catalogFor = id => {
    if (inactive.has(id)) return inactive.get(id);
    if (!enrolled.includes(id)) return;
    const broker = windowsLocal.get(id);
    return {
      profiles: broker?.catalog ?? [], unavailable: broker?.unavailable ?? [],
      ready() {
        try { return broker?.verificationReady(source(id)) === true; }
        catch { return false; }
      },
    };
  };
  return {
    catalogFor,
    host(id) {
      return {
        requireVerificationLanes: enrolled.includes(id),
        ...(windowsLocal.has(id) ? { windowsBuild: true, localWindowsBuild: windowsLocal.get(id) } : {}),
      };
    },
  };
}
