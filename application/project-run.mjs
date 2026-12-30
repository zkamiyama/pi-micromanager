import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { isAsyncFunction, isGeneratorFunction } from "node:util/types";
import { isProjectScript } from "../dist/core/verification-lane.js";
import { gitExecutionEnvironment } from "../dist/security/git-guard.js";

const base = { PATH: "/usr/bin:/bin", HOME: "/nonexistent", LANG: "C.UTF-8" };
const gitEnv = {
  ...base, ...gitExecutionEnvironment({}).env,
  GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_OPTIONAL_LOCKS: "0",
  GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1",
};

function check(ok, message = "Project script does not match the committed source") {
  if (!ok) throw Error(message);
}

const maxScript = 1024 * 1024;

// Git status can omit files marked assume-unchanged. Compare the actual
// review input to the writer's Git blob at evidence and settlement fences.
export function checkReviewSource(cwd, entry, blob) {
  check(isProjectScript(entry) && isAbsolute(cwd));
  const path = join(cwd, entry);
  check(realpathSync.native(path) === path);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    check(st.isFile() && st.nlink === 1 && st.size > 0 && st.size <= maxScript);
    const bytes = Buffer.alloc(st.size + 1);
    let used = 0, n;
    while (used < bytes.length && (n = readSync(fd, bytes, used, bytes.length - used, null))) used += n;
    check(used === st.size);
    const source = bytes.subarray(0, used);
    check(!source.includes(0) && isUtf8(source));
    check(createHash("sha1").update("blob " + used + "\0").update(source).digest("hex") === blob);
  } finally { closeSync(fd); }
}

// Only the project script gets host tool lookup: Node first, then explicit
// absolute PATH entries (default /usr/bin:/bin if unset). Never search cwd
// via an empty or relative entry. Git probes keep the fixed minimal PATH.
function projectPath() {
  const dirs = [dirname(process.execPath), ...(process.env.PATH ?? base.PATH).split(":")];
  const valid = dirs.filter((dir) => isAbsolute(dir) && normalize(dir) === dir && !/[:\x00-\x1f\x7f]/.test(dir));
  return [...new Set(valid)].join(":") || base.PATH;
}

function sync(hook) {
  const result = hook?.();
  if (typeof result?.then === "function") {
    Promise.resolve(result).catch(() => {});
    throw Error("Project check requires synchronous host hooks");
  }
  return result;
}

