// One on-demand CPU worker per Studio. It sees text only over private pipes.
// Setup is a separate owner action. Serving never fetches dependencies.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const worker = fileURLToPath(new URL("./embeddinggemma.py", import.meta.url));
export const embeddingModel = "embeddinggemma-2-q4-daa72c51-search-256-v1";
export function unitVector(row) {
  return (
    Array.isArray(row) &&
    row.length === 256 &&
    row.every(Number.isFinite) &&
    Math.abs(Math.hypot(...row) - 1) < 0.001
  );
}

export function localEmbeddings({ enabled = true, home = homedir() } = {}) {
  const directory = join(
    home,
    ".local/share/pi-micromanager/embeddinggemma-2-q4-v1",
  );
  const installed = enabled && existsSync(directory);
  let child,
    pending,
    idle,
    closed = false,
    retryAt = 0;
  let tail = Promise.resolve(),
    count = 0;
  function status() {
    if (!enabled || closed) return "disabled";
    if (!installed) return "keyword";
    return Date.now() < retryAt ? "unavailable" : "local";
  }
  function stop() {
    clearTimeout(idle);
    const current = child;
    child = undefined;
    current?.kill("SIGKILL");
    pending?.reject(new Error("Memory encoder stopped"));
    pending = undefined;
  }

  function start() {
    const proc = spawn("python3", ["-I", "-B", "-S", worker, "serve"], {
      cwd: home,
      env: {
        HOME: home,
        PATH: (process.env.PATH ?? "/usr/bin:/bin")
          .split(":")
          .filter(isAbsolute)
          .join(":"),
        LANG: "C.UTF-8",
      },
      stdio: ["pipe", "pipe", "ignore"],
    });
    child = proc;
    const failed = () => {
      if (child === proc) stop();
    };
    proc.on("error", failed);
    proc.once("exit", failed);
    proc.stdin.on("error", failed);
    proc.stdout.on("error", failed);
    let buffer = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => {
      if (child !== proc) return;
      buffer += chunk;
      if (!pending || buffer.length > 96000) return failed();
      if (!buffer.includes("\n")) return;
      try {
        const rows = JSON.parse(buffer);
        if (
          !Array.isArray(rows) ||
          rows.length !== pending.size ||
          !rows.every(unitVector)
        )
          return failed();
        buffer = "";
        pending.resolve(rows);
        pending = undefined;
      } catch {
        failed();
      }
    });
  }

  function send(kind, texts) {
    return new Promise((resolve, reject) => {
      if (!child) return reject(new Error("Worker unavailable"));
      pending = { size: texts.length, resolve, reject };
      child.stdin.write(
        JSON.stringify({
          kind,
          texts: texts.map((text) => text.toWellFormed()),
        }) + "\n",
      );
    });
  }

  async function encode(query, documents, until) {
    if (status() !== "local" || Date.now() >= until)
      throw Error("Encoder unavailable");
    clearTimeout(idle);
    const timeout = setTimeout(stop, until - Date.now());
    const rows = [];
    try {
      if (!child) start();
      const [vector] = await send("query", [query]);
      for (let i = 0; i < documents.length; i += 8) {
        rows.push(...(await send("document", documents.slice(i, i + 8))));
        // Let a large first index make progress even on a slow CPU.
        if (Date.now() > until - 5000) break;
      }
      idle = setTimeout(stop, 120000);
      idle.unref();
      return { vector, rows, partial: rows.length < documents.length };
    } catch {
      retryAt = Date.now() + 60000;
      stop();
      if (rows.length) return { rows, partial: true };
      throw Error("Local semantic search unavailable");
    } finally {
      clearTimeout(timeout);
    }
  }

  return {
    status,
    async embed(query, documents) {
      if (count >= 4 || documents.length > 128) throw Error("Encoder busy");
      count++;
      const until = Date.now() + 20000;
      const result = tail.then(() => encode(query, documents, until));
      tail = result.catch(() => {});
      try {
        return await result;
      } finally {
        count--;
      }
    },
    close() {
      closed = true;
      stop();
    },
  };
}
