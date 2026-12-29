// Synchronous only inside the dedicated Windows worker. A retry here is a
// retry of observation/lock acquisition, never of the protected callback.
import { execFile, execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { probeDecision } from "../dist/core/verification-lane.js";
import { performance } from "node:perf_hooks";

export const contended = Symbol("verified lock contention");
export function waitForSlot({
  current,
  probe,
  lock,
  execute,
  now = () => performance.now(),
  sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
  budget = Infinity,
}) {
  const until = now() + budget;
  const check = () => {
    current();
    if (!(now() < until)) throw Error("GPU admission expired before launch; reconcile contention");
  };
  const decision = (exclusive) => {
    check();
    const status = probe();
    check();
    const result = probeDecision(status, exclusive);
    if (result === "stop") throw Error("GPU availability unknown");
    return result;
  };
  for (;;) {
    if (decision(false) === "lock") {
      const result = lock(() => {
        if (decision(true) !== "execute") return contended;
        // An exception, nonzero result or unknown exit never reaches the loop.
        return { value: execute() };
      });
      if (result !== contended) return result.value;
    }
    check();
    sleep(Math.min(2000, Math.max(0, until - now())));
  }
}

// Probe the reviewed comparison mutex, target processes and Windows engine
// counters. This is not the execution lease. The pinned sampler must acquire
// the same Windows mutex again and guard the PID for each individual trial.
const script = String.raw`
$ErrorActionPreference = 'Stop'
$mutex = [Threading.Mutex]::new($false, 'Global\Aspirin3D_HYB_compare')
try {
  if (-not $mutex.WaitOne(0)) { 'busy'; return }
  try {
    if (Get-Process | Where-Object { $_.ProcessName -in @('render_cli','devapp','vk_gltf_renderer') }) { 'busy'; return }
    $engines = @(Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -OperationTimeoutSec 4)
    if ($engines.Count -eq 0) { throw 'No counters' }
    foreach ($item in $engines) {
      if ($null -eq $item.UtilizationPercentage) { throw 'Unknown load' }
      if ([double]$item.UtilizationPercentage -gt 0) { 'busy'; return }
    }
    'free'
  } finally { $mutex.ReleaseMutex() }
} finally { $mutex.Dispose() }`;
export function gpuProbe(repo, asynchronous = false) {
  const options = {
    env: { PATH: "/usr/bin:/bin", WSL_INTEROP: process.env.WSL_INTEROP },
    encoding: "utf8",
    timeout: 10_000,
    maxBuffer: 8192,
    stdio: ["ignore", "pipe", "pipe"],
  };
  const cwd = execFileSync("/usr/bin/wslpath", ["-w", repo], options).trim();
  if (!/^[A-Z]:\\/i.test(cwd) || /[\r\n\0]/.test(cwd)) throw Error("Invalid GPU probe root");
  const command =
    "$ErrorActionPreference='Stop'; Set-Location -LiteralPath '" + cwd.replaceAll("'", "''") + "';" + script;
  const file = "/mnt/c/Program Files/PowerShell/7/pwsh.exe";
  const args = [
    "-NoProfile",
    "-NonInteractive",
    "-EncodedCommand",
    Buffer.from(command, "utf16le").toString("base64"),
  ];
  const unavailable = () => Error("Windows GPU conflict check unavailable; reconcile, do not replay");
  if (asynchronous)
    return () =>
      new Promise((resolve, reject) => {
        execFile(file, args, options, (error, out, err) =>
          error || err.trim() ? reject(unavailable()) : resolve(out.trim()),
        );
      });
  return () => {
    try {
      return execFileSync(file, args, options).trim();
    } catch {
      throw unavailable();
    }
  };
}

// Production current() enforces the original Run deadline and cancellation.
// Do not charge a separate timeout for another authorized job in the FIFO.
// The FIFO still protects all transfers and builds. Do not enter it just to
// sleep. Re-acquire at its tail if a queued GPU candidate finds contention.
export function gpuQueue(enqueue, { now = () => performance.now(), sleep = delay, budget = Infinity } = {}) {
  let pending = 0;
  return async (current, probe, job) => {
    if (pending >= 32) throw Error("GPU admission at capacity");
    pending++;
    try {
      let blockedAt;
      const ready = async () => {
        current();
        const status = await probe();
        current();
        if (status !== "free" && status !== "busy") throw Error("GPU availability unknown; do not replay");
        if (blockedAt !== undefined && now() - blockedAt >= budget)
          throw Error("GPU wait expired before reservation");
        if (status === "busy") blockedAt ??= now();
        return status === "free";
      };
      for (;;) {
        if (await ready()) {
          const result = await enqueue(current, async () =>
            (await ready()) ? { value: await job() } : contended,
          );
          if (result !== contended) return result.value;
        }
        await sleep(2000);
      }
    } finally {
      pending--;
    }
  };
}
