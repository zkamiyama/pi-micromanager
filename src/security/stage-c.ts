import { createHash } from "node:crypto";
import type { Receipt } from "./windows-broker.js";

// Authenticode verified on both Microsoft-distributed tools before pinning.
export const stableTools = Object.freeze({
  version: "3.31.6-msvc6",
  cmake: "b540efece9172930877dff0c9fedda7a69b0dd82446e0e8bba13372aac6c8ac8",
  ctest: "1fe268c79c868a70e6d725ee8f1ad46ec8e21dc3915a74cff8d4d049bf79a0f0",
});
export const stageCEntryPins = Object.freeze({
  "scripts/wsl_build.sh": "6903e984c1fd72e150b36ff1483a06f303c4a874f032bfbc437e3ac98795056d",
  "scripts/build_devapp_guarded.ps1": "2abc88561e34d94f83ae9ceb22a4865dc9a340a33370f457c0071feb0ee49d55",
});
// These test programs are read-only inputs, not targets for a new regression.
// Keep the pre-RED conflict check and the staging authority in sync.
export const stageCTestPins = Object.freeze({
  "tests/stage_c_pixel_layout_contract.cpp": "9976cab61895377ffdb34a6629bbc05724b9db8f91cfc8af6df443a2c6aee544",
  "tests/engine_lifecycle_test_adapter.cpp": "05b248d1bac3b1eb269477cc4a29f951bd6680cb13625add21b8003641a6500e",
  "tests/engine_lifecycle_fake_backend.cpp": "be25aed3d6377d7d4399ebfe159c80791c18b61be1f886bbd0533d0c0d74ebe4",
});
export const pixelTest = "stage_c_pixel_layout_contract";
const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const norm = (value: string) => value.replaceAll("\\", "/");
function check(condition: unknown, why: string): asserts condition {
  if (!condition) throw Error("Invalid Stage C " + why);
}

// A regex on its own is insufficient: fixtures can add more test programs.
export function checkCpuPlan(raw: Buffer, build: string) {
  const plan = JSON.parse(raw.toString("utf8"));
  check(plan.kind === "ctestInfo" && plan.version?.major === 1 && Array.isArray(plan.tests) &&
    plan.tests.length === 1, "test selection");
  const test = plan.tests[0];
  check(test.config === "Release" && test.name === pixelTest && Array.isArray(test.command) && test.command.length === 1 &&
    norm(test.command[0]) === norm(build) + "/output/_bin/Release/" + pixelTest + ".exe", "test command");
  check(Array.isArray(test.properties) && test.properties.length === 1 &&
    test.properties[0].name === "WORKING_DIRECTORY" && norm(test.properties[0].value) === norm(build),
    "test properties");
}

export function checkCpuLog(raw: Buffer, build: string) {
  const lines = raw.toString("utf8").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  // CTest 3.31 emits this preamble for --test-dir. Only the selected directory is admissible.
  if (lines.length === 6 && norm(lines[0]!) === "Internal ctest changing into directory: " + norm(build)) lines.shift();
  check(lines.length === 5 && norm(lines[0]!) === "Test project " + norm(build), "CTest project");
  const start = /^Start (\d+): stage_c_pixel_layout_contract$/.exec(lines[1]!);
  const pass = /^1\/1 Test\s+#(\d+): stage_c_pixel_layout_contract\s*\.+\s*Passed\s+\d+\.\d+ sec$/.exec(lines[2]!);
  check(start && pass && start[1] === pass[1] &&
    lines[3] === "100% tests passed, 0 tests failed out of 1" &&
    /^Total Test time \(real\)\s*=\s*\d+\.\d+ sec$/.test(lines[4]!), "1/1 CPU result");
}

export function checkGuardLog(raw: Buffer, build: string) {
  const guard = raw.toString("utf8").split(/\r?\n/).filter(line => line.startsWith("[Guardrail]"));
  check(guard.length === 5 && guard[0]!.startsWith("[Guardrail] Configure argv: ") &&
    guard[1]!.startsWith("[Guardrail] Verify patch mirrors ") &&
    guard[2] === "[Guardrail] Patch mirrors are synchronized" &&
    guard[3]!.startsWith("[Guardrail] Build argv: ") &&
    guard[4] === "[Guardrail] OK: aspirin3d_stage_c_skeleton build finished", "guard markers");
  const flags = JSON.parse(guard[0]!.slice("[Guardrail] Configure argv: ".length));
  check(Array.isArray(flags) && flags[2] === "-B" && flags[3] === build &&
    flags.includes("-DASPIRIN3D_BUILD_STAGE_C_CONTRACT_TESTS=ON") &&
    flags.includes("-DASPIRIN3D_BUILD_CABI_LIFECYCLE_TESTS=ON"), "guard configure");
  const args = JSON.parse(guard[3]!.slice("[Guardrail] Build argv: ".length));
  check(JSON.stringify(args) === JSON.stringify(["--build", build, "--config", "Release", "--target",
    "aspirin3d_stage_c_skeleton", "--parallel", "8"]), "guard target");
}

// Re-open all evidence before publication and on read, not merely the summary.
export function checkStageCEvidence(r: Receipt, load: (index: number) => Buffer) {
  const files = new Map(r.files.map((f, index) => {
    const bytes = load(index);
    check(bytes.length === f.bytes && sha(bytes) === f.sha256, "saved file digest");
    return [f.name, bytes];
  }));
  const out = JSON.parse(files.get("outcome.json")!.toString());
  check(out.ticket === r.ticket && out.sha === r.sha && out.profile === r.profile && out.state === r.state,
    "outcome identity");
  if (r.state === "failed") {
    check(out.targetMet !== true, "failed result");
    return;
  }
  const info = JSON.parse(files.get("build.json")!.toString());
  check(out.targetMet === true && out.stage === "ctest" && out.test === pixelTest && out.buildExit === 0 && out.ctestExit === 0 &&
    out.planExit === 0 && info.source === r.sha && info.ticket === r.ticket && info.profile === r.profile &&
    info.toolchain === "clang-cl/Ninja/Release" && typeof info.build === "string" && /^[A-Z]:\\/i.test(info.build) &&
    out.buildHash === sha(files.get("build.json")!) && out.binary === info.binary &&
    info.cmake === stableTools.cmake && info.ctest === stableTools.ctest && info.cmakeVersion === stableTools.version &&
    info.platform?.target === "Windows x64 /arch:AVX2" && info.platform.materialX === "1.39.5" &&
    info.platform.openUSD === "26.08" && ["lock", "manifest", "mxHeader", "usdHeader", "ninja"].every(
      k => typeof info.platform[k] === "string" && /^[a-f0-9]{64}$/.test(info.platform[k])) &&
    Number.isSafeInteger(info.patchCount) && info.patchCount > 0 &&
    [info.compiler, info.binary, info.ctest, info.cache, info.sourceDigest, info.shadow, info.fullBuildLog].every(
      (h) => typeof h === "string" && /^[a-f0-9]{64}$/.test(h)), "build binding");
  for (const name of ["build.txt", "plan.json", "ctest.txt"])
    check(info.logs?.[name] === sha(files.get(name)!), "log binding");
  checkGuardLog(files.get("build.txt")!, info.build);
  checkCpuPlan(files.get("plan.json")!, info.build);
  checkCpuLog(files.get("ctest.txt")!, info.build);
}
