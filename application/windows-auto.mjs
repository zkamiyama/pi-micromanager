/** The host owns the executable and every path. An opted-in project can run
 * arbitrary code through its build, but cannot select another project or tool. */
import {requireDeadline,serveFence} from "./windows-fence.mjs";
import { gpuQueue, gpuProbe } from "./gpu-admission.mjs";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  inbox,
  digest,
  importEvidence,
  putOnce,
  readRequest,
  stageCProfile, historicalPixel, provedStageRefusal, stageRefusalReason,
  ticketFor,
} from "../dist/security/windows-broker.js";
import { loadWindowsTrust, bindTrust } from "./windows-trust.mjs";
import { check, cpuPinDifferences } from "./windows-source.mjs";

function run(args, current) {
  const cli = fileURLToPath(new URL("./windows-worker.mjs", import.meta.url));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], {
      stdio: current ? ["ignore","ignore","ignore","pipe"] : "ignore",
      env: { PATH: "/usr/bin:/bin", WSL_INTEROP: process.env.WSL_INTEROP },
    });
    if(current)serveFence(child.stdio[3],current);
    child.once("error", reject);
    child.once("close", (code, signal) =>
      signal ? reject(Error("Interrupted Windows operation; reconcile before retry")) : resolve(code),
    );
  });
}

