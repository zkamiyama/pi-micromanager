// The owner host is the only writer to this private child pipe. Check each
// admission synchronously in the worker, even if the stop file could not be
// persisted. No command, path or grant comes from the renderer or model.
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomBytes } from "node:crypto";
import { readSync, writeSync } from "node:fs";

export function requireDeadline(deadline) {
  if (!Number.isSafeInteger(deadline) || Date.now() >= deadline)
    throw Error("Invalid or expired Windows Run deadline");
}
export function serveFence(socket, current) {
  socket.on("error", () => socket.destroy());
  let pending = Buffer.alloc(0);
  socket.on("data", (data) => {
    pending = Buffer.concat([pending, data]);
    if (pending.length < 16) return;
    if (pending.length !== 16) return socket.destroy();
    try {
      current();
      socket.write(pending);
      pending = Buffer.alloc(0);
    } catch {
      socket.destroy();
    }
  });
}
export function checkFence(deadline) {
  requireDeadline(deadline);
  // Bound the blocking exchange even if the host stalls. This helper runs
  // only on Linux, outside the actual Windows trial and its watchdog.
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
    stdio: ["ignore", "ignore", "ignore", 3],
    env: { PATH: "/usr/bin:/bin" },
    timeout: Math.max(1, Math.min(2500, deadline - Date.now())),
    killSignal: "SIGKILL",
  });
  requireDeadline(deadline);
  if (result.error || result.signal || result.status !== 0)
    throw Error("Lost Windows host admission; do not replay");
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const nonce = randomBytes(16),
    reply = Buffer.alloc(16);
  if (writeSync(3, nonce) !== nonce.length) throw Error("Short fence request");
  for (let pos = 0; pos < reply.length;) {
    const n = readSync(3, reply, pos, reply.length - pos, null);
    if (!n) throw Error("Fence disconnected");
    pos += n;
  }
  if (!nonce.equals(reply)) throw Error("Stale fence response");
}
