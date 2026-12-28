// Trusted packaging step on WSL. No checkout filters, hooks, attributes, recursive
// clones or ambient files from the writer's workspace. Materialize Git blob bytes.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { gitExecutionEnvironment, assertPassiveRepositoryConfig } from "../dist/security/git-guard.js";
import { digest, stageCProfile, windowsProfile } from "../dist/security/windows-broker.js";

export function check(ok, why) {
  if (!ok) throw Error(why);
}
export const modules = {
  "third_party/nvpro_core2": "71ab4212aa3dd8e3b6cb659ed691b59062dc5f11",
  "third_party/vk_gltf_renderer": "81750f4857ca0540792f456566ba3a95527b5ff0",
};
const extra = {
  "third_party/ImGuizmo/ImGuizmo.cpp": "be876679640d993b99f25a08c246c443dc1a23cc9371456f451387326253fe95",
  "third_party/ImGuizmo/ImGuizmo.h": "ba9e35cd3e1fe816367986644c3864516a2006c8997e5401c4a85460576fbc15",
  "_downloaded_resources/daytime.hdr": "d5de0d41cb41881c089c02b2deeeaf76b98525eaf805d73c707ab14b02ba0a67",
  "_downloaded_resources/std_env.hdr": "c51e74ada91ddddc1a2389c5ad0aadb7e8416b467cc954e8fd01927816e32e1e",
};
const harness = {
  "scripts/hyb_compare.mjs": "4c277e81414626b4a85295772207c99049ea2a38aa9c3998217f5ce7cff9e08e",
  "scripts/hyb_compute.mjs": "862d57db664b65126a0c26fe20768eab52ec8f7b767c1a7167dd55035834bbbe",
  "scripts/hyb_trial.ps1": "3afdeb4d89e89579f7d4c70c65b29996220a0db8c263556e02387459859c5137",
  "scripts/scg0.mjs": "07034779fd79c31c157f3c06b831355fd8845ab68ecc95fd59a73e3936944c47",
  "scripts/scg_pair.mjs": "fd55e64c2b96ea3b5b41a45bd387765bf8309a015d025c914c751636d13d0535",
  "scripts/scg_variant.mjs": "e9472414474e33a8334d7525a0c30a954f63de9e4671e8c7f50c7006c520bd98",
  "scripts/wsl_build.sh": "6903e984c1fd72e150b36ff1483a06f303c4a874f032bfbc437e3ac98795056d",
  "scripts/build_devapp_guarded.ps1": "2abc88561e34d94f83ae9ceb22a4865dc9a340a33370f457c0071feb0ee49d55",
  "tools/hyb_evidence.cpp": "b83deccf6f182deb68ea73075f2d6869e8daf600cb348ae248f0fe01c7c24871",
};
// Even local trust does not change the entry commands, sampler or supervisor.
// Other project code is bound at staging, then rechecked after transfer and build.
const fixed = new Set([
  "scripts/wsl_build.sh",
  "scripts/build_devapp_guarded.ps1",
  "scripts/hyb_trial.ps1",
  "scripts/hyb_compare.mjs",
]);
// A reviewed PID-bound watchdog and an independent live transcript are one
// pair. Git stores the PowerShell blob as LF, even for a CRLF checkout.
const driver = "scripts/hyb_compare.mjs",
  sampler = "scripts/hyb_trial.ps1";
