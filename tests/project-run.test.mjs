import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  renameSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { runProjectScript } from "../application/project-run.mjs";

// All commits, scripts and observations are confined to a synthetic checkout.
function fixture(t, files) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "project check-")));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("/usr/bin/git", [
    "-c", "core.hooksPath=/dev/null", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args,
  ], {
    cwd, encoding: "utf8",
    env: { PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
  }).trim();
  const path = (name) => join(cwd, name);
  git("init", "-q");
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(path(name)), { recursive: true });
    writeFileSync(path(name), body);
  }
  git("add", "-f", ".");
  git("commit", "-qm", "Synthetic checks");
  const sha = git("rev-parse", "HEAD");
  const run = (entry, options) => runProjectScript({
    cwd, entry, sha, assertCurrent() {}, deadline: Date.now() + 15000, ...options,
  });
  return { cwd, path, git, sha, run };
}

function hostEnv(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const old = process.env[key];
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
    process.env[key] = value;
  }
}

test("Fixed interpreters run ordinary files without arguments; preserve raw observations and nonzero status", async (t) => {
  const { cwd, git, run } = fixture(t, {
    "checks/check.sh": `printf '%s:%s' "$PWD" "$#"; printf 'detail\\n' >&2; exit 23`,
    "checks/text.mjs": `export default "\\uFEFFhello 🌱";`,
    "checks/check.mjs": `import text from './text.mjs';
      const env = process.env;
      if (process.argv.length !== 2 || env.TEST_CREDENTIAL !== "private" || env.NODE_OPTIONS !== "--no-warnings" ||
          env.WSL_DISTRO_NAME !== "Test Distro" || env.MM_TEST_SETTING !== "with spaces=x" ||
          env.UNCATEGORIZED !== "" || env.HOME !== process.cwd()) throw Error();
      process.stdout.write(text); process.stderr.write(env.WSL_INTEROP);`,
    "check.py": `import sys\nprint(sys.dont_write_bytecode, len(sys.argv))`,
  });
  hostEnv(t, { TEST_CREDENTIAL: "private", NODE_OPTIONS: "--no-warnings", WSL_INTEROP: "fixture",
    WSL_DISTRO_NAME: "Test Distro", MM_TEST_SETTING: "with spaces=x", UNCATEGORIZED: "", HOME: cwd,
    GIT_CONFIG_COUNT: "not-a-count", // the snapshot probes must not inherit this
  });
  for (const [entry, stdout, stderr, exitCode] of [
    ["checks/check.sh", cwd + ":0", "detail\n", 23],
    ["checks/check.mjs", "\uFEFFhello 🌱", "fixture", 0],
    ["check.py", "True 1\n", "", 0],
  ]) {
    const blob = git("rev-parse", "HEAD:" + entry);
    assert.deepEqual(await run(entry), { entry, blob, stdout, stderr, exitCode });
  }
});

test("Project PATH finds the host Node and installed tools but never adds relative or empty entries", async (t) => {
  const { run, path } = fixture(t, {
    "lookup.sh": `printf '%s' "$PATH"; command -v node >/dev/null && command -v fixture-tool >/dev/null`,
  });
  const tools = path("tools folder");
  mkdirSync(tools);
  symlinkSync(process.execPath, join(tools, "fixture-tool"));
  hostEnv(t, { PATH: ["", ".", "bin", "/bad/../bin", "/bad\npath", tools, tools, ""].join(":") });
  const result = await run("lookup.sh");
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, dirname(process.execPath) + ":" + tools);
});

test("Synchronous lifetime hooks mark only the script, including a joined nonzero exit", async (t) => {
  const { run, path } = fixture(t, { "check.sh": "printf x >> ran; exit 17" });
  const events = [];
  const hooks = {
    onLaunch(...args) {
      events.push("launch");
      assert.deepEqual(args, []);
      assert.equal(existsSync(path("ran")), false);
    },
    onJoined(...args) {
      events.push("joined");
      assert.deepEqual(args, []);
      assert.equal(readFileSync(path("ran"), "utf8"), "x");
    },
  };
  await assert.rejects(run("check.sh", { ...hooks, sha: "a".repeat(40) }));
  assert.deepEqual(events, []);
  for (const options of [{ onJoined: false }, { onJoined: async () => {} }, { onLaunch: () => Promise.resolve() }])
    await assert.rejects(run("check.sh", options), /synchronous/);
  await assert.rejects(run("check.sh", { onLaunch() { throw Error("withheld"); } }), /withheld/);
  assert.equal((await run("check.sh", hooks)).exitCode, 17);
  assert.deepEqual(events, ["launch", "joined"]);
});

test("No command, alias, untracked, ignored, unstaged or index-only substitution can launch", async (t) => {
  const body = "printf x >> started";
  const { cwd, path, git, run } = fixture(t, {
    ".gitignore": "ignored.sh\n", "ignored.sh": body, "check.sh": body, "dir/check.sh": body,
  });
  writeFileSync(path("new.sh"), body);
  for (const entry of [path("check.sh"), "../check.sh", ".git/check.sh", "check.sh; echo", "new.sh", "ignored.sh"])
    await assert.rejects(run(entry));
  for (const options of [{ cwd: cwd + "/." }, { sha: "HEAD" }, { args: ["extra"] }, { command: "echo" }])
    await assert.rejects(run("check.sh", options));
  renameSync(path("dir"), path("moved"));
  symlinkSync("moved", path("dir"));
  await assert.rejects(run("dir/check.sh"));
  linkSync(path("check.sh"), path("alias"));
  await assert.rejects(run("check.sh"));
  rmSync(path("alias"));
  git("update-index", "--assume-unchanged", "check.sh");
  writeFileSync(path("check.sh"), body + "\n");
  await assert.rejects(run("check.sh"));
  git("update-index", "--no-assume-unchanged", "check.sh");
  git("add", "check.sh");
  writeFileSync(path("check.sh"), body);
  await assert.rejects(run("check.sh"));
  assert.equal(existsSync(path("started")), false);
});

