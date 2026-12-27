// A failed trial can explain a blocker. It can never certify a measurement.
// No paths, flags, unbounded exception strings or child output cross the boundary.
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { digest } from "../dist/security/windows-broker.js";

export function watchdogFailure(text) {
  const matches = [
    ...text.matchAll(
      /^(?:Error: )?([^:\r\n]{1,80}): stage=(handshake|ram|launch|copy|private|free|logs|wait|exit(?:[a-f0-9]{8})?) samples=(\d{1,6}) state=(armed|sampling|exited|waiting) pid=(unknown|\d{1,10}) lastTicks=(\d{1,16})\r?$/gm,
    ),
  ];
  if (matches.length !== 1) return;
  const [, reason, stage, samples, state, pid, ticks] = matches[0];
  const base = { stage, samples: Number(samples), state, pid, lastTicks: Number(ticks) };
  if (
    !Number.isSafeInteger(base.lastTicks) ||
    (pid !== "unknown" && !(Number(pid) > 0 && Number(pid) <= 0xffffffff))
  )
    return;
  if (stage.startsWith("exit") && stage !== "exit") {
    const status = Number.parseInt(stage.slice(4), 16);
    if (
      reason !== "Renderer failed" ||
      !status ||
      state !== "sampling" ||
      !(Number(pid) > 0) ||
      !base.samples
    )
      return;
    return { ...base, stage: "exit", exitCode: status | 0 };
  }
  return base;
}
function requireMatch(ok) {
  if (!ok) throw Error("Unbound failed trial");
}
function bytes(path, limit) {
  const s = lstatSync(path);
  requireMatch(s.isFile() && s.nlink === 1 && s.size <= limit && realpathSync(path) === path);
  const raw = readFileSync(path);
  requireMatch(raw.length === s.size);
  return raw;
}
const json = (raw) => JSON.parse(raw.toString("utf8").replace(/^\uFEFF/, ""));
const recognized =
  /^vk(CreateInstance|CreateDevice) failed with error (VK_ERROR_(?:OUT_OF_HOST_MEMORY|OUT_OF_DEVICE_MEMORY|INITIALIZATION_FAILED|LAYER_NOT_PRESENT|EXTENSION_NOT_PRESENT|INCOMPATIBLE_DRIVER|FEATURE_NOT_PRESENT|DEVICE_LOST))!\r?$/gm;
export function failedTrial(root, watchdog, linked, flag) {
  requireMatch(
    watchdog?.stage === "exit" &&
      watchdog.state === "sampling" &&
      Number(watchdog.pid) > 0 &&
      watchdog.samples > 0 &&
      ["off", "on"].includes(flag),
  );
  const found = [];
  for (const series of ["a", "b", "c"])
    for (const side of ["control", "candidate"])
      for (const [run, phase] of ["Cold", "Warm1", "Warm2"].entries()) {
        const path = join(root, side + "-" + series, phase);
        if (existsSync(join(path, "monitor-failure.json")))
          found.push({ path, trial: { series, side, phase, run } });
      }
  requireMatch(found.length === 1);
  const { path, trial } = found[0];
  const file = (f, limit = 16384) => bytes(join(path, f), limit);
  const failure = json(file("monitor-failure.json")),
    requestBytes = file("request.json"),
    request = json(requestBytes);
  const candidate = trial.side === "candidate";
  requireMatch(
    Object.keys(trial).every((k) => failure[k] === trial[k] && request[k] === trial[k]) &&
      failure.requestHash === digest(requestBytes) &&
      request.flags.mode === 2 &&
      request.scg0 === (candidate && flag === "on") &&
      request.layerHash === linked.layer &&
      request.binary === (candidate ? linked.binary : linked.control) &&
      (!candidate || request.build.source === linked.source) &&
      JSON.stringify(watchdogFailure(failure.reason)) === JSON.stringify(watchdog),
  );
  const result = { ...trial, pid: Number(watchdog.pid), requestHash: failure.requestHash };
  if (existsSync(join(path, "monitor.json"))) {
    const raw = file("monitor.json", 2 * 1024 * 1024),
      m = json(raw);
    requireMatch(
      m.pid === result.pid &&
        Number.isInteger(m.exitCode) &&
        m.exitCode !== 0 &&
        (m.exitCode | 0) === m.exitCode &&
        (watchdog.exitCode === undefined || watchdog.exitCode === m.exitCode) &&
        Array.isArray(m.samples) &&
        m.samples.length === watchdog.samples &&
        m.samples.at(-1).seconds === watchdog.lastTicks / 1e7 &&
        m.samples.every(
          (s) =>
            Number.isSafeInteger(s.freeBytes) &&
            s.freeBytes > 0 &&
            Number.isSafeInteger(s.privateBytes) &&
            s.privateBytes > 0,
        ) &&
        Number.isFinite(m.seconds) &&
        m.seconds >= m.samples.at(-1).seconds &&
        m.seconds < 600,
    );
    Object.assign(result, {
      exitCode: m.exitCode,
      seconds: m.seconds,
      minFreeBytes: Math.min(...m.samples.map((s) => s.freeBytes)),
      peakPrivateBytes: Math.max(...m.samples.map((s) => s.privateBytes)),
      monitorHash: digest(raw),
    });
  } else {
    requireMatch(watchdog.exitCode !== undefined);
    result.exitCode = watchdog.exitCode;
  }
  if (existsSync(join(path, "err.txt"))) {
    const raw = file("err.txt", 1024 * 1024),
      matches = [...raw.toString("utf8").matchAll(recognized)];
    result.stderrHash = digest(raw);
    if (matches.length === 1) result.vulkan = { call: "vk" + matches[0][1], error: matches[0][2] };
  }
  return result;
}
