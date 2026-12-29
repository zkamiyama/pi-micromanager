// One reviewed profile; no argv, script paths, cwd or environment from a Run.
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  closeSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { failedTrial, watchdogFailure } from "./windows-failure.mjs";
import { isDeepStrictEqual as equal } from "node:util";
import { inspectShaders } from "./windows-inspect.mjs";
import { dirname, join } from "node:path";
import { check, copyPacket, livePair, stagedDriver, verifyHarness } from "./windows-source.mjs";
import { digest, parseReceipt, ticketFor, windowsProfile } from "../dist/security/windows-broker.js";

const controlHash = "489d084fb0e15f7eaed207e14177a0967c1d64519a692eb1eadc1c489ee8158d";
const imageHash = "c5680952b350ff4d58c3596655c82e9506f0f054f5afdd166adb7b1d60e047f2";
export const compiler =
  "/mnt/c/Program Files/Microsoft Visual Studio/2022/Community/VC/Tools/Llvm/x64/bin/clang-cl.exe";
export const win = (path) => {
  check(/^\/mnt\/[a-z]\//.test(path) && realpathSync(path) === path, "Expected canonical Windows drive path");
  const result = execFileSync("/usr/bin/wslpath", ["-w", path], { encoding: "utf8", timeout: 5000 }).trim();
  check(/^[A-Z]:\\/i.test(result) && !/[\r\n"]/.test(result), "Not a local Windows path");
  return result;
};
const hashFile = (name) => digest(readFileSync(name));
const json = (path) => JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
const save = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2), { flag: "wx" });
// Only the settings parser normalizes drive separators. The measured link
// contains the SHA-256 of CMakeCache.txt as written by CMake, not of that view.
export function cacheIdentity(bytes) {
  return { text: bytes.toString("utf8").replaceAll("\\", "/"), sha256: digest(bytes) };
}
export function validateAudit(report, pairs, build, facts) {
  const { harness } = build.closure;
  const driver = harness["scripts/hyb_compare.mjs"];
  check(livePair(driver, harness["scripts/hyb_trial.ps1"]), "Unknown HYB pair");
  if (driver !== stagedDriver) {
    check(equal(report, pairs), "Legacy raw trial replay failed");
    return;
  }
  // Do not trim the expanded report down to just deltas. Compare all fields
  // to the independent pair, build, live monitors and per-role SDK outputs.
  check(
    pairs.deltas.length === 9 &&
      facts.modules.length === 9 &&
      facts.memory.off.length === 18 &&
      facts.memory.on.length === 18 &&
      equal(report, { ...pairs, build, ...facts, executedPaths: "unknown", semanticEquivalence: "unverified" }),
    "Independent raw trial replay failed",
  );
}
// A Windows Stopwatch tick is 100 ns. Do not subtract binary fractions of
// seconds: e.g. 0.7 - 0.2 rounds just below the forbidden 500 ms boundary.
function ticks(seconds) {
  const t = Math.round(seconds * 1e7);
  check(Number.isSafeInteger(t) && t / 1e7 === seconds, "Invalid HYB clock");
  return t;
}
export function validateMonitor(m, row) {
  check(
    m.exitCode === 0 &&
      m.pid === row.pid &&
      Number.isSafeInteger(m.pid) &&
      m.pid > 0 &&
      m.seconds === row.seconds &&
      Array.isArray(m.samples) &&
      m.samples.length &&
      /^--scene "[^"]+" --mode 2 --frames 1 --width 64 --height 64 --output "[^"]+"$/.test(m.arguments),
    "Invalid HYB monitor",
  );
  let time = 0;
  for (const { privateBytes, freeBytes, seconds } of m.samples) {
    check(
      Number.isSafeInteger(privateBytes) &&
        privateBytes > 0 &&
        privateBytes < 14 * 2 ** 30 &&
        Number.isSafeInteger(freeBytes) &&
        freeBytes > 12 * 2 ** 30 &&
        Number.isFinite(seconds) &&
        ticks(seconds) > time &&
        ticks(seconds) - time < 5_000_000,
      "Unsafe HYB sample",
    );
    time = ticks(seconds);
  }
  check(
    Number.isFinite(m.seconds) && ticks(m.seconds) >= time && ticks(m.seconds) - time < 5_000_000 && m.seconds < 600,
    "Incomplete HYB monitoring",
  );
}
export function validateShadow(source, build) {
  const files = {};
  for (const name of ["renderer_rasterizer.cpp", "raster_shader_cache.hpp"]) {
    const relative = join("vk_gltf_renderer", "src", name);
    const hash = hashFile(join(source, "patches", relative));
    check(hashFile(join(build, "overlays", relative)) === hash, "Patch shadow mismatch: " + name);
    files[name] = hash;
  }
  return files;
}
export function validateLive(trace,monitor,row){
  check(trace.pid===row.pid && trace.seconds===row.seconds && trace.samples.length===monitor.samples.length &&
    trace.lastTicks/1e7===trace.samples.at(-1)?.seconds && trace.samples.every((v,i)=>{
      const s=monitor.samples[i];
      return s.seconds===v.seconds&&s.privateBytes===v.privateBytes&&s.freeBytes===v.freeBytes;
    }),"Live HYB trace mismatch");
}
function inspectTrials(flag, dir, build, collect, local, memory) {
  const result = json(join(dir, "result.json"));
  check(result.rows.length === 18 && result.layerHash === build.layer, "Incomplete HYB run");
  const seen = new Set();
  for (const row of result.rows) {
    const { series, run, side, phase } = row;
    const name = `${side}-${series}/${phase}`;
    check(
      ["control", "candidate"].includes(side) &&
        ["a", "b", "c"].includes(series) &&
        Number.isInteger(run) &&
        ["Cold", "Warm1", "Warm2"][run] === phase &&
        !seen.has(name),
      "Invalid series",
    );
    seen.add(name);
    const file = (f) => join(dir, name, f);
    const monitor = json(file("monitor.json"));
    validateMonitor(monitor, row);
    memory.push({
      series, side, phase, run, pid: monitor.pid,
      peakPrivateBytes: Math.max(...monitor.samples.map((s) => s.privateBytes)),
      minimumFreeBytes: Math.min(...monitor.samples.map((s) => s.freeBytes)),
    });
    if(local){
      check(hashFile(file("live.json"))===row.liveHash && !existsSync(file("monitor-failure.json")),"Missing live HYB proof");
      validateLive(json(file("live.json")),monitor,row);
      collect(`${flag}/${name}/live.json`,file("live.json"));
    }
    const request = json(file("request.json"));
    const traced = side === "candidate" && flag === "on";
    check(
      request.scg0 === traced &&
        Boolean(row.metrics) === traced &&
        request.flags.mode === 2 &&
        request.layerHash === build.layer &&
        request.binary === row.binary &&
        row.binary === (side === "candidate" ? build.binary : controlHash) &&
        (side === "control" || row.build.source === build.source) &&
        row.image === imageHash &&
        hashFile(file("image.png")) === imageHash &&
        hashFile(file("request.json")) === row.requestHash &&
        hashFile(file("monitor.json")) === row.monitorHash &&
        digest(row.route) === row.routeHash &&
        digest(["out", "err"].map((x) => readFileSync(file(x + ".txt"), "utf8")).join("\n")) === row.logHash,
      "Trial identity mismatch",
    );
    for (const f of ["monitor.json", "request.json", "image.png", "out.txt", "err.txt"])
      collect(`${flag}/${name}/${f}`, file(f));
  }
  if(local)collect(`${flag}/trials.json`,join(dir,"trials.json"));
  collect(`${flag}/result.json`, join(dir, "result.json"));
  return result.summary.candidate;
}

export function runHyb(options, key, assertLive, local = false, beforeSeries) {
  check(key.profile === windowsProfile, "HYB profile required");
  const { work, evidence, logs, packet, sourceDigest, control, materialX, prefix, node22 } = options;
  for (const root of [work, evidence, logs]) {
    win(dirname(root));
    mkdirSync(root);
    win(root);
  }
  const src = join(work, "s"),
    build = join(work, "b");
  const files = [];
  function collect(name, path) {
    const dest = join(evidence, name);
    if (path !== dest) {
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(path, dest, 1);
    }
    const bytes = lstatSync(dest).size;
    check(bytes <= 16 * 1024 * 1024, "Oversize evidence file");
    files.push({ name, bytes, sha256: hashFile(dest) });
  }
  function record(name, value) {
    const file = join(evidence, name);
    save(file, value);
    collect(name, file);
  }
  let stage = "preflight",
    linked,
    failure;
  const outcome = {
    ticket: ticketFor(key),
    sha: key.sha,
    profile: key.profile,
    state: "failed",
    targetMet: false,
  };
  try {
    check(hashFile(join(control, "render_cli.exe")) === controlHash, "Wrong control");
    win("/mnt/c/Program Files/PowerShell/7/pwsh.exe");
    const cc = win(compiler);
    const env = {
      PATH: "/usr/bin:/bin:/mnt/c/Program Files/PowerShell/7",
      WSL_INTEROP: process.env.WSL_INTEROP,
      WSLENV: "CC:CXX:A3D_SCG0",
      CC: cc,
      CXX: cc,
    };
    for (const path of [materialX, prefix, node22, control]) win(path);
    check(
      /^v22\./.test(execFileSync(node22, ["--version"], { encoding: "utf8", cwd: work, env, timeout: 5000 })),
      "Windows Node 22 required",
    );
    stage = "export";
    const closure = copyPacket(packet, sourceDigest, key, src, local);
    function invoke(label, file, args, timeout, flag) {
      assertLive();
      verifyHarness(src, local, closure.harness);
      const log = openSync(join(logs, label + ".txt"), "wx");
      try {
        if(beforeSeries)assertLive();
        const result = spawnSync(file, args, {
          cwd: file === node22 ? logs : src,
          env: flag === undefined ? env : { ...env, A3D_SCG0: flag },
          stdio: ["ignore", log, log],
          timeout,
          killSignal: "SIGKILL",
        });
        check(
          !result.error && !result.signal && Number.isInteger(result.status),
          "Process outcome uncertain: " + label,
        );
        assertLive();
        return result.status;
      } finally {
        closeSync(log);
      }
    }
    stage = "guarded-build";
    check(
      invoke(
        "build",
        "/bin/bash",
        [
          "scripts/wsl_build.sh",
          "-Target",
          "aspirin3d_headless",
          "-MaterialXRoot",
          materialX,
          "-DependencyPrefix",
          prefix,
          "-BuildDirectory",
          build,
          "-Ninja",
          "-Jobs",
          "8",
          "-FastClangProducer",
        ],
        1800000,
      ) === 0,
      "Guarded build failed",
    );
    stage = "shadow";
    const shadow = validateShadow(src, build);
    const cache = cacheIdentity(readFileSync(join(build, "CMakeCache.txt")));
    for (const [k, v] of Object.entries({
      CMAKE_GENERATOR: "Ninja",
      CMAKE_BUILD_TYPE: "Release",
      CMAKE_CXX_COMPILER: cc,
      CMAKE_HOME_DIRECTORY: win(src),
      ASPIRIN3D_EXTERNALS: win(prefix),
      A3D_MATERIALX_LIBRARY_ROOT: win(materialX),
    })) {
      const lines = cache.text.split(/\r?\n/).filter((line) => line.startsWith(k + ":"));
      check(
        lines.length === 1 && lines[0].split("=").slice(1).join("=") === v.replaceAll("\\", "/"),
        "CMake identity mismatch: " + k,
      );
    }
    const release = join(build, "output", "_bin", "Release");
    const receipt = {
      source: key.sha,
      binary: hashFile(join(release, "render_cli.exe")),
      toolchain: "clang-cl/Ninja/Release",
    };
    save(join(release, "hyb-build.json"), receipt);
    linked = {
      ...receipt,
      layer: hashFile(join(release, "hyb_evidence.dll")),
      shadow,
      closure,
      cache: cache.sha256,
      compiler: hashFile(compiler),
      node22: hashFile(node22),
      control: controlHash,
      log: hashFile(join(logs, "build.txt")),
    };
    record("build.json", linked);
    const summaries = {}, memory = { off: [], on: [] };
    for (const flag of ["off", "on"]) {
      if (beforeSeries) {
        stage = "gpu-admission-" + flag;
        beforeSeries();
      }
      stage = "hyb-" + flag;
      const out = join(work, flag);
      const code = invoke(
        flag,
        node22,
        [win(join(src, "scripts/hyb_compare.mjs")), win(control), win(release), win(work) + "\\" + flag],
        12000000,
        flag === "off" ? "0" : "1",
      );
      // The pinned harness writes result.json BEFORE returning 1 for a missed
      // performance target. A missing result or any other failure is fatal.
      summaries[flag] = inspectTrials(flag, out, linked, collect, local, memory[flag]);
      check(code === (summaries[flag].targetMet ? 0 : 1), "HYB exit mismatch");
    }
    stage = "pair";
    check(
      invoke(
        "pair",
        node22,
        [
          win(join(src, "scripts/scg_pair.mjs")),
          ...["off", "on"].map((f) => win(join(work, f, "result.json"))),
        ],
        60000,
      ) === 0,
      "SCG pair failed",
    );
    const pairs = json(join(logs, "pair.txt"));
    check(pairs.deltas.length === 9, "Missing on/off pairs");
    record("pair.json", pairs);
    if (local) {
      stage = "audit";
      const staged = closure.harness["scripts/hyb_compare.mjs"] === stagedDriver;
      const args = [win(join(src, "scripts/scg_audit.mjs")), key.sha, win(join(evidence, "build.json")),
        win(join(work, "off")), win(join(work, "on"))];
      check(invoke("audit", node22, args, 120000) === 0, "Independent raw trial replay failed");
      const report = json(join(logs, "audit.txt"));
      const identity = staged ? {
        source: linked.source, binary: linked.binary, layer: linked.layer,
        manifestSha256: hashFile(join(release, "scg-build.json")),
        resultSha256: hashFile(join(evidence, "on/result.json")),
      } : undefined;
      if (!staged) validateAudit(report, pairs, linked);
      stage = "spirv";
      const modules = inspectShaders({win, work, src, build, linked, release, invoke, node22, collect, record, identity});
      if (staged) {
        stage = "audit";
        validateAudit(report, pairs, linked, {
          identity, modules, memory, offResultSha256: hashFile(join(evidence, "off/result.json")),
        });
      }
      record("audit.json", report);
      verifyHarness(src, local, closure.harness);
    }
    assertLive();
    outcome.state = "measured";
    outcome.targetMet = summaries.off.targetMet === true && summaries.on.targetMet === true;
  } catch (error) {
    failure = error;
    // Never return the arbitrary stderr of project code as a trusted diagnosis.
    const flag = stage === "hyb-off" ? "off" : stage === "hyb-on" ? "on" : null;
    let reason = "stage failed";
    if (flag) {
      const log = join(logs, flag + ".txt");
      if (existsSync(log) && lstatSync(log).isFile() && lstatSync(log).size < 1048576) {
        const text = readFileSync(log, "utf8");
        const progress = watchdogFailure(text);
        if (progress) {
          outcome.watchdog = progress;
          if (local && linked && progress.stage === "exit") {
            try {
              outcome.renderer = failedTrial(join(work, flag), progress, linked, flag);
            } catch {
              outcome.diagnostic = "Failed trial details unavailable or inconsistent";
            }
          }
        }
        for (const label of [
          "Renderer failed",
          "Monitor heartbeat lost",
          "Late heartbeat",
          "Stale sample", "Stale exit", "Unmonitored exit", "Wrong PID or monitoring gap",
          "Invalid monitor protocol", "Live monitor mismatch", "missing or ambiguous scalarBlockLayout enablement",
          "Monitor disconnected",
          "Monitoring interrupted",
          "Resource guard tripped",
          "Unexpected mode",
          "Insufficient RAM",
          "Worker timeout",
        ])
          if (text.includes(label)) {
            reason = label;
            break;
          }
      }
    }
    outcome.failure = reason;
  }
  record("outcome.json", { ...outcome, stage });
  const manifest = {
    ticket: outcome.ticket,
    sha: key.sha,
    profile: key.profile,
    state: outcome.state,
    files,
  };
  parseReceipt(Buffer.from(JSON.stringify(manifest)), key);
  save(join(evidence, "receipt.json"), manifest);
  console.log({ ...outcome, stage, receipt: hashFile(join(evidence, "receipt.json")) });
  if (failure) throw failure;
  return outcome.targetMet;
}