// The staged driver uses the absolute observer DLL and accepts a bounded Start
// marker only from its matching sampler. Neither that nor a PID renews a timer.
export const stagedDriver = "91cb28a013c7ef7aa8d413f720462056d051acde972957ac8f07562a4ec617d7";
const livePairs = new Map([
  [
    "88e59146de8bed4f4b863ad716985377f4b39edf998d3b04e1ad61e9efe14654",
    "022bbb58e2a4b385ca673143526f18c17db66856ea7816e0f453e4ee1c4c302c",
  ],
  [
    "d8e2078758366c250c359a23ca084d97aafb46dd8d3aa1d9b4809eb62424081b",
    "ae82d585bfba8339af0024031f89e4bb052fff3982cf5ce2651cd90f41ab079b",
  ],
  [stagedDriver, "6496fb9ffdc9551c57e810ca5c9af293a719d14d274bdba5235ab979d5b7a31e"],
]);
export function livePair(driverHash, samplerHash) {
  return livePairs.has(driverHash) && livePairs.get(driverHash) === samplerHash;
}
export class UnreviewedHarness extends Error {}
// The CPU contract must not require, run, or relax any HYB sampler pair.
const stageCPins = {
  "scripts/wsl_build.sh": harness["scripts/wsl_build.sh"],
  "scripts/build_devapp_guarded.ps1": harness["scripts/build_devapp_guarded.ps1"],
  "tests/stage_c_pixel_layout_contract.cpp": "9976cab61895377ffdb34a6629bbc05724b9db8f91cfc8af6df443a2c6aee544",
  "tests/engine_lifecycle_test_adapter.cpp": "05b248d1bac3b1eb269477cc4a29f951bd6680cb13625add21b8003641a6500e",
  "tests/engine_lifecycle_fake_backend.cpp": "be25aed3d6377d7d4399ebfe159c80791c18b61be1f886bbd0533d0c0d74ebe4",
};
// Diagnose the reviewed Git blobs, not the checkout (which may use CRLF).
// Only report the names of fixed inputs; do not read paths from a question.
export function cpuPinDifferences(repo, sha) {
  check(/^[a-f0-9]{40}$/.test(sha), "Exact CPU commit required");
  assertPassiveRepositoryConfig(git(repo, ["config", "--local", "--no-includes", "--name-only", "--list"]).toString());
  return Object.entries(stageCPins)
    .filter(([name, pin]) => digest(git(repo, ["cat-file", "blob", sha + ":" + name])) !== pin)
    .map(([name]) => name);
}
export function verifyHarness(root, local = false, staged, profile = windowsProfile) {
  if (profile === stageCProfile) {
    check(local === true, "Stage C requires trusted local execution");
    for (const [name, pin] of Object.entries(stageCPins)) {
      if (digest(readFileSync(join(root, name))) !== pin || (staged && staged[name] !== pin))
        throw new UnreviewedHarness("Unreviewed CPU contract or guard: " + name);
    }
    return { ...stageCPins };
  }
  check(profile === windowsProfile, "Unknown Windows harness");
  const pins = {};
  const expected = local
    ? { ...harness, "scripts/scg0_inspect.mjs": null, "scripts/scg_audit.mjs": null }
    : harness;
  for (const [name, hash] of Object.entries(expected)) {
    const actual = digest(readFileSync(join(root, name)));
    if (!local || fixed.has(name)) {
      const allowed =
        local && name === driver
          ? livePairs.has(actual)
          : local && name === sampler
            ? livePair(pins[driver], actual)
            : actual === hash;
      if (!allowed) throw new UnreviewedHarness("Unreviewed harness: " + name);
    }
    if (staged) check(staged[name] === actual, "Harness changed after staging: " + name);
    pins[name] = actual;
  }
  return pins;
}
export function validateName(name) {
  for (const part of name.split("/"))
    check(
      part &&
        !/[. ]$|[~\x00-\x1f<>:"\\|?*]|^(?:\.git|con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(
          part,
        ) &&
        part.length <= 255,
      "Unsafe Windows tree path",
    );
}
function git(root, args, input) {
  check(realpathSync(root) === root, "Noncanonical repository");
  return execFileSync("/usr/bin/git", ["-c", "safe.directory=" + root, "-C", root, ...args], {
    timeout: 60000,
    maxBuffer: 128 * 1024 * 1024,
    input,
    env: {
      ...gitExecutionEnvironment({}).env,
      PATH: "/usr/bin:/bin",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_NO_LAZY_FETCH: "1",
    },
  });
}
export function exportTree(repo, sha, out, links = {}) {
  check(/^[a-f0-9]{40}$/.test(sha), "Exact commit required");
  assertPassiveRepositoryConfig(
    git(repo, ["config", "--local", "--no-includes", "--name-only", "--list"]).toString(),
  );
  check(
    git(repo, ["rev-parse", "--verify", sha + "^{commit}"])
      .toString()
      .trim() === sha,
    "Source commit mismatch",
  );
  const tree = git(repo, ["ls-tree", "-rz", sha]);
  const rows = new TextDecoder("utf-8", { fatal: true }).decode(tree).split("\0").slice(0, -1);
  const files = [],
    remaining = new Map(Object.entries(links)),
    seen = new Set();
  for (const row of rows) {
    const parts = /^(100644 blob|100755 blob|160000 commit) ([0-9a-f]{40})\t(.+)$/.exec(row);
    check(parts, "No symlinks or special tree entries");
    const [, kind, id, name] = parts;
    validateName(name);
    const folded = name.normalize("NFC").toUpperCase();
    check(!seen.has(folded), "Windows path collision");
    seen.add(folded);
    if (kind === "160000 commit") {
      check(remaining.get(name) === id, "Unexpected gitlink");
      remaining.delete(name);
    } else files.push({ id, name });
  }
  check(!remaining.size && files.length > 0 && files.length < 20000, "Incomplete or oversize source");
  const data = git(repo, ["cat-file", "--batch"], files.map((f) => f.id + "\n").join(""));
  let start = 0;
  mkdirSync(out);
  for (const { id, name } of files) {
    const end = data.indexOf(10, start);
    check(end >= start, "Missing source blob");
    const header = data.toString("ascii", start, end).split(" "),
      size = Number(header[2]);
    check(
      header[0] === id && header[1] === "blob" && Number.isSafeInteger(size) && size >= 0,
      "Invalid blob header",
    );
    const bytes = data.subarray(end + 1, end + 1 + size);
    check(
      createHash("sha1").update(`blob ${size}\0`).update(bytes).digest("hex") === id,
      "Invalid blob content",
    );
    start = end + 2 + size;
    const dest = join(out, name);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes, { flag: "wx" });
  }
  check(start === data.length, "Unexpected source bytes");
  return digest(tree);
}
export function prepareSource(repo, key, out, local = false) {
  const trees = { source: exportTree(repo, key.sha, out, modules) };
  mkdirSync(join(out, "third_party"), { recursive: true });
  for (const [name, id] of Object.entries(modules))
    trees[name] = exportTree(join(repo, name), id, join(out, name));
  for (const [name, hash] of Object.entries(extra)) {
    const bytes = readFileSync(join(repo, name));
    check(digest(bytes) === hash, "Dependency mismatch: " + name);
    mkdirSync(dirname(join(out, name)), { recursive: true });
    writeFileSync(join(out, name), bytes, { flag: "wx" });
  }
  return { trees, modules, extra, harness: verifyHarness(out, local, undefined, key.profile) };
}