test("Check the exact HEAD and script before and after execution, even on normal exit", async (t) => {
  const { run, path, git, sha } = fixture(t, {
    "touch.sh": `printf x >> "$0"`, "check.sh": "printf x >> started",
  });
  let joined = false;
  await assert.rejects(run("touch.sh", { onJoined() { joined = true; } }), /committed source/);
  assert.equal(joined, true, "joined before the post-exit source check");
  assert.ok(readFileSync(path("touch.sh"), "utf8").endsWith("x"));
  git("commit", "--allow-empty", "-qm", "Same script, other commit");
  await assert.rejects(run("check.sh"), /committed source/);
  assert.equal(existsSync(path("started")), false);
  let moved = false;
  await assert.rejects(run("check.sh", {
    sha: git("rev-parse", "HEAD"),
    assertCurrent() {
      if (!moved && existsSync(path("started"))) {
        git("update-ref", "HEAD", sha);
        moved = true;
      }
    },
  }), /committed source/);
  assert.equal(readFileSync(path("started"), "utf8"), "x");
});

test("Combined limit counts bytes; never accept clipping, invalid UTF-8 or incomplete characters", async (t) => {
  const { run } = fixture(t, {
    "limit.mjs": `process.stdout.write('é'.repeat(65535)); process.stderr.write('ok');`,
    "over.mjs": `process.stdout.write('é'.repeat(65535)); process.stderr.write('bad');`,
    "invalid.sh": String.raw`printf '\xff'`,
    "short.sh": String.raw`printf '\xe2\x82' >&2`,
  });
  const { stdout, stderr } = await run("limit.mjs");
  assert.equal(stdout, "é".repeat(65535));
  assert.equal(stderr, "ok");
  await assert.rejects(run("over.mjs"), /output limit/);
  for (const entry of ["invalid.sh", "short.sh"]) {
    const invalid = await run(entry);
    assert.equal(invalid.outputError, "invalid-utf8");
    assert.equal(invalid.exitCode, 0);
    assert.equal(invalid.stdout, entry === "invalid.sh" ? "/w==" : "");
    assert.equal(invalid.stderr, entry === "short.sh" ? "4oI=" : "");
  }
});

test("Invalid bytes never interrupt the child; both streams drain and the real exit survives", async t => {
  const {run,path}=fixture(t,{
    "bad.sh":String.raw`printf '\x82\xa0'; sleep 0.1; printf 'done' > joined; printf 'xyz' >&2; exit 17`,
    "split.sh":String.raw`printf '\xe3'; sleep 0.05; printf '\x81\x82'`,
    "signaled.sh":String.raw`printf '\xff'; sleep 0.05; kill -TERM $$`,
  });
  const events=[];
  const hooks={onLaunch(){events.push("launch")},onJoined(){events.push("join")}};
  const bad=await run("bad.sh",hooks);
  assert.equal(bad.exitCode,17);
  assert.equal(bad.outputError,"invalid-utf8");
  assert.equal(bad.stdout,"gqA=");
  assert.equal(bad.stderr,"eHl6");
  assert.equal(readFileSync(path("joined"),"utf8"),"done");
  assert.deepEqual(events,["launch","join"]);
  const split=await run("split.sh");
  assert.equal(split.stdout,"あ");
  assert.equal(split.outputError,undefined);
  await assert.rejects(run("signaled.sh",hooks),/abnormally/);
  assert.deepEqual(events,["launch","join","launch"]);
});

test("Deadline and live revocation stop the leader, await closure and never retry", async (t) => {
  const { path, run } = fixture(t, { "wait.sh": `printf '%s\\n' "$$" >> pid; exec /bin/sleep 20` });
  await assert.rejects(run("wait.sh", { deadline: Date.now() - 1 }), /deadline/);
  await assert.rejects(run("wait.sh", { assertCurrent: async () => false }), /synchronous/);
  await assert.rejects(run("wait.sh", {
    assertCurrent() { if (existsSync(path("pid"))) throw Error("revoked"); },
  }), /revoked/);
  const pid = readFileSync(path("pid"), "utf8");
  assert.match(pid, /^[1-9]\d*\n$/);
  assert.throws(() => process.kill(Number(pid), 0), { code: "ESRCH" });
  await assert.rejects(run("wait.sh", { deadline: Date.now() + 1000 }), /deadline/);
});

test("Signals and children left behind with or without pipes invalidate the observation", async (t) => {
  const { run } = fixture(t, {
    "signal.sh": `kill -TERM "$$"`,
    "pipe.sh": "/bin/sleep 10 &",
    "silent.sh": "/bin/sleep 10 >/dev/null 2>&1 &",
  });
  const events = [];
  const hooks = { onLaunch: () => events.push("launch"), onJoined: () => events.push("joined") };
  await assert.rejects(run("signal.sh", hooks), /abnormally/);
  for (const entry of ["pipe.sh", "silent.sh"]) await assert.rejects(run(entry, hooks), /Unjoined/);
  assert.deepEqual(events, ["launch", "launch", "launch"]);
});
