import { recorder, context, choice } from "./diagnostics.mjs";
import { snapshot } from "./diagnostic-export.mjs";
import Fastify from "fastify";
import websocket from "@fastify/websocket";
import files from "@fastify/static";
import { randomBytes } from "node:crypto";
import { createReadStream, existsSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { demoHost } from "./demo.mjs";
import { maxEncodedImage } from "./home-image.mjs";
import { workspace } from "./workspace.mjs";
import { standaloneRecovery } from "./standalone-recovery.mjs";
import { localHost } from "./host.mjs";
import { reserveRoam } from "./roam-socket.mjs";

const allowed = new Set([
  "auto.propose",
  "auto.proposal",
  "auto.acceptProposal",
  "act",
  "create",
  "agents.history",
  "agents.command",
  "auto.permission.decide",
  "auto.start",
  "auto.pause",
  "auto.configure",
  "auto.quick.configure",
  "auto.quick.start",
  "auto.quick.cancel",
  "auto.screenshot.preview",
  "auto.journal.local.read",
  "auto.worktree.preview",
  "auto.worktree.create",
]);
export async function openStudio(config, port = 0, { roam = false } = {}) {
  const app = Fastify({ bodyLimit: 256000 }),
    peers = new Set(),
    secret = randomBytes(32).toString("hex");
  const multi = !!config.projects;
  const demo = !config.project && !multi;
  const notify = () => {
    bridge?.changed();
    for (const socket of peers)
      if (socket.readyState === 1 && socket.bufferedAmount < 4096)
        socket.send("refresh");
  };
  const log = demo ? { record() {} } : recorder(config.state);
  const record = log.record;
  let engine, recovery, bridge;
  try {
    if (roam) bridge = await reserveRoam();
    engine = multi
      ? await workspace(config, notify, undefined, record)
      : demo
        ? demoHost()
        : await localHost(config, notify, record);
    if (!multi && !demo) recovery = standaloneRecovery(config);
  } catch (error) {
    record("startup.error", { error });
    await bridge?.close();
    await engine?.close();
    throw error;
  }
  record("start");
  let last = Date.now(),
    usage = process.cpuUsage(),
    collecting = false;
  const monitor = (error) => record("crash", { error });
  const sample = () => {
    const now = Date.now(),
      cpu = process.cpuUsage(),
      memory = process.memoryUsage();
    record("sample", {
      rss: memory.rss,
      heap: memory.heapUsed,
      lag: Math.max(0, now - last - 60000),
      cpuMs: Math.round(
        (cpu.user + cpu.system - usage.user - usage.system) / 1000,
      ),
    });
    last = now;
    usage = cpu;
  };
  const timer = demo ? undefined : setInterval(sample, 60000).unref();
  if (!demo) process.on("uncaughtExceptionMonitor", monitor);
  const { request } = engine;
  Object.assign(app, { secret, workspace: engine.workspace });
  app.addHook("onClose", async () => {
    clearInterval(timer);
    process.off("uncaughtExceptionMonitor", monitor);
    await bridge?.close();
    record("stop");
    recovery?.close();
    await engine.close();
  });
  app.addHook("onRequest", async (req, res) => {
    res.headers({
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "content-security-policy":
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
      "x-content-type-options": "nosniff",
    });
    if (
      req.headers.host !== app.authority ||
      (req.headers.origin && req.headers.origin !== "http://" + app.authority)
    )
      return res.code(403).send();
    if (
      req.method === "POST" &&
      req.headers.authorization !== "Bearer " + secret
    )
      return res.code(403).send();
  });
  await app.register(websocket, { options: { maxPayload: 256 } });
  app.get("/events", { websocket: true }, (socket) => {
    const timer = setTimeout(() => socket.close(), 4000);
    socket.once("message", (data) => {
      if (data.toString() !== secret) return socket.close();
      clearTimeout(timer);
      record("socket.open");
      peers.add(socket);
      socket.send("refresh");
    });
    socket.on("close", () => {
      clearTimeout(timer);
      if (peers.delete(socket)) record("socket.close");
    });
  });
  if (multi) {
    let previews = 0;
    app.post("/api/project-media", async (req, res) => {
      if (previews >= 2) return res.code(429).send();
      previews++;
      try {
        const { bytes, commit } = await engine.projectMedia(req.body?.project, req.body?.path);
        return res.type("application/octet-stream")
          .header("x-artifact-commit", commit)
          .header("content-disposition", "attachment")
          .send(bytes);
      } catch {
        return res.code(404).send();
      } finally {
        previews--;
      }
    });
  }
  const operation = async (req, res, op = req.params.op) =>
    context.run(randomBytes(8).toString("hex"), async () => {
      const i = req.body;
      const began = Date.now();
      const event = {
        op,
        action: req.headers["x-studio-action"],
        project: i?.project ?? i?.current,
        workflowId: i?.workflowId,
        taskId: i?.taskId,
        runId: i?.runId,
      };
      const noisy = ["overview", "snapshot", "diagnostics.event", "recovery.read", "recovery.write"].includes(op);
      if (!noisy) record("api.begin", event);
      res.header("x-studio-trace", context.getStore());
      let failed = false;
      try {
        if (!i || typeof i !== "object" || Array.isArray(i))
          throw Error("Object required");
        if (multi && op === "diagnostics.event") {
          const kind = choice(
            i.kind,
            "browser.click browser.error browser.rejection browser.disconnect browser.network",
          );
          if (kind)
            record(kind, {
              action: i.action,
              name: i.name,
              frames: i.frames,
              control: i.control,
              width: i.width,
              height: i.height,
              clientTime: i.clientTime,
              op: i.op,
            });
          return {};
        }
        if (multi && op === "diagnostics.ask")
          return await engine.diagnostics.ask(i);
        if (
          !demo &&
          (op === "diagnostics.zip" || (multi && op === "diagnostics.preview"))
        ) {
          if (collecting) throw Error("Diagnostic export already running.");
          collecting = true;
          try {
            const zip = op === "diagnostics.zip";
            const data = await snapshot(
              config.state,
              multi ? engine.diagnosticProjects() : [""],
              log.dropped,
              zip,
            );
            if (zip)
              return res
                .type("application/zip")
                .header(
                  "Content-Disposition",
                  'attachment; filename="studio-diagnostics.zip"',
                )
                .send(Buffer.from(data));
            return engine.diagnostics.preview(data, i.lang, i.view);
          } finally {
            collecting = false;
          }
        }
        if (multi) return await engine.execute(op, i);
        if (op === "recovery.read") return recovery?.read() ?? { enabled: false };
        if (op === "recovery.write" && recovery) return recovery.write(i);
        if (op === "snapshot") {
          const workflows = await request("list", null),
            quick = await request("auto.quick.status", i.requestId && !demo ? { requestId: i.requestId } : null);
          const workflow = i.workflowId
            ? workflows.find((w) => w.definition.id === i.workflowId)
            : workflows[0];
          const scope = { workflowId: workflow?.definition.id };
          const state = {
            demo,
            project: engine.label,
            models: engine.models,
            destinations: engine.destinations,
            quick,
            workflows: workflows.map((w) => ({
              id: w.definition.id,
              title: w.definition.title,
            })),
            workflow,
          };
          if (!workflow) return state;
          const [auto, permissions, runs, journal] = await Promise.all([
            request("auto.status", scope),
            request("auto.permissions", scope),
            request("agents.list", { view: "all" }),
            request("auto.journal", scope),
          ]);
          return {
            ...state,
            auto,
            permissions,
            runs: runs.filter((r) => r.workflowId === scope.workflowId),
            journal,
          };
        }
        if (op === "diff" && !demo)
          return { text: await engine.diff(i.workflowId, i.runId) };
        if (!allowed.has(op)) throw Error("Unsupported operation");
        // An unversioned client can still create the initial settings but
        // cannot overwrite a configuration that another tab has saved.
        if (!demo && op === "auto.configure" && i.expectedGeneration === undefined)
          i.expectedGeneration = null;
        if (!demo && op === "auto.quick.configure" && i.expectedProfileVersion === undefined)
          i.expectedProfileVersion = null;
        // The standalone browser must bind both scheduling actions to the
        // version the operator saw. Enforce this even for cached clients.
        if (!demo && (op === "auto.start" || op === "auto.pause") &&
            !Number.isSafeInteger(i.expectedGeneration))
          throw Error("Missing scheduling generation. Refresh and confirm again.");
        if (
          op === "act" &&
          !demo &&
          ![
            "request_intervention",
            "resume_after_diagnosis",
            "cancel_amendment",
            "extend_qc_budget",
            "resolve_cascade",
          ].includes(i.action?.type)
        )
          throw Error("Simulation is disabled");
        if (op === "agents.command" || op === "agents.history") {
          const runs = await request("agents.list", { view: "all" });
          if (
            !runs.some(
              (r) =>
                r.workflowId === i.workflowId &&
                r.taskId === i.taskId &&
                r.runId === i.runId &&
                r.sessionId === i.sessionId &&
                r.sessionId,
            )
          )
            throw Error("Run target mismatch");
        }
        const result = await request(op, i);
        if (
          ![
            "auto.proposal",
            "agents.history",
            "auto.screenshot.preview",
            "auto.journal.local.read",
          ].includes(op)
        )
          notify();
        return result ?? {};
      } catch (e) {
        failed = true;
        record("api.error", {
          ...event,
          error: e,
          ms: Date.now() - began,
          status: 400,
        });
        return res
          .code(400)
          .send({ error: e?.message?.slice(0, 600) ?? "Request failed" });
      } finally {
        const ms = Date.now() - began;
        if (!failed && (!noisy || ms > 1000))
          record("api.end", { ...event, ms, status: res.statusCode });
      }
    });
  app.post("/api/:op", (req, res) => operation(req, res));
  if (recovery) app.post("/api/recovery.write", { bodyLimit: 1600000 },
    (req, res) => operation(req, res, "recovery.write"));
  if (multi) app.post("/api/plan", { bodyLimit: 256000 + maxEncodedImage },
    (req, res) => operation(req, res, "plan"));
  const root = fileURLToPath(new URL("../dist/studio", import.meta.url));
  if (multi) {
    // Fixed build outputs only. No file paths or workspace data in these routes.
    for (const file of ["home.js", "home.css", "diagram.js"]) {
      const asset = new URL("../dist/renderer/" + file, import.meta.url);
      app.get("/" + file, (_, res) => res
        .type(file.endsWith(".css") ? "text/css" : "text/javascript")
        .send(createReadStream(asset)));
    }
    app.get("/diagram.html", (_, res) => res
      .header("content-security-policy",
        "sandbox allow-scripts; default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'self'")
      .type("text/html; charset=utf-8")
      .send('<!doctype html><meta charset="utf-8"><body><script src="/diagram.js"></script></body>'));
    for (const [path, file, mime] of [
      ["/", "workspace.html", "text/html"],
      ["/diagnostics-ui.js", "diagnostics-ui.js", "text/javascript"],
      ["/workspace.js", "workspace.js", "text/javascript"],
      ["/home-ui.js", "home-ui.js", "text/javascript"],
      ["/supervision-ui.js", "supervision-ui.js", "text/javascript"],
    ])
      app.get(path, (_, res) =>
        res
          .type(mime + "; charset=utf-8")
          .send(readFileSync(new URL(file, import.meta.url))),
      );
  } else if (existsSync(root)) await app.register(files, { root });
  try {
    await app.listen({ host: "127.0.0.1", port });
    app.authority = "127.0.0.1:" + app.server.address().port;
    bridge?.attach(engine, multi ? "workspace" : demo ? "demo" : "standalone", notify);
    return app;
  } catch (e) {
    record("startup.error", { error: e });
    await app.close();
    throw e;
  }
}
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.umask(0o077);
  const roam = process.argv[2] === "--roam";
  if (process.argv.length > (roam ? 4 : 3)) throw Error("Usage: studio [--roam] [config]");
  const path = process.argv[roam ? 3 : 2];
  const config = path ? JSON.parse(readFileSync(path, "utf8")) : {};
  if (path && (!(config.project || config.projects) || !config.state))
    throw Error("Specify project and state");
  const app = await openStudio(config, Number(process.env.STUDIO_PORT || 0), { roam });
  console.log(
    "Studio " +
      (config.projects ? "workspace" : path ? "local-owner" : "demo") +
      " → http://" +
      app.authority +
      "/#" +
      app.secret,
  );
  const stop = async () => {
    for (const ws of app.websocketServer.clients) ws.terminate();
    await app.close();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
