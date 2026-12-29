// Operator configuration, not a project manifest. Only the public lane
// descriptions are exposed to planning. A reviewed digest pins every choice.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { digest } from "../dist/security/windows-broker.js";
import { isExternalLane } from "../dist/core/verification-lane.js";

function check(ok) {
  if (!ok) throw Error("Invalid or changed private verification policy");
}
function schema(value, fields) {
  check(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).length === fields.length &&
      fields.every((k) => Object.hasOwn(value, k)),
  );
}
function bounded(text, max) {
  return (
    typeof text === "string" &&
    !!text &&
    text.length <= max &&
    text === text.trim() &&
    !/[\p{Cc}\p{Cf}]/u.test(text)
  );
}
const hex = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const outside = (p, roots) => roots.every((r) => p !== r && !p.startsWith(r + "/"));
function privateBytes(pin, excluded, limit) {
  schema(pin, ["file", "sha256"]);
  const { file, sha256 } = pin;
  check(
    hex(sha256) &&
      bounded(file, 2048) &&
      isAbsolute(file) &&
      realpathSync(file) === file &&
      outside(file, excluded),
  );
  const uid = process.getuid();
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    const s = lstatSync(dir);
    check(
      s.isDirectory() &&
        (s.uid === uid || s.uid === 0) &&
        (!(s.mode & 0o022) || (s.uid === 0 && s.mode & 0o1000)),
    );
    if (dir === dirname(file)) check(s.uid === uid && !(s.mode & 0o077));
    check(!lstatSync(join(dir, ".git"), { throwIfNoEntry: false }));
    if (dir === "/") break;
  }
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const s = fstatSync(fd);
    check(s.isFile() && s.nlink === 1 && s.uid === uid && !(s.mode & 0o077) && s.size <= limit);
    const bytes = readFileSync(fd);
    check(bytes.length === s.size && digest(bytes) === sha256);
    return bytes;
  } finally {
    closeSync(fd);
  }
}
function strings(items, max = 32) {
  check(Array.isArray(items) && items.length <= max && items.every((i) => bounded(i, 160)));
  check(new Set(items.map((s) => s.toLowerCase())).size === items.length);
  return Object.freeze(items);
}

export function loadWindowsTrust(pin, id, excluded) {
  const policy = JSON.parse(privateBytes(pin, excluded, 65536).toString("utf8"));
  schema(policy, [
    "mode",
    "project",
    "repo",
    "runner",
    "dependencies",
    "profiles",
    "protectedInputs",
    "unavailable",
  ]);
  const { project, repo, runner, profiles } = policy;
  check(
    policy.mode === "trust-local-windows-project-code" &&
      project === id &&
      typeof id === "string" &&
      /^[a-z][a-z0-9-]{0,38}$/.test(id),
  );
  check(
    bounded(repo, 2048) &&
      isAbsolute(repo) &&
      repo !== "/" &&
      realpathSync(repo) === repo &&
      lstatSync(repo).isDirectory() &&
      outside(pin.file, [repo]),
  );
  const common = join(repo, ".git");
  check(realpathSync(common) === common && lstatSync(common).isDirectory());
  const git = lstatSync(common, { bigint: true });
  const code = privateBytes(runner, [...excluded, repo], 1024 * 1024);
  check(code.length && runner.file !== pin.file);
  // Pin non-public adapter imports and any independently revocable grants too.
  // These files are never evaluated by the control process.
  check(Array.isArray(policy.dependencies) && policy.dependencies.length <= 64);
  const files = new Set([runner.file, pin.file]);
  let remaining = 2 * 1024 * 1024;
  for (const dep of policy.dependencies) {
    check(!files.has(dep?.file));
    remaining -= privateBytes(dep, [...excluded, repo], remaining).length;
    files.add(dep.file);
  }
  const names = new Set();
  check(Array.isArray(profiles) && profiles.length > 0 && profiles.length <= 16);
  const catalog = profiles.map((p) => {
    schema(p, ["name", "description", "terms", "explicit", "exclusions"]);
    const lane = p.name + "-" + pin.sha256;
    check(
      typeof p.name === "string" &&
        isExternalLane(lane) &&
        !names.has(p.name) &&
        bounded(p.description, 240) &&
        typeof p.explicit === "boolean",
    );
    names.add(p.name);
    // Keep the pinned policy format and bounds, not a dictionary for
    // interpreting requests. Only the structured flag controls review.
    strings(p.terms);
    strings(p.exclusions);
    check((!p.explicit || p.terms.length) && (!p.name.startsWith("exclusive-") || p.explicit));
    return Object.freeze({ name: p.name, description: p.description, explicit: p.explicit, lane });
  });
  strings(policy.unavailable);
  const protectedInputs = strings(policy.protectedInputs, 64);
  check(protectedInputs.every((p) => /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(p)));
  return {
    catalog: Object.freeze(catalog),
    protectedInputs,
    code,
    repo,
    repository: digest(common),
    identity: git.dev + ":" + git.ino,
  };
}
