import { slots } from "../core/parallel.js";
import { availableParallelism, freemem } from "node:os";

type ReadCounts = () => { running: number; uncertain: number };

// One pool per Studio workspace. Reserve synchronously before the first
// await in launch. Once launched, durable safety ledgers own the slot.
export class ParallelCapacity {
  private readonly readers = new Set<ReadCounts>();
  private pending = 0;
  constructor(
    private readonly ceiling: number,
    private readonly resources = () =>
      Math.min(
        availableParallelism(),
        Math.floor(freemem() / (512 * 1024 * 1024)),
      ),
  ) {}
  register(read: ReadCounts, signal: AbortSignal) {
    if (signal.aborted) return;
    this.readers.add(read);
    signal.addEventListener("abort", () => this.readers.delete(read), {
      once: true,
    });
  }
  // A launch reservation may overlap its ledger entry until launch resolves.
  // Only count the ledger in the display, never add that reservation twice.
  usage() {
    let running = 0, uncertain = 0;
    for (const read of this.readers) {
      const counts = read();
      running += counts.running;
      uncertain += counts.uncertain;
    }
    return { running, uncertain, limit: this.ceiling };
  }
  acquire(): undefined | (() => void) {
    const { running, uncertain } = this.usage();
    const used = this.pending + running + uncertain;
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
