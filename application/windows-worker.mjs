// Owner CLI. Only the explicitly trusted local-owner integration may start stage/local.
import { execFileSync } from "node:child_process";
import { existsSync, openSync, closeSync, readFileSync, lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  digest,
  inbox,
  importEvidence,
  putOnce,
  readRequest,
  requestWindowsBuild,
  ticketFor,
  windowsSnapshot,
  stageCProfile,
  windowsProfile,
} from "../dist/security/windows-broker.js";
import { localWindowsJob } from "./windows-trust.mjs";
import { runStageC } from "./windows-stage-c.mjs";
import { waitForSlot, contended, gpuProbe } from "./gpu-admission.mjs";
import { runHyb } from "./windows-hyb.mjs";
import { check, stageSource, UnreviewedHarness } from "./windows-source.mjs";

export function permit(key, approval, used, now) {
  return (
    key.profile === windowsProfile &&
    !used &&
    approval.ticket === ticketFor(key) &&
    approval.sha === key.sha &&
    approval.generation === key.generation &&
    approval.reviewed === true &&
    Number.isSafeInteger(approval.expiresAt) &&
    approval.expiresAt > now &&
    approval.expiresAt <= now + 8 * 3600_000
  );
}
export function claim(dir, key, approval, now) {
  const marker = join(inbox(dir), ticketFor(key) + ".claimed");
  check(permit(key, approval, existsSync(marker), now), "Used, stale or mismatched Windows build approval");
  putOnce(marker, JSON.stringify({ at: now, approval: digest(JSON.stringify(approval)) }));
}
async function main(args) {
  const [op, root, ticket, file, pin] = args;
  if (op === "import" && args.length === 5) return importEvidence(root, ticket, file, pin);
  check(
    (["run", "local"].includes(op) && args.length === 5) ||
      (["offline", "stage"].includes(op) && args.length === 4),
    "Expected local INBOX TICKET SETTINGS TRUST_FILE, run INBOX TICKET APPROVAL APPROVAL_SHA256, import INBOX TICKET EVIDENCE RECEIPT_SHA256 stage INBOX TICKET SETTINGS or offline INBOX SHA SETTINGS",
  );
  const stats = lstatSync(file);
  check(
    stats.isFile() &&
      stats.nlink === 1 &&
      stats.size <= 16384 &&
      realpathSync(file) === file &&
      stats.uid === process.getuid() &&
      !(stats.mode & 0o077),
    "Private worker settings required",
  );
  const bytes = readFileSync(file),
    settings = JSON.parse(bytes.toString());
  const { workspace } = settings;
  const snapshot = (scope, profile = windowsProfile) =>
    windowsSnapshot(workspace, scope, { maxCommandMs: 60000, maxWorkspaceBytes: 512 * 1024 * 1024 }, undefined, profile);
  if (op === "offline") {
    // Distinct namespace for operator tests on an older installation. No
    // synthetic Run, import into live state or effect on the active Workflow.
    const key = await snapshot({ ...settings, orchestraWorkspaceId: "offline", generation: 0 });
    check(key.sha === ticket, "Wrong offline source");
    console.log(requestWindowsBuild(root, key, "offline-review"));
    return;
  }
  const { key } = readRequest(root, ticket);
  if (op === "stage") {
    check(key.profile === windowsProfile || settings.localProject === true, "Trusted CPU staging only");
    check(ticketFor(await snapshot(key, key.profile)) === ticket, "Workspace changed");
    check(digest(realpathSync(join(settings.repo, ".git"))) === key.repository, "Repository mismatch");
    let packet;
    try {
      packet = stageSource(settings.repo, key, settings.packet, settings.localProject === true);
    } catch (error) {
      if (!(error instanceof UnreviewedHarness) || settings.localProject !== true) throw error;
      check(ticketFor(await snapshot(key, key.profile)) === ticket, "Workspace changed during refusal");
      putOnce(join(inbox(root), ticket + ".refused"), ticket);
      process.exitCode = 3;
      return;
    }
    check(ticketFor(await snapshot(key, key.profile)) === ticket, "Workspace changed while staging");
    console.log(packet);
    return;
  }
  if (op === "local") {
    const local = await localWindowsJob(root, ticket, settings, pin);
    if (settings.project === "aspirin3d" && key.orchestraWorkspaceId === "main" && key.profile === windowsProfile) {
      local.validate();
      const probe = gpuProbe(local.options.repo);
      return waitForSlot({current: local.validate, probe, lock: fn => locked(root, fn, undefined, true), execute() {
        local.claim();
        // The Windows build can take minutes. Recheck before either series
        // while still holding the broker lock. Never repeat a started series.
        const beforeSeries = () => waitForSlot({current:local.validate, probe, lock:fn=>fn(), execute:local.validate});
        if (!runHyb(local.options, key, local.validate, true, beforeSeries)) process.exitCode = 2;
      }});
    }
    return locked(root, () => {
      local.claim();
      if (key.profile === stageCProfile) return runStageC(local.options, local.key, local.validate);
      if (!runHyb(local.options, local.key, local.validate, true)) process.exitCode = 2;
    }, () => putOnce(join(inbox(root), ticket + ".busy"), ticket));
  }
  check(digest(bytes) === pin, "Approval digest mismatch");
  const validate = () => {
    check(
      digest(readFileSync(file)) === pin && permit(key, settings, false, Date.now()),
      "Approval expired or withdrawn",
    );
    check(ticketFor(readRequest(root, ticket).key) === ticket, "Request changed");
  };
  validate();
  return locked(root, () => {
    validate();
    claim(root, key, settings, Date.now());
    if (!runHyb(settings, key, validate)) process.exitCode = 2;
  });
}
export function locked(root, fn, onBusy, wait = false) {
  const fd = openSync(join(inbox(root), "windows.lock"), "a", 0o600);
  try {
    try {
      execFileSync("/usr/bin/flock", ["-n", "-E", "75", "3"], { stdio: ["ignore", "ignore", "ignore", fd] });
    } catch (error) {
      if (error.status === 75 && wait) return contended;
      if (error.status === 75) onBusy?.();
      throw error;
    }
    return fn();
  } finally {
    closeSync(fd);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(process.argv.slice(2));
