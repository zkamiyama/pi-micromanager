import { slots } from "../core/parallel.js";
import { availableParallelism, freemem } from "node:os";

// One pool per Studio workspace. Reserve synchronously before the first
// await in launch. Once launched, durable safety ledgers own the slot.
export class ParallelCapacity {
  private readonly readers = new Set<() => number>();
  private pending = 0;
  constructor(
    private readonly ceiling: number,
    private readonly resources = () =>
      Math.min(
        availableParallelism(),
        Math.floor(freemem() / (512 * 1024 * 1024)),
      ),
  ) {}
  register(read: () => number, signal: AbortSignal) {
    if (signal.aborted) return;
    this.readers.add(read);
    signal.addEventListener("abort", () => this.readers.delete(read), {
      once: true,
    });
  }
  acquire(): undefined | (() => void) {
    let used = this.pending;
    for (const read of this.readers) used += read();
    if (slots(this.ceiling, this.resources(), used) === 0) return;
    this.pending++;
    let released = false;
    return () => {
      if (!released) {
        this.pending--;
        released = true;
      }
    };
  }
}
