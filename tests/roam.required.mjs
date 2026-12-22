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
