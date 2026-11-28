import { readFile, statfs } from 'node:fs/promises';
import { cpus as osCpus, freemem, homedir, totalmem } from 'node:os';

/** A reading is a real number or an explicit reason it could not be read; never a guess. */
export type ProbeReading = { ok: true; value: number } | { ok: false; reason: string };

export interface SystemProbe {
  /** System-wide CPU use (0-100) since the previous call (or a short warm-up on the first). */
  cpuPercent(): Promise<ProbeReading>;
  /** Memory in use (0-100), counting reclaimable cache as available where the OS says so. */
  memoryPercent(): Promise<ProbeReading>;
  /** Used share (0-100) of the disk that holds the portal data. */
  diskPercent(): Promise<ProbeReading>;
}

export interface SystemProbeOptions {
  /** Directory whose file system is measured. Default: the user's home directory. */
  diskPath?: string;
  /** Where Linux exposes `stat` and `meminfo`. Default `/proc`. */
  procRoot?: string;
  platform?: NodeJS.Platform;
  /** Wait before the first CPU reading, which needs two snapshots. Default 100 ms. */
  warmupMs?: number;
}

interface CpuTimes {
  idle: number;
  total: number;
}

function failure(prefix: string, error: unknown): ProbeReading {
  const detail = error instanceof Error ? error.message : String(error);
  return { ok: false, reason: `${prefix}: ${detail}` };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function parseProcStat(content: string): CpuTimes {
  const line = content.split('\n').find((candidate) => /^cpu\s/.test(candidate));
  if (line === undefined) throw new Error('no aggregate cpu line');
  const fields = line.trim().split(/\s+/).slice(1).map(Number);
  if (fields.length < 4 || fields.some((field) => !Number.isFinite(field))) {
    throw new Error('malformed cpu line');
  }
  // user nice system idle iowait irq softirq steal (guest time is already inside user/nice)
  const [user = 0, nice = 0, system = 0, idle = 0, iowait = 0, irq = 0, softirq = 0, steal = 0] =
    fields;
  const idleTotal = idle + iowait;
  return { idle: idleTotal, total: user + nice + system + idleTotal + irq + softirq + steal };
}

function osCpuTimes(): CpuTimes {
  const cpus = osCpus();
  if (cpus.length === 0) throw new Error('the operating system reports no CPUs');
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
  }
  return { idle, total };
}

function parseMeminfo(content: string): number {
  const read = (key: string): number | undefined => {
    const match = new RegExp(`^${key}:\\s+(\\d+)\\s*kB`, 'm').exec(content);
    return match?.[1] === undefined ? undefined : Number(match[1]);
  };
  const total = read('MemTotal');
  const available = read('MemAvailable');
  if (total === undefined || total <= 0) throw new Error('MemTotal is missing');
  if (available === undefined) throw new Error('MemAvailable is missing');
  return ((total - available) / total) * 100;
}

/** Reads CPU, memory and disk use from the OS (`/proc` on Linux). Unreadable -> `ok: false`. */
export function createSystemProbe(options: SystemProbeOptions = {}): SystemProbe {
  const platform = options.platform ?? process.platform;
  const procRoot = options.procRoot ?? '/proc';
  const diskPath = options.diskPath ?? homedir();
  const warmupMs = options.warmupMs ?? 100;
  let previous: CpuTimes | undefined;

  const readCpuTimes = async (): Promise<CpuTimes> =>
    platform === 'linux' ? parseProcStat(await readFile(`${procRoot}/stat`, 'utf8')) : osCpuTimes();

  return {
    async cpuPercent() {
      try {
        if (previous === undefined) {
          previous = await readCpuTimes();
          await new Promise((resolve) => setTimeout(resolve, warmupMs));
        }
        const current = await readCpuTimes();
        const total = current.total - previous.total;
        const idle = current.idle - previous.idle;
        previous = current;
        if (total <= 0) return { ok: false, reason: 'No CPU time elapsed between two readings.' };
        return {
          ok: true,
          value: round(Math.min(Math.max(((total - idle) / total) * 100, 0), 100)),
        };
      } catch (error) {
        return failure('CPU use could not be read', error);
      }
    },

    async memoryPercent() {
      try {
        if (platform === 'linux') {
          return {
            ok: true,
            value: round(parseMeminfo(await readFile(`${procRoot}/meminfo`, 'utf8'))),
          };
        }
        const total = totalmem();
        if (total <= 0) throw new Error('total memory is unknown');
        return { ok: true, value: round(((total - freemem()) / total) * 100) };
      } catch (error) {
        return failure('Memory use could not be read', error);
      }
    },

    async diskPercent() {
      try {
        const stats = await statfs(diskPath);
        const used = Number(stats.blocks) - Number(stats.bfree);
        const usable = used + Number(stats.bavail);
        if (!(usable > 0)) throw new Error('the file system reports no capacity');
        return { ok: true, value: round((used / usable) * 100) };
      } catch (error) {
        return failure('Disk use could not be read', error);
      }
    },
  };
}