// A process group on the trusted owner host, not a sandbox. Even a successful
// leader must have joined its children. Never settle on exit alone: drain both
// streams, but don't wait indefinitely on a pipe inherited outside the group.
function joined(cwd, file, args, env, current, deadline, consume, hooks) {
  current();
  return new Promise((resolve, reject) => {
    sync(hooks?.onLaunch);
    check(Date.now() < deadline, "Project check deadline expired");
    const child = spawn(file, args, { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let group = child.pid, failure, timer, drain;
    function stop(error) {
      if (failure) return;
      failure = error instanceof Error ? error : Error("Project check interrupted");
      clearTimeout(timer);
      if (group) {
        try { process.kill(-group, "SIGKILL"); }
        catch (error) { if (error.code !== "ESRCH") child.kill("SIGKILL"); }
      }
      child.stdout?.destroy();
      child.stderr?.destroy();
    }
    function watch() {
      timer = setTimeout(() => {
        try { current(); watch(); } catch (error) { stop(error); }
      }, Math.max(1, Math.min(200, deadline - Date.now())));
    }
    watch();
    child.on("error", stop);
    for (const name of ["stdout", "stderr"]) {
      child[name]?.on("error", stop).on("data", (chunk) => {
        if (failure) return;
        try { consume(name, chunk); } catch (error) { stop(error); }
      });
    }
    child.once("exit", (code, signal) => {
      if (failure) return;
      if (signal || !Number.isInteger(code) || code < 0 || code > 255)
        return stop(Error("Project check terminated abnormally"));
      try {
        process.kill(-group, 0);
        stop(Error("Unjoined project check process"));
      } catch (error) {
        if (error.code !== "ESRCH") return stop(error);
        group = undefined;
        clearTimeout(timer);
        drain = setTimeout(() => stop(Error("Unclosed project check output")),
          Math.max(1, Math.min(1000, deadline - Date.now())));
      }
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      clearTimeout(drain);
      if (failure) return reject(failure);
      if (group || !child.stdout?.readableEnded || !child.stderr?.readableEnded)
        return reject(Error("Incomplete project check"));
      // Process lifetime is known even for nonzero exits or a later failed fence.
      try {
        sync(hooks?.onJoined);
        current();
        resolve(code);
      } catch (error) { reject(error); }
    });
  });
}

// The caller owns checkout admission, the synchronous reservation fence and review.
export async function runProjectScript({ cwd, entry, sha, assertCurrent, deadline, onLaunch, onJoined, ...extra }) {
  check(process.platform !== "win32" && !Object.keys(extra).length && isProjectScript(entry) &&
    typeof cwd === "string" && isAbsolute(cwd) && typeof assertCurrent === "function" &&
    typeof sha === "string" && /^[0-9a-f]{40}$/.test(sha), "Invalid project script request");
  for (const hook of [assertCurrent, onLaunch, onJoined])
    check(hook === undefined || (typeof hook === "function" && !isAsyncFunction(hook) && !isGeneratorFunction(hook)),
      "Project check requires synchronous host hooks");
  function current() {
    check(Number.isSafeInteger(deadline) && Date.now() < deadline, "Project check deadline expired");
    check(sync(assertCurrent) !== false, "Project check revoked");
    check(Date.now() < deadline, "Project check deadline expired");
  }
  current();
  const path = join(cwd, entry), gitDir = join(cwd, ".git");
  const stat = () => lstatSync(path, { bigint: true, throwIfNoEntry: false });
  const original = stat();
  function same(s) {
    check(s?.isFile() && s.nlink === 1n && s.dev === original.dev && s.ino === original.ino &&
      s.ctimeNs === original.ctimeNs && s.size === original.size &&
      realpathSync.native(path) === path && realpathSync.native(cwd) === cwd);
  }
  function active() {
    current();
    same(stat());
  }
  async function git(args, compare) {
    const argv = ["--literal-pathspecs", "--git-dir=" + gitDir, "--work-tree=" + cwd, ...args];
    let text = "";
    const code = await joined(cwd, "/usr/bin/git", argv, gitEnv, current, deadline, (name, chunk) => {
      check(name === "stdout");
      if (compare) return compare(chunk);
      check(text.length + chunk.length <= 4096);
      text += chunk.toString();
    });
    check(code === 0);
    return text;
  }
  async function snapshot() {
    same(stat());
    check(!lstatSync(gitDir).isSymbolicLink());
    const tree = await git(["ls-tree", "-z", sha, "--", entry]);
    const row = /^(100644|100755) blob ([0-9a-f]{40})\t([^\0]+)\0$/.exec(tree);
    check(row && row[3] === entry);
    const [, mode, blob] = row;
    check(await git(["ls-files", "--stage", "-z", "--", entry]) === `${mode} ${blob} 0\t${entry}\0`);
    check(await git(["ls-files", "--cached", "--ignored", "--exclude-standard", "-z", "--", entry]) === "");
    // Compare raw bytes, never a filtered worktree hash or an index stat cache.
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      same(fstatSync(fd, { bigint: true }));
      let bytes = 0;
      await git(["cat-file", "blob", blob], (chunk) => {
        const disk = Buffer.allocUnsafe(chunk.length);
        check(readSync(fd, disk) === disk.length && disk.equals(chunk));
        bytes += disk.length;
      });
      check(BigInt(bytes) === original.size);
    } finally { closeSync(fd); }
    check(await git(["rev-parse", "--verify", "HEAD^{commit}"]) === sha + "\n");
    same(stat());
    return blob;
  }

  check(original && original.size > 0n && original.size <= BigInt(maxScript));
  const blob = await snapshot();
  checkReviewSource(cwd, entry, blob);
  const [file, ...args] = entry.endsWith(".sh") ? ["/bin/bash", "--noprofile", "--norc"] :
    entry.endsWith(".py") ? ["/usr/bin/python3", "-B"] : [process.execPath];
  // This is a trusted owner build. Preserve the full launcher environment,
  // including WSL and SDK settings. Only the Git probes use the sealed gitEnv.
  const env = { ...process.env, PATH: projectPath() };
  // A text error is not a supervision failure. Never let a decoder
  // interrupt the process group or stop draining either pipe.
  const streams = { stdout: [], stderr: [] };
  let bytes = 0;
  const exitCode = await joined(cwd, file, [...args, "--", path], env, active, deadline, (name, chunk) => {
    check((bytes += chunk.length) <= 128 * 1024, "Project check output limit exceeded");
    streams[name].push(chunk);
  }, { onLaunch, onJoined });
  check(await snapshot() === blob);
  active();
  const stdout = Buffer.concat(streams.stdout), stderr = Buffer.concat(streams.stderr);
  if (!isUtf8(stdout) || !isUtf8(stderr))
    return { entry, blob, exitCode, outputError: "invalid-utf8",
      stdout: stdout.toString("base64"), stderr: stderr.toString("base64") };
  return { entry, blob, stdout: stdout.toString("utf8"), stderr: stderr.toString("utf8"), exitCode };
}
