import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  renameSync,
  symlinkSync,
  readFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { repositorySettings } from "../application/repository.mjs";
import { localHost } from "../studio/host.mjs";
import { workflow, model } from "./helpers/production-server-fixture.mjs";

test("repository changes apply only to new DAGs, including after restart", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mm-set-")),
    state = join(dir, "state"),
    project = "demo";
  const git = (cwd, ...args) =>
    execFileSync(
      "git",
      [
        "-C",
        cwd,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@localhost",
        ...args,
      ],
      { encoding: "utf8" },
    ).trim();
  function repo(name) {
    const path = join(dir, name);
    mkdirSync(path);
    git(path, "init", "-q", "-b", "main");
    writeFileSync(join(path, "origin.txt"), name);
    git(path, "add", ".");
    git(path, "commit", "-qm", "init");
    return path;
  }
  const original = repo("original"),
    other = repo("other"),
    external = repo("external repo");
  mkdirSync(state, { mode: 0o700 });
  let settings, host;
  const open = async () => {
    settings = repositorySettings({
      state,
      appRoot: join(dir, "app"),
      roots: new Map([
        [project, original],
        ["other", other],
      ]),
    });
    settings.mount("other");
    host = await localHost(
      {
        project: original,
        state: join(state, "host-demo"),
        repository: settings.mount(project),
        models: [model],
      },
      () => {},
    );
  };
  t.after(async () => {
    await host?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await open();
  const set = (source) => settings.set({ ...settings.read(project), source });
  const start = async (id) => {
    await host.request("create", { ...workflow, id });
    return host.request("auto.worktree.preview", {
      workflowId: id,
      taskId: "task",
    });
  };
  const create = async (plan) => {
    const r = await host.request("auto.worktree.create", {
      workflowId: plan.workflowId,
      planId: plan.id,
    });
    await host.workspace(r.path);
    return r.path;
  };
  const before = settings.read(project);
  assert.equal(before.default, true);
  assert.throws(() => set(other));
  symlinkSync(external, join(dir, "alias"));
  assert.throws(() => set(join(dir, "alias")));
  const first = await start("first");
  set(external);
  assert.throws(() => settings.set({ ...before, source: null }));
  const a = await create(first);
  assert.equal(readFileSync(join(a, "origin.txt"), "utf8"), "original");
  writeFileSync(join(external, "origin.txt"), "uncommitted");
  const second = await start("second");
  assert.equal(second.repoRoot, external);
  set(null);
  await host.close();
  await open();
  const sha = git(external, "rev-parse", "HEAD");
  assert.equal(settings.reviewSources(project,"second",sha,["origin.txt"]),true);
  assert.equal(settings.reviewSources(project,"first",sha,["origin.txt"]),false);
  assert.equal(settings.reviewSources(project,"second",sha,["missing.txt"]),false);
  assert.equal(settings.reviewSources(project,"second",sha,["../origin.txt"]),false);
  assert.equal(settings.reviewSources(project,"second","HEAD",[]),false);
  assert.equal(settings.reviewSources(project,"absent",sha,[]),false);
  const b = await create(second);
  assert.equal(readFileSync(join(b, "origin.txt"), "utf8"), "external repo");
  assert.equal(
    readFileSync(join(external, "origin.txt"), "utf8"),
    "uncommitted",
  );
  await host.workspace(a);
  assert.equal((await start("third")).repoRoot, original);
  assert.equal(git(other, "branch", "--list"), " * main".trim());
  renameSync(external, external + ".old");
  repo("external repo");
  await assert.rejects(host.workspace(b));
  await host.workspace(a);
});
