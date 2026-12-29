import { recorder } from "./diagnostics.mjs";
import { demoHost } from "./demo.mjs";
import { workspace } from "./workspace.mjs";
import { ownerProjectChecks } from "../application/project-checks.mjs";
import { standaloneRecovery } from "./standalone-recovery.mjs";
import { localHost } from "./host.mjs";
import { reserveRoam } from "./roam-socket.mjs";

// Both entry points share one engine, socket ownership and shutdown lifecycle.
export async function executionHost(config, roam, refresh = () => {}) {
  const multi = !!config.projects;
  const demo = !config.project && !multi;
  const notify = () => {
    bridge?.changed();
    refresh();
  };
  const log = demo ? { record() {} } : recorder(config.state);
  const record = log.record;
  let engine, recovery, bridge;
  try {
    if (roam) bridge = await reserveRoam();
    engine = multi
      ? await workspace(config, notify, undefined, record, bridge ? ownerProjectChecks(config.state) : undefined)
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
    usage = process.cpuUsage();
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
  const attach = () => bridge?.attach(engine, multi ? "workspace" : demo ? "demo" : "standalone", notify);
  const close = async () => {
    clearInterval(timer);
    process.off("uncaughtExceptionMonitor", monitor);
    await bridge?.close();
    record("stop");
    recovery?.close();
    await engine.close();
  };
  return { engine, multi, demo, log, record, recovery, notify, attach, close };
}
