// Trusted local job, not an operator command or a renderer smoke test.
import { spawnSync } from "node:child_process";
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { check, copyPacket, verifyHarness } from "./windows-source.mjs";
import { cacheIdentity, compiler, win } from "./windows-hyb.mjs";
import { digest, parseReceipt, stageCProfile, ticketFor } from "../dist/security/windows-broker.js";
import { stableTools, checkCpuLog, checkCpuPlan, checkGuardLog, checkStageCEvidence, pixelTest } from "../dist/security/stage-c.js";

// Match the reviewed x64 developer shell explicitly. The machine-wide PATH
// also contains a signed release candidate; it must never serve this profile.
const vs = "/mnt/c/Program Files/Microsoft Visual Studio/2022/Community";
const cmakeBin = vs + "/Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin";
const cmake = cmakeBin + "/cmake.exe", ctest = cmakeBin + "/ctest.exe";
export function stageCEnvironment(cc) {
  const vc = vs + "/VC/Tools/MSVC/14.44.35207", sdk = "/mnt/c/Program Files (x86)/Windows Kits/10";
  const version = "10.0.26100.0", libs = `${sdk}/Lib/${version}`, headers = `${sdk}/Include/${version}`;
  const path = [cmakeBin, `${vc}/bin/Hostx64/x64`, `${sdk}/bin/${version}/x64`,
    vs + "/Common7/IDE/CommonExtensions/Microsoft/CMake/Ninja", "/mnt/c/Program Files/PowerShell/7",
    "/mnt/c/Windows/System32", "/mnt/c/Windows", "/mnt/c/Windows/System32/Wbem",
    "/mnt/c/Windows/System32/WindowsPowerShell/v1.0", "/mnt/c/Program Files/Git/cmd",
    "/mnt/c/Python312", "/mnt/c/VulkanSDK/1.4.341.1/Bin", "/usr/bin", "/bin"];
  const lib = [vc + "/lib/x64", libs + "/ucrt/x64", libs + "/um/x64"];
  const include = [vc + "/include", ...["ucrt", "um", "shared", "winrt", "cppwinrt"].map(d => headers + "/" + d)];
  const vars = { CC: cc, CXX: cc, VSINSTALLDIR: win(vs) + "\\", VCToolsInstallDir: win(vc) + "\\",
    WindowsSdkDir: win(sdk) + "\\", WindowsSDKVersion: version + "\\",
    VSCMD_ARG_HOST_ARCH: "x64", VSCMD_ARG_TGT_ARCH: "x64" };
  return { ...vars, PATH: path.join(":"), LIB: lib.join(":"), INCLUDE: include.join(":"),
    WSL_INTEROP: process.env.WSL_INTEROP, WSLENV: [...Object.keys(vars), "PATH/lpw", "LIB/lpw", "INCLUDE/lpw"].join(":") };
}
function read(file, max = 16 * 1024 * 1024) {
  const st = lstatSync(file);
  check(st.isFile() && st.size > 0 && st.size <= max && realpathSync(file) === file, "Invalid Stage C input");
  return readFileSync(file);
}
const hash = (file) => digest(read(file, 512 * 1024 * 1024));
// Keep the identity of the actual MaterialX include root separate from the
// prefix manifest. The latter alone is not proof of which SDK was selected.
export function stageCPlatform(src, build, prefix, materialX) {
  const load = name => JSON.parse(read(name).toString().replace(/^\uFEFF/, ""));
  const lock = join(src, "contracts/native_dependencies.lock.json"), manifest = join(prefix, "revision-manifest.json");
  const expected = load(lock).source_identity, installed = load(manifest);
  for (const [name, version] of [["materialx", "1.39.5"], ["openusd", "26.08"]]) {
    check(expected[name].version === version && /^[0-9a-f]{40}$/.test(expected[name].ref) &&
      installed[name].revision === expected[name].ref && installed[name].version.replace(/^v/, "") === version,
      "Stage C SDK manifest mismatch");
  }
  const mx = join(materialX, "include/MaterialXCore/Generated.h"), usd = join(prefix, "usd/include/pxr/pxr.h");
  for (const [file, macros] of [[mx, { MATERIALX_MAJOR_VERSION: 1, MATERIALX_MINOR_VERSION: 39, MATERIALX_BUILD_VERSION: 5 }],
    [usd, { PXR_VERSION: 2608 }]]) {
    const lines = read(file).toString().split(/\r?\n/);
    for (const [name, number] of Object.entries(macros)) {
      const found = lines.filter(line => line.startsWith("#define " + name + " "));
      check(found.length === 1 && found[0].trim() === `#define ${name} ${number}`, "SDK header version");
    }
  }
  const rules = read(join(build, "build.ninja"));
  const prefixRule = `build CMakeFiles\\${pixelTest}.dir\\tests\\${pixelTest}.cpp.obj: `;
  const rule = rules.toString().split(/\r?\n\r?\n/).filter(b => b.startsWith(prefixRule));
  const flags = rule.length === 1 && rule[0].split(/\r?\n/).find(line => line.startsWith("  FLAGS = "));
  check(flags && flags.match(/\/arch:\S+/gi)?.join(" ") === "/arch:AVX2", "Stage C pixel test AVX2 rule");
  const exe = read(join(build, "output/_bin/Release", pixelTest + ".exe"));
  const pe = exe.readUInt32LE(60);
  check(exe.readUInt16LE(0) === 0x5a4d && exe.readUInt32LE(pe) === 0x4550 && exe.readUInt16LE(pe + 4) === 0x8664,
    "Stage C requires a Windows x64 test");
  return { target: "Windows x64 /arch:AVX2", materialX: "1.39.5", openUSD: "26.08",
    lock: hash(lock), manifest: hash(manifest), mxHeader: hash(mx), usdHeader: hash(usd), ninja: digest(rules) };
}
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
    const env = stageCEnvironment(cc);
    const checkTools = () => check(hash(cmake) === stableTools.cmake && hash(ctest) === stableTools.ctest,
      "Expected the reviewed signed stable CMake and CTest pair");
    checkTools();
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
      CMAKE_HOME_DIRECTORY: win(src), CMAKE_COMMAND: win(cmake), CMAKE_CTEST_COMMAND: runner, ASPIRIN3D_EXTERNALS: win(prefix),
      MaterialX_DIR: win(materialX) + "/lib/cmake/MaterialX", pxr_DIR: win(prefix) + "/usd",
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
    checkTools();
    const platform = stageCPlatform(src, build, prefix, materialX);
    const filter = ["--test-dir", dir, "-C", "Release", "--no-tests=error", "-R", "^" + pixelTest + "$", "-FA", ".*"];
    const plan = invoke("plan", ctest, [...filter, "--show-only=json-v1"], 30000);
    checkCpuPlan(plan, dir);
    check(hash(executable) === binary && hash(ctest) === testRunner, "Stage C test changed");
    const result = invoke("ctest", ctest, [...filter, "--output-on-failure", "--timeout", "60"], 90000);
    checkCpuLog(result, dir);
    checkTools();
    check(hash(executable) === binary && hash(ctest) === testRunner, "Stage C test changed");
    // Retain the complete build log locally; avoid forwarding arbitrary compiler diagnostics.
    const guard = Buffer.from(log.toString().split(/\r?\n/).filter(l => l.startsWith("[Guardrail]")).join("\n"));
    const proof = { "build.txt": guard, "plan.json": plan, "ctest.txt": result };
    const info = { ...scope, platform, cmake: stableTools.cmake, cmakeVersion: stableTools.version, source: key.sha, build: dir, sourceDigest, binary, compiler: hash(compiler),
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
