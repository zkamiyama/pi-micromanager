// Trusted local job, not an operator command or a renderer smoke test.
import { spawnSync } from "node:child_process";
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { check, copyPacket, verifyHarness } from "./windows-source.mjs";
import { cacheIdentity, compiler, win } from "./windows-hyb.mjs";
import { digest, parseReceipt, stageCProfile, ticketFor } from "../dist/security/windows-broker.js";
import { checkCpuLog, checkCpuPlan, checkGuardLog, checkStageCEvidence, pixelTest } from "../dist/security/stage-c.js";

const ctest = "/mnt/c/Program Files/CMake/bin/ctest.exe";
function read(file, max = 16 * 1024 * 1024) {
  const st = lstatSync(file);
  check(st.isFile() && st.size > 0 && st.size <= max && realpathSync(file) === file, "Invalid Stage C input");
  return readFileSync(file);
}
const hash = (file) => digest(read(file, 512 * 1024 * 1024));
export function runStageC(options, key, live) {
  check(key.profile === stageCProfile && options.project === "aspirin3d", "Wrong Stage C profile");
  live();
  const { work, evidence, logs, packet, sourceDigest, materialX, prefix } = options;
  for (const root of [work, evidence, logs]) {
    win(dirname(root));
    mkdirSync(root);
    win(root);
  }
  const src = join(work, "s"), build = join(work, "b");
  const scope = { ticket: ticketFor(key), profile: key.profile, sha: key.sha };
  const out = { ...scope, state: "failed", test: pixelTest, targetMet: false, stage: "export" };
  const files = [];
  function record(name, data) {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data));
    writeFileSync(join(evidence, name), bytes, { flag: "wx" });
    files.push({ name, bytes: bytes.length, sha256: digest(bytes) });
  }
  let failure;
  try {
    const closure = copyPacket(packet, sourceDigest, key, src, true);
    const checkSource = () => {
      live();
      verifyHarness(src, true, closure.harness, stageCProfile);
    };
    const cc = win(compiler), runner = win(ctest);
    win("/mnt/c/Program Files/PowerShell/7/pwsh.exe");
    const env = {
      PATH: "/usr/bin:/bin:/mnt/c/Program Files/PowerShell/7", WSL_INTEROP: process.env.WSL_INTEROP,
      WSLENV: "CC:CXX", CC: cc, CXX: cc,
    };
    function invoke(stage, executable, args, timeout) {
      out.stage = stage;
      checkSource();
      const path = join(logs, stage + ".txt");
      const fd = openSync(path, "wx");
      try {
        const result = spawnSync(executable, args, {
          cwd: src, env, stdio: ["ignore", fd, fd], timeout, killSignal: "SIGKILL",
        });
        check(!result.signal && !result.error && Number.isInteger(result.status), "Uncertain Stage C process");
        out[stage + "Exit"] = result.status;
        check(result.status === 0, "Stage C operation failed");
      } finally {
        closeSync(fd);
      }
      checkSource();
      return read(path);
    }
    const log = invoke("build", "/bin/bash", ["scripts/wsl_build.sh", "-Target", "aspirin3d_stage_c_skeleton",
      "-StageCContract", "-MaterialXRoot", materialX, "-DependencyPrefix", prefix, "-BuildDirectory", build,
      "-Ninja", "-Jobs", "8"], 1800000);
    const dir = win(build);
    checkGuardLog(log, dir);
    const cache = cacheIdentity(read(join(build, "CMakeCache.txt")));
    for (const [k, v] of Object.entries({
      CMAKE_GENERATOR: "Ninja", CMAKE_BUILD_TYPE: "Release", CMAKE_CXX_COMPILER: cc,
      CMAKE_HOME_DIRECTORY: win(src), CMAKE_CTEST_COMMAND: runner, ASPIRIN3D_EXTERNALS: win(prefix),
      A3D_MATERIALX_LIBRARY_ROOT: win(materialX), ASPIRIN3D_BUILD_STAGE_C_CONTRACT_TESTS: "ON",
      ASPIRIN3D_BUILD_CABI_LIFECYCLE_TESTS: "ON",
    })) {
      const rows = cache.text.split(/\r?\n/).filter((s) => s.startsWith(k + ":"));
      check(rows.length === 1 && rows[0].split("=").slice(1).join("=") === v.replaceAll("\\", "/"),
        "Stage C cache mismatch: " + k);
    }
    const patches = JSON.parse(read(join(packet, "source.json")).toString()).files
      .filter(({ name }) => name.startsWith("patches/"));
    check(patches.length > 0 && hash(join(packet, "source.json")) === sourceDigest, "Missing patch proof");
    for (const { name, sha256 } of patches) {
      const base = name.startsWith("patches/nvpro_core2/") ? join(src, "third_party") : join(build, "overlays");
      check(hash(join(src, name)) === sha256 && hash(join(base, name.slice(8))) === sha256,
        "Stage C patch mismatch");
    }
    const executable = join(build, "output", "_bin", "Release", pixelTest + ".exe");
    const binary = hash(executable), testRunner = hash(ctest);
    const filter = ["--test-dir", dir, "-C", "Release", "--no-tests=error", "-R", "^" + pixelTest + "$", "-FA", ".*"];
    const plan = invoke("plan", ctest, [...filter, "--show-only=json-v1"], 30000);
    checkCpuPlan(plan, dir);
    check(hash(executable) === binary && hash(ctest) === testRunner, "Stage C test changed");
    const result = invoke("ctest", ctest, [...filter, "--output-on-failure", "--timeout", "60"], 90000);
    checkCpuLog(result, dir);
    check(hash(executable) === binary && hash(ctest) === testRunner, "Stage C test changed");
    // Retain the complete build log locally; avoid forwarding arbitrary compiler diagnostics.
    const guard = Buffer.from(log.toString().split(/\r?\n/).filter(l => l.startsWith("[Guardrail]")).join("\n"));
    const proof = { "build.txt": guard, "plan.json": plan, "ctest.txt": result };
    const info = { ...scope, source: key.sha, build: dir, sourceDigest, binary, compiler: hash(compiler),
      toolchain: "clang-cl/Ninja/Release", ctest: testRunner, cache: cache.sha256,
      shadow: digest(JSON.stringify(patches)), patchCount: patches.length, fullBuildLog: digest(log),
      logs: Object.fromEntries(Object.entries(proof).map(([n, b]) => [n, digest(b)])) };
    for (const [name, data] of Object.entries(proof)) record(name, data);
    record("build.json", info);
    Object.assign(out, { state: "measured", targetMet: true, binary, buildHash: files.at(-1).sha256 });
  } catch (error) {
    failure = error;
  }
  live();
  record("outcome.json", out);
  const manifest = Buffer.from(JSON.stringify({ ...scope, state: out.state, files }));
  const receipt = parseReceipt(manifest, key);
  checkStageCEvidence(receipt, i => read(join(evidence, files[i].name)));
  live();
  writeFileSync(join(evidence, "receipt.json"), manifest, { flag: "wx" });
  if (failure) throw failure;
  return out;
}
