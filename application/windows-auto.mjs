/** The host owns the executable and every path. An opted-in project can run
 * arbitrary code through its build, but cannot select another project or tool. */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { digest, importEvidence, putOnce, readRequest, ticketFor } from "../dist/security/windows-broker.js";
import { loadWindowsTrust, bindTrust } from "./windows-trust.mjs";
import { check } from "./windows-source.mjs";

function run(args) {
  const cli = fileURLToPath(new URL("./windows-worker.mjs", import.meta.url));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], {
      stdio: "ignore",
      env: { PATH: "/usr/bin:/bin", WSL_INTEROP: process.env.WSL_INTEROP },
    });
    child.once("error", reject);
    child.once("close", (code, signal) =>
      signal ? reject(Error("Interrupted Windows operation; reconcile before retry")) : resolve(code),
    );
  });
}

export function windowsProjects(config, roots, excluded) {
  const out = new Map();
  if (config === undefined) return out;
  check(
    config && typeof config === "object" && !Array.isArray(config),
    "Expected explicit Windows trust mapping",
  );
  for (const [id, path] of Object.entries(config)) {
    check(
      roots.has(id) &&
        typeof path === "string" &&
        !excluded.some((dir) => path === dir || path.startsWith(dir + "/")),
      "Windows trust must be outside Studio, state and project directories",
    );
    const initial = loadWindowsTrust(path, id);
    const projectRoot = roots.get(id);
    out.set(id, async ({ root, cwd, ticket, assertCurrent }) => {
      const { key } = readRequest(root, ticket);
      check(
        key.projectId === digest(projectRoot).slice(0, 16) && key.orchestraWorkspaceId === "main",
        "Windows project binding changed",
      );
      const trust = bindTrust(path, key, id);
      check(initial.pin === trust.pin, "Restart after Windows trust changes");
      const live = () => {
        assertCurrent();
        trust.assertCurrent();
      };
      live();
      if (existsSync(join(root, ticket, "receipt"))) return;
      const { repo } = trust.profile;
      const base = join(repo, "_tmp", "mm");
      for (const dir of [join(repo, "_tmp"), base]) {
        if (!existsSync(dir)) mkdirSync(dir);
        check(realpathSync(dir) === dir, "Unsafe Windows artifact root");
      }
      const task = "w" + ticket.slice(0, 12),
        dest = join(base, task);
      const packet = join(dest, "cache"),
        work = join(dest, "work"),
        logs = join(dest, "logs"),
        evidence = join(dest, "evidence");
      const job = join(root, ticket + ".job"),
        cancel = join(root, ticket + ".stop");
      live();
      // Reserve once. Any interrupted stage is an explicit reconciliation case.
      putOnce(job, JSON.stringify({ repo, workspace: cwd, packet, localProject: true }));
      mkdirSync(dest);
      writeFileSync(
        join(dest, "_task_artifacts.yaml"),
        [
          "cmd_id: mm",
          "task_id: " + task,
          "owner: Micromanager",
          "purpose: Trusted Windows build " + ticket,
          "lifecycle: retain_as_input",
          "cleanup_owner: Micromanager",
          "created_paths:",
          ...["_task_artifacts.yaml", "cache", "work", "logs", "evidence"].map(
            (s) => "  - _tmp/mm/" + task + "/" + s,
          ),
          "retention: KEEP for QC and reconciliation",
          "cleanup_result: retained",
          "",
        ].join("\n"),
        { flag: "wx" },
      );
      check((await run(["stage", root, ticket, job])) === 0, "Source transfer failed; reconcile Windows job");
      live();
      const sourceDigest = digest(readFileSync(join(packet, "source.json")));
      const request = job + ".local";
      putOnce(
        request,
        JSON.stringify({
          project: id,
          projectRoot,
          workspace: cwd,
          packet,
          sourceDigest,
          work,
          logs,
          evidence,
          trustDigest: trust.pin,
          hostPid: process.pid,
        }),
      );
      let revoked = false;
      const poll = setInterval(() => {
        if (revoked) return;
        try {
          live();
        } catch {
          revoked = true;
          try {
            putOnce(cancel, "revoked");
          } catch {
            /* Publication remains prohibited even if storage is lost. */
          }
        }
      }, 250);
      try {
        live();
        const code = await run(["local", root, ticket, request, path]);
        live();
        check(!revoked && ticketFor(readRequest(root, ticket).key) === ticket, "Windows request revoked");
        const manifest = readFileSync(join(evidence, "receipt.json"));
        const result = JSON.parse(manifest.toString());
        check(result.state === "measured" ? [0, 2].includes(code) : code === 1, "Windows outcome mismatch");
        live();
        importEvidence(root, ticket, evidence, digest(manifest));
      } finally {
        clearInterval(poll);
      }
    });
  }
  return out;
}
