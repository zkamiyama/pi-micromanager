// Synchronous only inside the dedicated Windows worker. A retry here is a
// retry of observation/lock acquisition, never of the protected callback.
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

// Wait before reserving a job or invoking any Windows code. A rejected job
// releases the queue but never retries itself. The OS lock remains mandatory.
export function windowsQueue() {
  let active = false;
  const waiting = [];
  function pump() {
    if (active || !waiting.length) return;
    const entry = waiting.shift();
    clearInterval(entry.poll);
    active = true;
    Promise.resolve()
      .then(() => {
        entry.current();
        return entry.job();
      })
      .then(entry.resolve, entry.reject)
      .finally(() => {
        active = false;
        pump();
      });
  }
  return (current, job) =>
    new Promise((resolve, reject) => {
      current();
      if (waiting.length >= 32) throw Error("Windows queue at capacity");
      const entry = { current, job, resolve, reject };
      // The safety ledger's original deadline still applies while waiting.
      entry.poll = setInterval(() => {
        try {
          current();
        } catch (error) {
          clearInterval(entry.poll);
          const index = waiting.indexOf(entry);
          if (index >= 0) waiting.splice(index, 1);
          reject(error);
        }
      }, 500);
      waiting.push(entry);
      pump();
    });
}
