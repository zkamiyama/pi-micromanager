import { execFile } from "node:child_process";
import { lstat, realpath } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gitExecutionEnvironment } from "../dist/security/git-guard.js";
import { mediaType } from "../packages/renderer/paths.js";

const run = promisify(execFile);
const maxBytes = 16 * 1024 * 1024;
const env = {
  ...gitExecutionEnvironment({}).env,
  PATH: "/usr/bin:/bin",
  LC_ALL: "C",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_NO_LAZY_FETCH: "1",
  GIT_ALLOW_PROTOCOL: "",
  GIT_OPTIONAL_LOCKS: "0",
};

// Only accept the host's mounted project root. Pin HEAD before checking the
// exact literal tree entry, then read the blob without worktree filters.
export async function readProjectMedia(root, path) {
  try {
    const mime = mediaType(path);
    if (!mime || !root || (await realpath(root)) !== root) throw Error();
    const gitDir = join(root, ".git");
    if ((await lstat(gitDir)).isSymbolicLink()) throw Error();
    const git = async (args, maxBuffer = 4096) => {
      const { stdout } = await run(
        "/usr/bin/git",
        ["--literal-pathspecs", "--git-dir=" + gitDir, ...args],
        {
          env,
          encoding: "buffer",
          maxBuffer,
          timeout: 5000,
          killSignal: "SIGKILL",
        },
      );
      return stdout;
    };

    const commit = (await git(["rev-parse", "--verify", "HEAD^{commit}"]))
      .toString()
      .trim();
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) throw Error();
    const entry = await git(["ls-tree", "-lz", commit, "--", path]);
    const tab = entry.indexOf(9);
    if (tab < 0 || !entry.subarray(tab + 1).equals(Buffer.from(path + "\0")))
      throw Error();
    const match =
      /^100(?:644|755) blob ([0-9a-f]{40}|[0-9a-f]{64}) +([0-9]+)$/.exec(
        entry.subarray(0, tab).toString(),
      );
    if (!match) throw Error();
    const size = Number(match[2]);
    if (size < 1 || size > maxBytes) throw Error();
    const bytes = await git(["cat-file", "blob", match[1]], size);
    if (bytes.length !== size) throw Error();
    return { bytes, mime, commit };
  } catch {
    // Do not forward absolute paths or repository errors to the client.
    throw Error("Project media unavailable");
  }
}
