import { execFileSync } from "node:child_process";
import { existsSync, realpathSync, statSync, readdirSync } from "node:fs";
import { join, normalize, isAbsolute } from "node:path";

function requireLink(ok) {
  if (!ok) throw Error("Unverified repository binding");
}
function git(cwd, args, input, binary = false) {
  const out = execFileSync(
    "/usr/bin/git",
    [
      "-c",
      "safe.directory=" + cwd,
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "gc.auto=0",
      "-c",
      "maintenance.auto=false",
      ...args,
    ],
    {
      cwd,
      env: {
        PATH: "/usr/bin:/bin",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_NO_REPLACE_OBJECTS: "1",
        GIT_OPTIONAL_LOCKS: "0",
        GIT_ALLOW_PROTOCOL: "",
      },
      input,
      stdio: "pipe",
      timeout: 30000,
      maxBuffer: 128 * 1024 * 1024,
    },
  );
  return binary ? out : out.toString().trimEnd();
}
export function sourcePath(raw) {
  requireLink(
    typeof raw === "string" && raw.length <= 2048 && !/[\x00-\x1f]/.test(raw),
  );
  const path = /^[A-Za-z]:[\\/]/.test(raw)
    ? "/mnt/" + raw[0].toLowerCase() + raw.slice(2).replaceAll("\\", "/")
    : raw;
  requireLink(
    isAbsolute(path) && !path.includes("\\") && !path.split("/").includes(".."),
  );
  const root = normalize(path).replace(/\/$/, "");
  requireLink(root && realpathSync(root) === root);
  return root;
}
export function identity(root) {
  const dir = join(root, ".git");
  requireLink(realpathSync(dir) === dir);
  const s = statSync(dir, { bigint: true });
  requireLink(s.isDirectory());
  return s.dev + ":" + s.ino;
}
function checkRepo(root) {
  for (const file of ["objects", "refs", "config", "HEAD"]) {
    const path = join(root, ".git", file);
    requireLink(realpathSync(path) === path);
  }
  for (const file of [
    "objects/info/alternates",
    "commondir",
    "info/grafts",
    "shallow",
  ])
    requireLink(!existsSync(join(root, ".git", file)));
  const keys = git(root, [
    "config",
    "--local",
    "--no-includes",
    "--name-only",
    "-z",
    "--list",
  ]);
  requireLink(
    keys
      .split("\0")
      .every(
        (k) =>
          !k ||
          /^(core\.(repositoryformatversion|filemode|bare|logallrefupdates|symlinks|ignorecase|longpaths|autocrlf|eol|safecrlf|precomposeunicode)|remote\..+\.(url|fetch)|branch\..+\.(remote|merge)|submodule\.(active|.+\.url)|user\.(name|email))$/.test(
            k,
          ),
      ),
  );
  requireLink(git(root, ["rev-parse", "--show-toplevel"]) === root);
}
const ref = "refs/micromanager/binding";
export function binding(root) {
  const id = git(root, ["for-each-ref", "--format=%(objectname)", ref]);
  return id ? JSON.parse(git(root, ["cat-file", "blob", id])) : null;
}
export function admitLink(owned, sameTarget, distinct, empty, parked) {
  return owned && sameTarget && distinct && empty && parked;
}
// The task list comes exclusively from the host, never from Coding.
export function linkRepository({
  project,
  source,
  base,
  roots,
  identities,
  state,
  appRoot,
  waiting,
}) {
  const root = roots.get(project);
  requireLink(
    base && root && identities.has(project) && root === join(base, project),
  );
  const src = sourcePath(source),
    key = identity(src);
  const separate = (p) =>
    src !== p && !src.startsWith(p + "/") && !p.startsWith(src + "/");
  requireLink([base, state, appRoot, ...roots.values()].every(separate));
  for (const [id, path] of roots) {
    requireLink(identity(path) !== key);
    if (identities.has(id)) {
      requireLink(identity(path) === identities.get(id));
      const prev = binding(path);
      if (prev)
        requireLink(
          id !== project && prev.key !== key && separate(prev.source),
        );
    }
  }
  checkRepo(src);
  checkRepo(root);
  // No write through a redirected index, ref, reflog, or object directory.
  for (const item of readdirSync(join(root, ".git"), {
    recursive: true,
    withFileTypes: true,
  }))
    requireLink(!item.isSymbolicLink());
  const sha = git(src, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const branch = git(src, ["symbolic-ref", "--short", "HEAD"]);
  const old = git(root, ["rev-parse", "HEAD"]);
  const empty =
    git(root, ["log", "-1", "--format=%P:%s"]) ===
      ":Initialize local project" && !git(root, ["ls-tree", "HEAD"]);
  requireLink(
    admitLink(
      identities.has(project),
      identity(root) === identities.get(project),
      key !== identity(root),
      empty,
      waiting !== false,
    ),
  );
  const trees = git(root, ["worktree", "list", "--porcelain", "-z"])
    .split("\0\0")
    .filter(Boolean)
    .map((entry) => {
      const [w, head, b, extra] = entry.split("\0");
      requireLink(
        !extra &&
          w.startsWith("worktree ") &&
          head === "HEAD " + old &&
          b.startsWith("branch refs/heads/"),
      );
      const path = w.slice(9),
        name = b.slice(7);
      if (path === root) requireLink(name === "refs/heads/main");
      else {
        const [, , mm, slug, flow, task, more] = name.split("/");
        requireLink(
          waiting &&
            mm === "mm" &&
            /^[a-f0-9]{16}$/.test(slug) &&
            !more &&
            waiting.id === flow &&
            waiting.tasks.includes(task) &&
            path ===
              join(
                state,
                "host-" + project,
                "managed-worktrees",
                slug,
                flow,
                task,
              ),
        );
      }
      requireLink(
        realpathSync(path) === path &&
          readdirSync(path).join() === ".git" &&
          git(path, [
            "rev-parse",
            "--path-format=absolute",
            "--git-common-dir",
          ]) === join(root, ".git") &&
          git(path, ["symbolic-ref", "HEAD"]) === name &&
          !git(path, ["ls-files"]),
      );
      return { path, name };
    });
  requireLink(
    trees.length === 1 + (waiting?.tasks.length ?? 0) && trees[0].path === root,
  );
  // No clone, local hard links, remote transport, source checkout, hooks or push.
  const pack = git(
    src,
    ["pack-objects", "--stdout", "--revs"],
    sha + "\n",
    true,
  );
  requireLink(
    identity(src) === key &&
      git(src, ["rev-parse", "HEAD"]) === sha &&
      identity(root) === identities.get(project),
  );
  git(root, ["index-pack", "--strict", "--stdin"], pack);
  requireLink(
    !git(root, ["ls-tree", "-r", sha])
      .split("\n")
      .some((line) => line.startsWith("120000 ")),
  );
  const record = { project, source: src, key, branch, sha };
  const blob = git(
    root,
    ["hash-object", "-w", "--stdin"],
    JSON.stringify(record),
  );
  // Keep both the provisioned base and imported history as ancestors.
  const next = git(root, [
    "-c",
    "user.name=Studio",
    "-c",
    "user.email=studio@localhost",
    "commit-tree",
    sha + "^{tree}",
    "-p",
    old,
    "-p",
    sha,
    "-m",
    "Bind managed project to " + sha,
  ]);
  const written = [];
  try {
    for (const { path, name } of trees) {
      requireLink(
        realpathSync(path) === path &&
          git(path, ["symbolic-ref", "HEAD"]) === name &&
          identity(root) === identities.get(project) &&
          git(path, [
            "rev-parse",
            "--path-format=absolute",
            "--git-common-dir",
          ]) === join(root, ".git") &&
          git(path, ["rev-parse", "HEAD"]) === old &&
          readdirSync(path).join() === ".git",
      );
      git(path, ["read-tree", "-m", "-u", old, next]);
      written.push(path);
      requireLink(
        !git(path, ["status", "--porcelain", "--untracked-files=no"])
          .split("\n")
          .some((x) => x && x[1] !== " "),
      );
    }
    git(
      root,
      ["update-ref", "--no-deref", "--stdin"],
      [
        ...trees.map((t) => "update " + t.name + " " + next + " " + old),
        "create " + ref + " " + blob,
        "create refs/micromanager/source " + sha,
        "",
      ].join("\n"),
    );
  } catch (e) {
    for (const path of written.reverse())
      if (git(path, ["rev-parse", "HEAD"]) === old)
        git(path, ["read-tree", "-m", "-u", next, old]);
    throw e;
  }
  return { project, sha };
}
