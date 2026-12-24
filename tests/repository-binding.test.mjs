import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  readFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import {
  identity,
  binding,
  linkRepository,
} from "../application/repository-binding.mjs";

function fixture(t) {
  const tmp = mkdtempSync(join(tmpdir(), "link-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const git = (cwd, ...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=Demo", "-c", "user.email=test@example.com", ...args],
      { cwd, encoding: "utf8" },
    ).trim();
  const base = join(tmp, "managed"),
    root = join(base, "demo"),
    other = join(base, "other");
  const source = join(tmp, "local repo");
  for (const dir of [root, other, source]) {
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q", "-b", "main");
    if (dir === source) {
      writeFileSync(join(dir, "hello"), "original");
      git(dir, "add", "hello");
    }
    git(dir, "commit", "-qm", "Initialize local project", "--allow-empty");
  }
  const roots = new Map([
    ["demo", root],
    ["other", other],
  ]);
  const identities = new Map(
    [...roots].map(([id, path]) => [id, identity(path)]),
  );
  const state = join(tmp, "state");
  const link = (params = {}) =>
    linkRepository({
      project: "demo",
      source,
      base,
      roots,
      identities,
      state,
      appRoot: join(tmp, "app"),
      waiting: null,
      ...params,
    });
  return { link, git, tmp, root, source, other, state };
}
test("only the parked managed branches import the pinned tree", (t) => {
  const { link, git, root, other, source, state } = fixture(t);
  const old = git(other, "rev-parse", "HEAD"),
    sha = git(source, "-c", "safe.directory=" + source, "rev-parse", "HEAD");
  const tasks = ["step-1", "step-2"],
    id = "wk-demo",
    slug = "abcdef0123456789";
  const paths = tasks.map((task) => {
    const dir = join(state, "host-demo", "managed-worktrees", slug, id, task);
    git(
      root,
      "worktree",
      "add",
      "-q",
      "-b",
      ["mm", slug, id, task].join("/"),
      dir,
    );
    return dir;
  });
  assert.throws(() => link());
  assert.throws(() => link({ waiting: { id: "wk-other", tasks } }));
  assert.equal(link({ waiting: { id, tasks } }).sha, sha);
  for (const dir of [root, ...paths]) {
    assert.equal(
      git(dir, "rev-parse", "HEAD^{tree}"),
      git(root, "rev-parse", sha + "^{tree}"),
    );
    assert.equal(git(dir, "status", "--porcelain"), "");
  }
  assert.equal(binding(root).source, source);
  assert.equal(git(other, "rev-parse", "HEAD"), old);
  assert.equal(
    git(source, "-c", "safe.directory=" + source, "rev-parse", "HEAD"),
    sha,
  );
  assert.throws(() => link({ project: "other" }));
});
test("reject aliases, overlap, stale identity, foreign paths and dirty files", (t) => {
  const { tmp, root, source, link, other, git } = fixture(t);
  const alias = join(tmp, "alias");
  symlinkSync(source, alias);
  for (const source of [alias, root, other, join(root, ".git"), tmp])
    assert.throws(() => link({ source }));
  assert.throws(() =>
    link({ identities: new Map([["demo", identity(other)]]) }),
  );
  assert.throws(() => link({ project: "missing" }));
  writeFileSync(join(root, "hello"), "keep");
  assert.throws(() => link());
  assert.equal(readFileSync(join(root, "hello"), "utf8"), "keep");
  assert.equal(binding(root), null);
  assert.equal(
    git(root, "log", "-1", "--format=%s"),
    "Initialize local project",
  );
});