// Only data crosses the operator boundary. The worker receives neither the
// live Git store nor a path into the daemon. Pin this manifest out of band.
export function inventory(root) {
  const files = [];
  let total = 0;
  function visit(dir) {
    for (const leaf of readdirSync(join(root, dir)).sort()) {
      const name = dir ? dir + "/" + leaf : leaf;
      validateName(name);
      const path = join(root, name),
        st = lstatSync(path);
      check(realpathSync(path) === path && name.length < 1024, "Noncanonical source packet");
      if (st.isDirectory()) visit(name);
      else {
        check(
          st.isFile() && st.nlink === 1 && files.length < 20000 && (total += st.size) <= 256 * 1024 * 1024,
          "Unsafe source packet",
        );
        files.push({ name, bytes: st.size, sha256: digest(readFileSync(path)) });
      }
    }
  }
  visit("");
  return files;
}
export function stageSource(repo, key, packet, local = false) {
  mkdirSync(packet);
  check(realpathSync(packet) === packet, "Noncanonical packet");
  const root = join(packet, "s");
  const closure = prepareSource(repo, key, root, local);
  const files = inventory(root);
  const data = JSON.stringify({ key, closure, files });
  writeFileSync(join(packet, "source.json"), data, { flag: "wx" });
  return { sha: key.sha, files: files.length, sourceDigest: digest(data) };
}
export function copyPacket(packet, sourceDigest, key, out, local = false) {
  const manifest = join(packet, "source.json");
  const st = lstatSync(manifest);
  check(
    realpathSync(manifest) === manifest && st.isFile() && st.size <= 8 * 1024 * 1024,
    "Unsafe source manifest",
  );
  const bytes = readFileSync(manifest);
  check(digest(bytes) === sourceDigest, "Source packet digest mismatch");
  const data = JSON.parse(bytes.toString());
  check(JSON.stringify(data.key) === JSON.stringify(key), "Source packet ticket mismatch");
  const root = join(packet, "s");
  const files = inventory(root);
  check(files.length && JSON.stringify(data.files) === JSON.stringify(files), "Source inventory changed");
  mkdirSync(out);
  for (const file of files) {
    const dest = join(out, file.name);
    mkdirSync(dirname(dest), { recursive: true });
    const blob = readFileSync(join(root, file.name));
    check(digest(blob) === file.sha256, "Source changed during copy");
    writeFileSync(dest, blob, { flag: "wx" });
  }
  verifyHarness(out, local, data.closure.harness, key.profile);
  return { ...data.closure, sourceDigest };
}
