import os from "node:os";
import type { ProcessInfo } from "../host/types.js";
import { identityKey } from "./tree.js";

/**
 * CPU % from two samples of the same process (research.md "CPU and memory"):
 * CPU time used between them over wall time and logical CPUs — percent of the
 * whole machine, as Windows Task Manager shows it.
 */
export class CpuTracker {
  private previous = new Map<string, { cpuTimeMs: number; at: number }>();

  constructor(private readonly logicalCpus = os.availableParallelism()) {}

  /** Percentages keyed by `pid:startedAt`; null for a process seen for the first time. */
  sample(processes: ProcessInfo[], at: number): Map<string, number | null> {
    const current = new Map<string, { cpuTimeMs: number; at: number }>();
    const percent = new Map<string, number | null>();
    for (const info of processes) {
      const key = identityKey(info);
      current.set(key, { cpuTimeMs: info.cpuTimeMs, at });
      const before = this.previous.get(key);
      const elapsed = before ? at - before.at : 0;
      if (!before || elapsed <= 0) {
        percent.set(key, null);
        continue;
      }
      const used = ((info.cpuTimeMs - before.cpuTimeMs) / (elapsed * this.logicalCpus)) * 100;
      percent.set(key, Math.min(100, Math.max(0, Math.round(used * 10) / 10)));
    }
    // Only what was just seen is kept, so exited processes do not accumulate.
    this.previous = current;
    return percent;
  }
}
