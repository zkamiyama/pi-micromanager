import {checkFence} from "./windows-fence.mjs";
/** An explicit, revocable owner decision. The owner trusts *all* project code
 * on the local Windows account, not just the wrapper or executable name. */
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import {
  digest,
  inbox,
  putOnce,
  readRequest,
  ticketFor,
  windowsSnapshot,
  stageCProfile,
} from "../dist/security/windows-broker.js";
import { check } from "./windows-source.mjs";

export function loadWindowsTrust(path, project) {
  check(typeof path === "string" && isAbsolute(path), "Absolute Windows trust file required");
  inbox(dirname(path));
  const st = lstatSync(path);
  check(
    realpathSync(path) === path &&
      st.isFile() &&
      st.nlink === 1 &&
      st.size <= 16384 &&
      st.uid === process.getuid() &&
      !(st.mode & 0o077),
    "Unsafe Windows trust file",
  );
  const bytes = readFileSync(path),
    value = JSON.parse(bytes.toString());
  const paths = ["repo", "control", "prefix", "materialX", "node22"];
  check(
    value?.mode === "trust-local-windows-project-code" &&
      value.project === project &&
      typeof project === "string" &&
      /^[a-z][a-z0-9-]{0,38}$/.test(project) &&
      Object.keys(value).every((k) => ["mode", "project", ...paths].includes(k)),
    "Explicit Windows project trust required",
  );
  for (const name of paths) {
    const input = value[name];
    check(
      typeof input === "string" && /^\/mnt\/[a-z]\/.+/.test(input) && realpathSync(input) === input,
      "Invalid Windows worker input: " + name,
    );
    check(
      name === "node22"
        ? lstatSync(input).isFile() && input.endsWith("/node.exe")
        : lstatSync(input).isDirectory(),
      "Wrong Windows worker input type",
    );
  }
  check(!path.startsWith(value.repo + "/"), "Keep trust settings outside the project");
  const common = join(value.repo, ".git");
  check(
    lstatSync(common).isDirectory() && realpathSync(common) === common,
    "Trusted project must be a physical Git root",
  );
  return { profile: value, pin: digest(bytes), repository: digest(common) };
}
export function trustedAdmission(sameHost, sameProject, sameRepo, samePolicy, stopped) {
  return sameHost && sameProject && sameRepo && samePolicy && !stopped;
}
export function bindTrust(settings, key, project) {
  const expected = loadWindowsTrust(settings, project);
  check(key.repository === expected.repository, "Windows project repository changed");
  return {
    ...expected,
    assertCurrent() {
      const current = loadWindowsTrust(settings, project);
      check(
        current.pin === expected.pin && current.repository === key.repository,
        "Windows project trust withdrawn or changed",
      );
    },
  };
}
export async function localWindowsJob(root, ticket, job, path) {
  const { key } = readRequest(root, ticket);
  const standalone = key.orchestraWorkspaceId === "offline" && key.generation === 0;
  if (key.profile === stageCProfile)
    check(!standalone && job.project === "aspirin3d", "Stage C requires the trusted local project");
  if (!standalone)
    check(
      typeof job.projectRoot === "string" &&
        realpathSync(job.projectRoot) === job.projectRoot &&
        digest(job.projectRoot).slice(0, 16) === key.projectId &&
        key.orchestraWorkspaceId === "main",
      "Wrong Windows host binding",
    );
  const trusted = bindTrust(path, key, standalone ? key.projectId : job.project);
  check(
    ticketFor(
      await windowsSnapshot(job.workspace, key, {
        maxCommandMs: 60000,
        maxWorkspaceBytes: 512 * 1024 * 1024,
      }, undefined, key.profile),
    ) === ticket,
    "Workspace changed",
  );
  const { packet, sourceDigest, work, logs, evidence } = job;
  check(
    /^[a-f0-9]{64}$/.test(sourceDigest) &&
      [packet, work, logs, evidence].every(
        (p) =>
          isAbsolute(p) &&
          p.startsWith(trusted.profile.repo + "/_tmp/") &&
          !p.split("/").some((c) => c === ".." || c === "."),
      ),
    "Expected task-local Windows packet and output roots",
  );
  const validate = () => {
    if (!standalone)
      check(
        trustedAdmission(
          job.hostPid === process.ppid,
          job.project === trusted.profile.project,
          key.repository === trusted.repository,
          job.trustDigest === trusted.pin,
          existsSync(join(root, ticket + ".stop")),
        ),
        "Windows host operation revoked",
      );
    trusted.assertCurrent();
    check(ticketFor(readRequest(root, ticket).key) === ticket, "Request changed");
    if(!standalone && trusted.profile.project==="aspirin3d")checkFence(job.deadline);
  };
  return {
    key,
    options: { ...trusted.profile, packet, sourceDigest, work, logs, evidence },
    validate,
    claim() {
      validate();
      putOnce(
        join(inbox(root), ticket + ".claimed"),
        JSON.stringify({
          at: Date.now(),
          mode: trusted.profile.mode,
          trustDigest: trusted.pin,
          ticket,
          sourceDigest,
        }),
      );
    },
  };
}
