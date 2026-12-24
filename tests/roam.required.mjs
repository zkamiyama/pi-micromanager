// Run on Linux with native AF_UNIX support. Never skip a missing socket.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStudio } from "../studio/server.mjs";

function call(socketPath, path = "/v1/snapshot", body) {
  return new Promise((resolve, reject) => {
    const req = request({
      agent: false, socketPath, path, method: body ? "POST" : "GET",
      headers: { "content-type": "application/json" },
    }, (res) => {
      let raw = "";
      res.setEncoding("utf8");
      res.on("data", (text) => { raw += text; });
      res.on("end", () => resolve({ status: res.statusCode, raw }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end(body);
  });
}

test("Studio only binds the private local dashboard when requested, with one live owner", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "mm-roam-"));
  const dir = join(home, ".config", "pi-micromanager");
  const socket = join(dir, "roam.sock");
  const previous = process.env.HOME;
  process.env.HOME = home;
  let app;
  t.after(async () => {
    await app?.close();
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
    rmSync(home, { recursive: true, force: true });
  });
  app = await openStudio({});
  assert.equal(existsSync(socket), false);
  await app.close();
  const start = () => openStudio({}, 0, { roam: true });
  app = await start();
  assert.equal(lstatSync(dir).mode & 0o777, 0o700);
  assert.equal(lstatSync(socket).mode & 0o777, 0o600);
  assert.ok(lstatSync(socket).isSocket());
  await assert.rejects(start(), /owner|locking/);
  const read = await call(socket);
  assert.equal(read.status, 200);
  assert.equal(read.raw.includes(app.secret), false);
  const snap = JSON.parse(read.raw);
  assert.equal(snap.mode, "demo");
  assert.equal(snap.flows[0].id, "billing");
  assert.equal((await call(socket, "/api/snapshot", "{}")).status, 404);
  assert.equal((await call(socket, "/v1/command", "{")).status, 400);
  assert.equal((await call(socket, "/v1/command", "x".repeat(8193))).status, 413);
  const denied = await call(socket, "/v1/command", JSON.stringify({ action: "launch" }));
  assert.deepEqual(JSON.parse(denied.raw), { outcome: "denied" });
  await app.close();
  assert.equal(existsSync(socket), false);
  app = await start();
  assert.notEqual(JSON.parse((await call(socket)).raw).instance, snap.instance);
  await app.close();
  app = undefined;
  writeFileSync(socket, "preserve");
  await assert.rejects(start(), /Unsafe Roam socket path/);
  assert.ok(lstatSync(socket).isFile());
  rmSync(socket);
  symlinkSync("other", socket);
  await assert.rejects(start(), /Unsafe Roam socket path/);
  assert.ok(lstatSync(socket).isSymbolicLink());
});

test("Roam-only CLI serves demo and workspace over the private socket without a TCP listener", async (t) => {
  const { spawn, execFileSync } = await import("node:child_process");
  const { once } = await import("node:events");
  const home = mkdtempSync(join(tmpdir(), "mm-only-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const socket = join(home, ".config", "pi-micromanager", "roam.sock");
  const repo = join(home, "repo");
  const file = join(home, "workspace.json");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  execFileSync("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.org",
    "commit", "--allow-empty", "-qm", "base"]);
  writeFileSync(file, JSON.stringify({
    projects: { sample: repo }, state: join(home, "state"), semanticMemory: false,
    models: [{ provider: "faux", model: "faux-1" }],
  }));
  const guard = join(home, "socket-only.mjs");
  writeFileSync(guard, `
    import { Server } from "node:net";
    const listen = Server.prototype.listen;
    Server.prototype.listen = function (...args) {
      if (args[0] !== ${JSON.stringify(socket)}) throw Error("Unexpected listener");
      return listen.apply(this, args);
    };
  `);
  for (const mode of ["demo", "workspace"]) {
    const child = spawn(process.execPath,
      ["--import", guard, "studio/roam-only.mjs", ...(mode === "demo" ? [] : [file])],
      { env: { ...process.env, HOME: home }, timeout: 30000, stdio: ["ignore", "pipe", "inherit"] });
    const exit = once(child, "exit");
    try {
      const ready = await Promise.race([once(child.stdout, "data"), exit]);
      assert.match(String(ready[0]), /ready.*Pi Roam/);
      assert.doesNotMatch(String(ready[0]), /http:|#/);
      assert.equal(JSON.parse((await call(socket)).raw).mode, mode);
      assert.equal((await call(socket, "/")).status, 404);
    } finally {
      child.kill("SIGTERM");
      const [code] = await exit;
      assert.equal(code, 0);
    }
    assert.equal(existsSync(socket), false);
  }
});
