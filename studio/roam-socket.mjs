// This socket is local to the OS account. Only the owner-gated server facet
// uses it. Neither the Studio bearer nor a configurable URL enters Roam.
import { createServer } from "node:http";
import { createConnection } from "node:net";
import { chmodSync, lstatSync, mkdirSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { acquireStateOwner } from "../dist/security/state-owner.js";
import { roamDashboard } from "./roam.mjs";

function send(res, status, data = {}) {
  res.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
    connection: "close",
  });
  res.end(JSON.stringify(data));
}

// One selected DAG per owner hold. Studio already signals every agent event.
// Coalesce bursts and read only public activity, never the event payload.
async function stream(res, scope, read, owner, listeners, stopped) {
  let timer, last, dirty = false, resume;
  const wake = () => {
    if (dirty) return;
    dirty = true;
    if (resume) {
      clearTimeout(timer);
      timer = setTimeout(resume, 220);
    }
  };
  const stop = () => resume?.();
  listeners.add(wake);
  res.once("close", stop);
  stopped.addEventListener("abort", stop);
  try {
    while (!res.destroyed && !stopped.aborted) {
      dirty = false;
      owner.assertHeld();
      const data = JSON.stringify(await read(scope));
      if (res.destroyed || stopped.aborted) break;
      if (Buffer.byteLength(data) > 128 * 1024) throw Error("Activity too large");
      if (!res.headersSent) res.writeHead(200, {
        "content-type": "application/x-ndjson", "cache-control": "no-store", connection: "close",
      });
      // A blank line is a heartbeat. A slow reader reconnects to the latest
      // projection instead of building up a queue of obsolete text fragments.
      if (res.writableNeedDrain) break;
      res.write((data === last ? "" : data) + "\n");
      last = data;
      await new Promise(resolve => {
        resume = resolve;
        timer = setTimeout(resolve, dirty ? 220 : 3000);
      });
      clearTimeout(timer);
      resume = undefined;
    }
  } finally {
    clearTimeout(timer);
    res.off("close", stop);
    stopped.removeEventListener("abort", stop);
    listeners.delete(wake);
    if (!res.writableEnded && !res.destroyed) {
      if (res.headersSent) res.end();
      else send(res, 409);
    }
  }
}

async function serve(req, res, dashboard, owner, listeners, stopped) {
  owner.assertHeld();
  if (!dashboard) return send(res, 503);
  if (req.method === "GET" && req.url === "/v1/snapshot")
    return send(res, 200, await dashboard.snapshot());
  const work = req.url === "/v1/workspace" && dashboard.owner;
  const participants = req.url === "/v1/participants";
  const notices = req.url === "/v3/notices";
  const activity = req.url === "/v1/activity";
  const limit = work ? 196608 : 8192;
  if (req.method !== "POST" || (!work && !participants && !notices && !activity && req.url !== "/v1/command"))
    return send(res, 404);
  if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json")
    return send(res, 415);
  if (Number(req.headers["content-length"]) > limit) return send(res, 413);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) return send(res, 413);
    chunks.push(chunk);
  }
  let command;
  try {
    command = JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    return send(res, 400);
  }
  owner.assertHeld();
  if (participants) return send(res, 200, await dashboard.participants(command));
  if (notices) return send(res,200,await dashboard.notices(command));
  if (activity) return stream(res, command, dashboard.activity(req.headers["x-mm-speech"] === "1"), owner, listeners, stopped);
  if (work) return send(res, 200, await work.request(command));
  return send(res, 200, { outcome: await dashboard.command(command) });
}

// Take the same Linux process lock used by Studio state *before* opening
// another engine. A crash may leave a socket inode, but cannot retain flock.
export async function reserveRoam() {
  const parent = join(homedir(), ".config");
  const dir = join(parent, "pi-micromanager");
  const socket = join(dir, "roam.sock");
  if (Buffer.byteLength(socket) > 107) throw Error("Roam socket path is too long");
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const stat = lstatSync(parent);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o022))
    throw Error("Roam requires a private or read-only parent configuration directory");
  const owner = await acquireStateOwner(dir);
  let dashboard;
  const listeners = new Set();
  const stopped = new AbortController();
  const pending = new Set();
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, (req, res) => {
    const job = serve(req, res, dashboard, owner, listeners, stopped.signal)
      .catch(() => { if (!res.headersSent) send(res, 503); })
      .finally(() => pending.delete(job));
    pending.add(job);
  });
  server.setTimeout(10000);
  async function close() {
    const ownerOps = dashboard?.owner;
    dashboard = undefined;
    stopped.abort();
    if (server.listening) await new Promise((done) => server.close(done));
    // A disconnect does not cancel a command already admitted to the host.
    await Promise.allSettled(pending);
    await ownerOps?.drain();
    await owner.release();
  }
  try {
    const old = lstatSync(socket, { throwIfNoEntry: false });
    if (old) {
      if (!old.isSocket() || old.uid !== process.getuid()) throw Error("Unsafe Roam socket path");
      // An active listener outside our lock protocol must never be displaced.
      const probe = createConnection(socket);
      try {
        await once(probe, "connect", { signal: AbortSignal.timeout(1000) });
        throw Error("Roam socket already in use");
      } catch (error) {
        if (error.code !== "ECONNREFUSED") throw error;
      } finally {
        probe.destroy();
      }
      unlinkSync(socket);
    }
    server.listen(socket);
    await once(server, "listening");
    chmodSync(socket, 0o600);
    return {
      changed() {
        for (const wake of listeners) wake();
      },
      attach(engine, mode, notify) {
        dashboard = roamDashboard(engine, mode, notify);
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