// Wait before reserving a job or invoking any Windows code. A rejected job
// releases the queue but never retries itself. The OS lock remains mandatory.
export function windowsQueue() {
  let active = false;
  const waiting = [];
  function pump() {
    if (active || !waiting.length) return;
    const entry = waiting.shift();
    clearInterval(entry.poll);
    active = true;
    Promise.resolve().then(() => {
      entry.current();
      return entry.job();
    }).then(entry.resolve, entry.reject).finally(() => {
      active = false;
      pump();
    });
  }
  return (current, job) => new Promise((resolve, reject) => {
    current();
    check(waiting.length < 32, "Windows queue at capacity");
    const entry = {current, job, resolve, reject};
    // The safety ledger's original deadline still applies while waiting.
    entry.poll = setInterval(() => {
      try { current(); } catch (error) {
        clearInterval(entry.poll);
        const index = waiting.indexOf(entry);
        if (index >= 0) waiting.splice(index, 1);
        reject(error);
      }
    }, 500);
    waiting.push(entry);
    pump();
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
    const enqueue = windowsQueue();
    const wait = gpuQueue(enqueue);
    const execute = async input => {
      const {root,ticket,assertCurrent}=input;
      assertCurrent();
      const {key}=readRequest(root,ticket);
      if(id==="aspirin3d")requireDeadline(input.deadline);
      const job=()=>executeOne(input);
      if(id!=="aspirin3d" || key.profile===stageCProfile || existsSync(join(root,ticket,"receipt")))
        return enqueue(assertCurrent,job);
      check(key.projectId===digest(projectRoot).slice(0,16) && key.orchestraWorkspaceId==="main" &&
        !existsSync(join(root,ticket+".job")), "Invalid or previously reserved GPU job; reconcile before execution");
      const trust=bindTrust(path,key,id);
      check(trust.pin===initial.pin,"Windows trust changed");
      const current=()=>{assertCurrent();trust.assertCurrent();};
      return wait(current,gpuProbe(trust.profile.repo,true),job);
    };
    const executeOne = async ({ root, cwd, ticket, assertCurrent, deadline }) => {
      const { key } = readRequest(root, ticket);
      check(
        key.projectId === digest(projectRoot).slice(0, 16) && key.orchestraWorkspaceId === "main",
        "Windows project binding changed",
      );
      check(key.profile !== stageCProfile || id === "aspirin3d", "Wrong Stage C project");
      const trust = bindTrust(path, key, id);
      check(initial.pin === trust.pin, "Restart after Windows trust changes");
      const live = () => {
        if(id==="aspirin3d")requireDeadline(deadline);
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
      const staged = await run(["stage", root, ticket, job]);
      if (staged === 3) {
        recordStageRefusal(root, ticket, evidence, live);
        return;
      }
      check(staged === 0, "Source transfer failed; reconcile Windows job");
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
          ...(id==="aspirin3d" && {deadline}),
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
            /* The independent challenge channel refuses every subsequent admission. */
          }
        }
      }, 250);
      try {
        live();
        const code = await run(["local", root, ticket, request, path], id==="aspirin3d" ? ()=>{
          check(!revoked, "Windows Run revoked");
          live();
        } : undefined);
        live();
        check(!revoked && ticketFor(readRequest(root, ticket).key) === ticket, "Windows request revoked");
        check(existsSync(join(root,ticket+".claimed")),
          existsSync(join(root,ticket+".busy")) ? "Windows lane busy before claim. No execution; keep reservation for review." :
            "Windows job not claimed. Check local admission; never replay the reservation.");
        check(existsSync(join(evidence, "receipt.json")), "Claimed Windows job has no receipt; reconcile before further execution");
        const manifest = readFileSync(join(evidence, "receipt.json"));
        const result = JSON.parse(manifest.toString());
        const measured = key.profile === stageCProfile ? code === 0 : [0, 2].includes(code);
        check(result.state === "measured" ? measured : code === 1, "Windows outcome mismatch");
        if (key.profile === stageCProfile && result.state === "measured") {
          const info = JSON.parse(readFileSync(join(evidence, "build.json"), "utf8"));
          check(info.sourceDigest === sourceDigest && digest(readFileSync(join(packet, "source.json"))) === sourceDigest &&
            digest(readFileSync(join(logs, "build.txt"))) === info.fullBuildLog, "Stage C source or log changed");
        }
        live();
        importEvidence(root, ticket, evidence, digest(manifest));
      } finally {
        clearInterval(poll);
      }
    };
    // Only a standing code-trust binding, never an offline allowlist or YOLO.
    if (id === "aspirin3d") {
      Object.defineProperty(execute, "stageC", { value: true });
      Object.defineProperty(execute, "verificationReady", { value(source) {
        return source===initial.profile.repo && loadWindowsTrust(path,id).pin===initial.pin;
      }});
      Object.defineProperty(execute, "verificationTrust", { value(key) {
        const trust=bindTrust(path,key,id);
        check(key.projectId===digest(projectRoot).slice(0,16) && trust.pin===initial.pin,"Windows scope changed");
        return trust.pin;
      }});
      Object.defineProperty(execute, "stageCRefusal", { value(root,key,run,cwd) {
        check(key.profile === stageCProfile && key.projectId === digest(projectRoot).slice(0,16), "Wrong CPU scope");
        const trust=bindTrust(path,key,id);
        check(trust.pin===initial.pin,"Windows trust changed");
        const {repo}=trust.profile;
        if (!provedStageRefusal(root,key,run,cwd,repo)) return;
        const names=cpuPinDifferences(repo,key.sha);
        trust.assertCurrent();
        return names.length ? names : undefined;
      } });
      // Private installation proof, not a DAG field or an input tool.
      if (process.env.MM_STAGE_C_REFERENCE_REVIEW !== undefined) {
        const match = /^([1-9]\d{0,9}):([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}):([a-f0-9]{64}):([a-f0-9]{64})$/.exec(process.env.MM_STAGE_C_REFERENCE_REVIEW);
        check(match, "Invalid Stage C reference review");
        Object.defineProperty(execute, "stageCHistory", { value(root,key,run) {
          check(key.projectId===digest(projectRoot).slice(0,16) && key.generation===Number(match[1]), "Wrong historical producer");
          const trust=bindTrust(path,key,id);
          check(initial.pin===trust.pin,"Windows trust changed");
          const fact=historicalPixel(root,key,run,trust.pin);
          trust.assertCurrent();
          return fact;
        }});
        Object.defineProperty(execute, "stageCReview", {value: Object.freeze({generation:Number(match[1]),id:match[2],scope:match[3],pin:match[4]})});
      }
      const notice = /^([a-f0-9-]{36}):([a-f0-9]{64})$/.exec(process.env.MM_STAGE_C_NOTICE ?? "");
      if (notice) {
        Object.defineProperty(execute, "stageCNotice", { value: Object.freeze({
          id: notice[1], pin: notice[2],
          check(key) {
            check(key.profile === stageCProfile && key.orchestraWorkspaceId === "main" &&
              key.projectId === digest(projectRoot).slice(0, 16), "Notice binding changed");
            check(initial.pin === bindTrust(path, key, id).pin, "Windows trust changed");
          },
        }) });
      }
    }
    out.set(id, execute);
  }
  return out;
}

// A nonzero process exit alone does not prove that a refusal was deliberate.
export function recordStageRefusal(root, ticket, evidence, live) {
  live();
  const { key } = readRequest(root, ticket);
  check(
    readFileSync(join(inbox(root), ticket + ".refused"), "utf8") === ticket &&
      !existsSync(join(root, ticket + ".claimed")),
    "Unproved stage refusal",
  );
  const bound = { ticket, sha: key.sha, profile: key.profile, state: "failed" };
  const data = Buffer.from(
    JSON.stringify({
      ...bound,
      stage: "stage",
      failure:
        stageRefusalReason,
    }),
  );
  const receipt = Buffer.from(
    JSON.stringify({
      ...bound,
      files: [{ name: "outcome.json", bytes: data.length, sha256: digest(data) }],
    }),
  );
  mkdirSync(evidence);
  writeFileSync(join(evidence, "outcome.json"), data, { flag: "wx" });
  writeFileSync(join(evidence, "receipt.json"), receipt, { flag: "wx" });
  live();
  importEvidence(root, ticket, evidence, digest(receipt));
}
