import { execFileSync } from "node:child_process";
import {
  existsSync,
  realpathSync,
  statSync,
  readFileSync,
  writeFileSync,
  renameSync,
} from "node:fs";
import { join, normalize, isAbsolute } from "node:path";

function verify(ok) {
  if (!ok) throw Error("Unverified repository destination");
}
function git(cwd, args) {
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
      stdio: "pipe",
      timeout: 30000,
      maxBuffer: 128 * 1024 * 1024,
    },
  );
  return out.toString().trimEnd();
}
export function sourcePath(raw) {
  verify(
    typeof raw === "string" && raw.length <= 2048 && !/[\x00-\x1f]/.test(raw),
  );
  const path = /^[A-Za-z]:[\\/]/.test(raw)
    ? "/mnt/" + raw[0].toLowerCase() + raw.slice(2).replaceAll("\\", "/")
    : raw;
  verify(
    isAbsolute(path) && !path.includes("\\") && !path.split("/").includes(".."),
  );
  const root = normalize(path).replace(/\/$/, "");
  verify(root && realpathSync(root) === root);
  return root;
}
export function identity(root) {
  const dir = join(root, ".git");
  verify(realpathSync(dir) === dir);
  const s = statSync(dir, { bigint: true });
  verify(s.isDirectory());
  return s.dev + ":" + s.ino;
}
function checkRepo(root) {
  for (const file of ["objects", "refs", "config", "HEAD"]) {
    const path = join(root, ".git", file);
    verify(realpathSync(path) === path);
  }
  for (const file of [
    "objects/info/alternates",
    "commondir",
    "info/grafts",
    "shallow",
  ])
    verify(!existsSync(join(root, ".git", file)));
  const keys = git(root, [
    "config",
    "--local",
    "--no-includes",
    "--name-only",
    "-z",
    "--list",
  ]);
  verify(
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
  verify(git(root, ["rev-parse", "--show-toplevel"]) === root);
}
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export function selectDestination(pin, current, creating) {
  if (pin) return pin;
  if (creating) return current;
  throw Error("Missing workflow repository");
}
export function permitWrite(expected, observed, samePath, sameBranch) {
  return expected === observed && samePath && sameBranch;
}

export function repositorySettings({ state, appRoot, base, roots }) {
  const records = new Map();
  const save = (project, record) => {
    const file = join(state, "repository-" + project + ".json");
    const tmp = file + "." + randomUUID();
    writeFileSync(tmp, JSON.stringify(record), { flag: "wx", mode: 0o600 });
    renameSync(tmp, file);
    records.set(project, record);
  };
  const inspect = (root) => ({ root, key: identity(root) });
  const validate = (dest) => {
    verify(dest && identity(dest.root) === dest.key);
    return dest.root;
  };
  function mount(project) {
    const root = roots.get(project),
      file = join(state, "repository-" + project + ".json");
    const marker = file + ".initialized";
    if (existsSync(file)) {
      const record = JSON.parse(readFileSync(file, "utf8"));
      verify(
        record.project === project &&
          record.initial.root === root &&
          record.pins &&
          record.current.root,
      );
      validate(record.initial);
      records.set(project, record);
    } else {
      verify(!existsSync(marker));
      // Migrate existing DAGs exactly once, before scheduling recovery.
      const initial = inspect(root),
        pins = {};
      const dbPath = join(state, "host-" + project, "workflows.sqlite");
      if (existsSync(dbPath)) {
        const db = new DatabaseSync(dbPath, { readOnly: true });
        try {
          for (const { id } of db.prepare("SELECT id FROM workflows").all())
            pins[id] = initial;
        } finally {
          db.close();
        }
      }
      save(project, {
        project,
        initial,
        current: initial,
        pins,
        version: randomUUID(),
      });
    }
    if (!existsSync(marker))
      writeFileSync(marker, "1", { flag: "wx", mode: 0o600 });
    const get = () => records.get(project);
    function target(id, creating = false) {
      const r = get();
      const pin = Object.hasOwn(r.pins, id) ? r.pins[id] : undefined;
      const dest = selectDestination(pin, r.current, creating);
      validate(dest);
      if (!pin) {
        if (dest.root !== root) checkRepo(dest.root);
        save(project, { ...r, pins: { ...r.pins, [id]: dest } });
      }
      return dest;
    }
    return {
      target,
      root,
      check(path) {
        const r = get();
        const dest = [r.initial, ...Object.values(r.pins)].find(
          (d) => d.root === path,
        );
        return validate(dest);
      },
    };
  }
  function read(project) {
    const r = records.get(project);
    return {
      project,
      source: r.current.root,
      default: r.current.root === r.initial.root,
      version: r.version,
    };
  }
  function set({ project, source, version }) {
    const r = records.get(project);
    verify(r && version === r.version);
    const root = source === null ? r.initial.root : sourcePath(source);
    const dest = inspect(root);
    const separate = (p) =>
      root !== p && !root.startsWith(p + "/") && !p.startsWith(root + "/");
    if (root !== r.initial.root) {
      verify(
        [state, appRoot, ...roots.values(), ...(base ? [base] : [])].every(
          separate,
        ),
      );
      for (const other of records.values()) {
        if (other === r) continue;
        for (const d of [
          other.initial,
          other.current,
          ...Object.values(other.pins),
        ])
          verify(separate(d.root) && dest.key !== d.key);
      }
    } else validate(r.initial);
    if (root !== r.initial.root) checkRepo(root);
    git(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
    validate(dest);
    save(project, { ...r, current: dest, version: randomUUID() });
    return read(project);
  }
  function folders() {
    const active = new Map();
    for (const [id, r] of records) {
      try {
        active.set(id, validate(r.current));
      } catch {
        /* An unavailable destination has no implicit folder match. */
      }
    }
    return active;
  }
  // Internal Home renderer only. Check literal regular-file entries in the
  // workflow's pinned repository, never its working files or the next DAG's root.
  function reviewSources(project, workflow, sha, paths) {
    const pins = records.get(project)?.pins;
    if (!pins || !Object.hasOwn(pins, workflow) || !/^[a-f0-9]{40}$/.test(sha) ||
        paths.length > 8 || paths.some(p => !/^[\w/-]{1,240}\.\w{1,10}$/.test(p) || p.startsWith("/"))) return false;
    const root = validate(pins[workflow]);
    checkRepo(root);
    const head = () => git(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
    if (head() !== sha) return false;
    if (!paths.length) return true;
    const rows = git(root, ["--literal-pathspecs", "ls-tree", "-z", sha, "--", ...paths]).split("\0");
    return rows.pop() === "" && rows.length === paths.length && rows.every(row => {
      const entry = /^100(?:644|755) blob [a-f0-9]{40}\t(.+)$/.exec(row);
      return entry && paths.includes(entry[1]);
    }) && head() === sha;
  }
  return { mount, read, set, folders, reviewSources };
}
