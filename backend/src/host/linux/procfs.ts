import fs from "node:fs";
import { execFileSync } from "node:child_process";
import type { ProcessInfo } from "../types.js";

/**
 * Process snapshot straight from /proc (research.md "Linux process
 * information"): no process is spawned per snapshot, and nothing depends on
 * the locale or version of `ps`.
 */
export interface ProcConstants {
  clockTicksPerSecond: number;
  pageSize: number;
  bootTimeMs: number;
}

let constants: ProcConstants | null = null;

function readConstants(): ProcConstants {
  const getconf = (name: string, fallback: number) => {
    try {
      return Number(execFileSync("getconf", [name], { encoding: "utf8" }).trim()) || fallback;
    } catch {
      return fallback;
    }
  };
  const btime = /^btime (\d+)$/m.exec(fs.readFileSync("/proc/stat", "utf8"));
  return {
    clockTicksPerSecond: getconf("CLK_TCK", 100),
    pageSize: getconf("PAGESIZE", 4096),
    bootTimeMs: btime ? Number(btime[1]) * 1000 : 0,
  };
}

/**
 * `/proc/<pid>/stat`. The command name sits in parentheses and may itself
 * contain spaces and parentheses, so the fields are counted from the last `)`.
 */
export function parseStat(text: string, c: ProcConstants): Omit<ProcessInfo, "commandLine"> | null {
  const open = text.indexOf("(");
  const close = text.lastIndexOf(")");
  if (open < 0 || close < open) return null;
  const pid = Number(text.slice(0, open).trim());
  // After the name: state ppid pgrp session tty_nr tpgid flags minflt cminflt majflt
  // cmajflt utime stime cutime cstime priority nice num_threads itrealvalue starttime vsize rss
  const f = text.slice(close + 2).trim().split(/\s+/);
  if (!Number.isInteger(pid) || f.length < 22) return null;
  const ticks = (value: string) => (Number(value) * 1000) / c.clockTicksPerSecond;
  return {
    pid,
    ppid: Number(f[1]),
    pgid: Number(f[2]),
    name: text.slice(open + 1, close),
    startedAt: Math.round(c.bootTimeMs + ticks(f[19])),
    cpuTimeMs: ticks(f[11]) + ticks(f[12]),
    memoryBytes: Number(f[21]) * c.pageSize,
  };
}

/** `/proc/<pid>/cmdline`: arguments separated by NUL; empty for kernel threads. */
export function parseCmdline(raw: string): string | null {
  const joined = raw.split("\0").filter(Boolean).join(" ");
  return joined === "" ? null : joined;
}

export function snapshotProcfs(): Promise<ProcessInfo[]> {
  const c = (constants ??= readConstants());
  const result: ProcessInfo[] = [];
  // Synchronous on purpose: /proc is generated in memory, so these reads never wait on a disk.
  for (const entry of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const stat = parseStat(fs.readFileSync(`/proc/${entry}/stat`, "utf8"), c);
      if (!stat) continue;
      let commandLine: string | null = null;
      try {
        commandLine = parseCmdline(fs.readFileSync(`/proc/${entry}/cmdline`, "utf8"));
      } catch {
        // Hidden from this user — the process itself is still listed.
      }
      result.push({ ...stat, commandLine });
    } catch {
      // Exited between listing /proc and reading it.
    }
  }
  return Promise.resolve(result);
}
