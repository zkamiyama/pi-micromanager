import Fastify from "fastify";
import websocket from "@fastify/websocket";
import files from "@fastify/static";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { demoHost } from "./demo.mjs";
import { workspace } from "./workspace.mjs";
import { localHost } from "./host.mjs";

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
export async function openStudio(config, port = 0) {
  const app = Fastify({ bodyLimit: 256000 }),
    peers = new Set(),
    secret = randomBytes(32).toString("hex");
  const multi = !!config.projects;
  const demo = !config.project && !multi;
  const notify = () => {
    for (const socket of peers)
      if (socket.readyState === 1 && socket.bufferedAmount < 4096)
        socket.send("refresh");
  };
  const engine = multi
    ? await workspace(config, notify)
    : demo
      ? demoHost()
      : await localHost(config, notify);
  const { request } = engine;
  Object.assign(app, { secret, workspace: engine.workspace });
  app.addHook("onClose", async () => {
    await engine.close();
  });
  app.addHook("onRequest", async (req, res) => {
    res.headers({
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "content-security-policy":
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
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
      peers.add(socket);
      socket.send("refresh");
    });
    socket.on("close", () => {
      clearTimeout(timer);
      peers.delete(socket);
    });
  });
  app.post("/api/:op", async (req, res) => {
    try {
      const op = req.params.op,
        i = req.body;
      if (!i || typeof i !== "object" || Array.isArray(i))
        throw Error("Object required");
      if (multi) return await engine.execute(op, i);
      if (op === "snapshot") {
        const workflows = await request("list", null),
          quick = await request("auto.quick.status", null);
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
      if (
        op === "act" &&
        !demo &&
        ![
          "request_intervention",
          "resume_after_diagnosis",
          "cancel_amendment",
          "extend_qc_budget",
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
      return res.code(400).send({ error: e.message.slice(0, 600) });
    }
  });
  const root = fileURLToPath(new URL("../dist/studio", import.meta.url));
  if (multi) {
    for (const [path, file, mime] of [
      ["/", "workspace.html", "text/html"],
      ["/workspace.js", "workspace.js", "text/javascript"],
      ["/home-ui.js","home-ui.js","text/javascript"],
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
    return app;
  } catch (e) {
    await app.close();
    throw e;
  }
}
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.umask(0o077);
  const path = process.argv[2];
  const config = path ? JSON.parse(readFileSync(path, "utf8")) : {};
  if (path && (!(config.project || config.projects) || !config.state))
    throw Error("Specify project and state");
  const app = await openStudio(config, Number(process.env.STUDIO_PORT || 0));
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
