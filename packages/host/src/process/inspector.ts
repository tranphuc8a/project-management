import { readdirSync, readFileSync } from 'node:fs';
import { singleFlightLatest, yieldToEventLoop } from '../scheduling';

/**
 * Read-only view of one operating-system process.
 *
 * `startTicks` (clock ticks since boot, from `/proc/<pid>/stat`) is the stable identity
 * component: a pid that was recycled by the kernel always has a different value.
 * `startedAt` is derived from it and is only accurate to about a second.
 */
export interface ProcessInfo {
  pid: number;
  ppid: number;
  startTicks: number;
  /** Wall-clock start (epoch ms), derived from boot time + `startTicks`. Approximate. */
  startedAt: number;
  /** Kernel process name (`comm`, at most 15 characters). */
  name: string;
  /** `argv[0]` when the command line is readable, otherwise the kernel name. */
  command: string;
  args: string[];
  /** Single-letter kernel state (`R`, `S`, `D`, `T`, `Z`, ...). */
  state: string;
  uid?: number;
  user?: string;
  threads: number;
  rssBytes: number;
  /** Cumulative CPU time (user + system) in milliseconds. */
  cpuTimeMs: number;
}

/** What a caller remembers about a process in order to recognise it again later. */
export interface ProcessIdentityRef {
  pid: number;
  /** Exact identity; preferred. */
  startTicks?: number | undefined;
  /** Approximate fallback (epoch ms, taken when the process was spawned). */
  startedAt?: number | undefined;
}

export type IdentityVerdict =
  | { status: 'match'; process: ProcessInfo }
  | { status: 'dead' }
  | { status: 'mismatch'; process: ProcessInfo; reason: string };

export interface ProcessInspector {
  list(): Promise<ProcessInfo[]>;
  get(pid: number): Promise<ProcessInfo | null>;
  /** The process and all its descendants, pre-order (root first). Empty when the root is gone. */
  listTree(pid: number): Promise<ProcessInfo[]>;
  /** Compares a remembered identity with the live process currently owning that pid. */
  verifyIdentity(identity: ProcessIdentityRef): Promise<IdentityVerdict>;
}

export class UnsupportedPlatformError extends Error {
  constructor(feature: string, platform: string) {
    super(`${feature} is not implemented for platform "${platform}" yet.`);
    this.name = 'UnsupportedPlatformError';
  }
}

/** Slack allowed between a spawn-time `startedAt` and the kernel start time (boot time is 1 s coarse). */
const START_TIME_FUTURE_SLACK_MS = 1_500;
/** A spawn-time timestamp is taken right after the spawn; allow generous scheduler lag. */
const START_TIME_MAX_LAG_MS = 15_000;

function isDeadState(state: string): boolean {
  return state === 'Z' || state === 'X';
}

/**
 * Pure identity comparison, shared by the live inspector and by callers that already hold a
 * process snapshot. A zombie counts as dead; a pid without any remembered start identity can
 * never be confirmed and is reported as a mismatch.
 */
export function matchIdentity(
  info: ProcessInfo | null,
  identity: ProcessIdentityRef,
): IdentityVerdict {
  if (info === null || info.pid !== identity.pid || isDeadState(info.state)) {
    return { status: 'dead' };
  }
  if (identity.startTicks !== undefined) {
    return identity.startTicks === info.startTicks
      ? { status: 'match', process: info }
      : {
          status: 'mismatch',
          process: info,
          reason: `pid ${info.pid} now has start time ${info.startTicks}, expected ${identity.startTicks}`,
        };
  }
  if (identity.startedAt !== undefined) {
    const skew = identity.startedAt - info.startedAt;
    return skew >= -START_TIME_FUTURE_SLACK_MS && skew <= START_TIME_MAX_LAG_MS
      ? { status: 'match', process: info }
      : {
          status: 'mismatch',
          process: info,
          reason: `pid ${info.pid} started ${Math.round(skew / 1000)}s away from the recorded start`,
        };
  }
  return { status: 'mismatch', process: info, reason: 'the remembered identity has no start time' };
}

export interface LinuxProcessInspectorOptions {
  /** Mount point of procfs; overridable for fixtures. Default `/proc`. */
  procRoot?: string;
  /** `getconf CLK_TCK`; 100 on every mainstream Linux kernel. */
  clockTicksPerSecond?: number;
  /** `/etc/passwd`-style file used to resolve uids to names. Default `/etc/passwd`. */
  passwdPath?: string;
}

const PAGE_SIZE_BYTES = 4096;

/** Processes read between two yields to the event loop (about 2-3 ms of synchronous work). */
const PIDS_PER_SLICE = 24;

/** Returns the `starttime` field (clock ticks since boot) of a live process, if readable. */
export function readProcessStartTicks(pid: number, procRoot = '/proc'): number | undefined {
  try {
    const parsed = parseStat(readFileSync(`${procRoot}/${pid}/stat`, 'utf8'));
    return parsed?.startTicks;
  } catch {
    return undefined;
  }
}

interface ParsedStat {
  pid: number;
  name: string;
  state: string;
  ppid: number;
  utime: number;
  stime: number;
  threads: number;
  startTicks: number;
  rssPages: number;
}

function parseStat(raw: string): ParsedStat | null {
  const open = raw.indexOf('(');
  const close = raw.lastIndexOf(')');
  if (open < 0 || close < open) return null;
  const pid = Number(raw.slice(0, open).trim());
  const rest = raw
    .slice(close + 1)
    .trim()
    .split(/\s+/);
  // rest[0] is field 3 (state); field n lives at rest[n - 3].
  const field = (n: number) => Number(rest[n - 3]);
  const state = rest[0];
  const parsed = {
    pid,
    name: raw.slice(open + 1, close),
    state: state ?? '?',
    ppid: field(4),
    utime: field(14),
    stime: field(15),
    threads: field(20),
    startTicks: field(22),
    rssPages: field(24),
  };
  const numeric = [parsed.pid, parsed.ppid, parsed.utime, parsed.stime, parsed.startTicks];
  return state !== undefined && numeric.every(Number.isFinite) ? parsed : null;
}

/**
 * Process inspection backed by procfs. procfs reads are served from kernel memory, so synchronous
 * reads are far cheaper than a thread-pool round trip per file (a full listing is ~300 x 3 files).
 * Every read tolerates a process vanishing mid-way.
 */
export class LinuxProcessInspector implements ProcessInspector {
  private readonly procRoot: string;
  private readonly clockTicks: number;
  private readonly passwdPath: string;
  private bootTimeMs: number | undefined;
  private users: Map<number, string> | undefined;

  constructor(options: LinuxProcessInspectorOptions = {}) {
    this.procRoot = options.procRoot ?? '/proc';
    this.clockTicks = options.clockTicksPerSecond ?? 100;
    this.passwdPath = options.passwdPath ?? '/etc/passwd';
  }

  /**
   * Every live process. Concurrent callers share scans (`singleFlightLatest`: each still gets a
   * snapshot taken after its call) and a scan yields to the event loop every few processes.
   */
  readonly list: () => Promise<ProcessInfo[]> = singleFlightLatest(() => this.scan());

  private async scan(): Promise<ProcessInfo[]> {
    let entries: string[];
    try {
      entries = readdirSync(this.procRoot);
    } catch {
      return [];
    }
    const infos: ProcessInfo[] = [];
    let scanned = 0;
    for (const entry of entries) {
      if (!/^\d+$/.test(entry)) continue;
      if (++scanned % PIDS_PER_SLICE === 0) await yieldToEventLoop();
      const info = this.read(Number(entry));
      if (info !== null) infos.push(info);
    }
    return infos.sort((left, right) => left.pid - right.pid);
  }

  async get(pid: number): Promise<ProcessInfo | null> {
    return this.read(pid);
  }

  async listTree(pid: number): Promise<ProcessInfo[]> {
    return collectTree(await this.list(), pid);
  }

  async verifyIdentity(identity: ProcessIdentityRef): Promise<IdentityVerdict> {
    return matchIdentity(this.read(identity.pid), identity);
  }

  private read(pid: number): ProcessInfo | null {
    if (!Number.isInteger(pid) || pid <= 0) return null;
    const base = `${this.procRoot}/${pid}`;
    let stat: ParsedStat | null;
    try {
      stat = parseStat(readFileSync(`${base}/stat`, 'utf8'));
    } catch {
      return null;
    }
    if (stat === null || stat.pid !== pid) return null;

    const [executable, ...args] = this.readCommandLine(base);
    const info: ProcessInfo = {
      pid,
      ppid: stat.ppid,
      startTicks: stat.startTicks,
      startedAt: Math.round(this.getBootTimeMs() + (stat.startTicks * 1000) / this.clockTicks),
      name: stat.name,
      command: executable !== undefined && executable.length > 0 ? executable : stat.name,
      args,
      state: stat.state,
      threads: Number.isFinite(stat.threads) ? stat.threads : 1,
      rssBytes: Number.isFinite(stat.rssPages) ? Math.max(0, stat.rssPages) * PAGE_SIZE_BYTES : 0,
      cpuTimeMs: Math.round(((stat.utime + stat.stime) * 1000) / this.clockTicks),
    };
    const ids = this.readIdentity(base);
    if (ids.uid !== undefined) info.uid = ids.uid;
    if (ids.user !== undefined) info.user = ids.user;
    return info;
  }

  private getBootTimeMs(): number {
    if (this.bootTimeMs === undefined) {
      try {
        const match = /^btime\s+(\d+)/m.exec(readFileSync(`${this.procRoot}/stat`, 'utf8'));
        this.bootTimeMs = match?.[1] === undefined ? Date.now() : Number(match[1]) * 1000;
      } catch {
        this.bootTimeMs = Date.now();
      }
    }
    return this.bootTimeMs;
  }

  private readCommandLine(base: string): string[] {
    try {
      const raw = readFileSync(`${base}/cmdline`, 'utf8');
      return raw.length === 0 ? [] : raw.replace(/\0$/, '').split('\0');
    } catch {
      return [];
    }
  }

  private readIdentity(base: string): { uid?: number; user?: string } {
    try {
      const match = /^Uid:\s+(\d+)/m.exec(readFileSync(`${base}/status`, 'utf8'));
      if (match?.[1] === undefined) return {};
      const uid = Number(match[1]);
      const user = this.getUsers().get(uid);
      return user === undefined ? { uid } : { uid, user };
    } catch {
      return {};
    }
  }

  private getUsers(): Map<number, string> {
    if (this.users === undefined) {
      const map = new Map<number, string>();
      try {
        for (const line of readFileSync(this.passwdPath, 'utf8').split('\n')) {
          const [name, , uid] = line.split(':');
          if (name && uid !== undefined && /^\d+$/.test(uid) && !map.has(Number(uid))) {
            map.set(Number(uid), name);
          }
        }
      } catch {
        // no passwd file: users stay unresolved
      }
      this.users = map;
    }
    return this.users;
  }
}

/** Pre-order descendants of `rootPid` (root first) from a flat snapshot. */
export function collectTree(all: readonly ProcessInfo[], rootPid: number): ProcessInfo[] {
  const byPid = new Map(all.map((info) => [info.pid, info]));
  const root = byPid.get(rootPid);
  if (!root) return [];
  const children = new Map<number, ProcessInfo[]>();
  for (const info of all) {
    if (info.pid === info.ppid) continue;
    const siblings = children.get(info.ppid);
    if (siblings) siblings.push(info);
    else children.set(info.ppid, [info]);
  }
  const ordered: ProcessInfo[] = [];
  const seen = new Set<number>();
  const visit = (info: ProcessInfo) => {
    if (seen.has(info.pid)) return;
    seen.add(info.pid);
    ordered.push(info);
    for (const child of children.get(info.pid) ?? []) visit(child);
  };
  visit(root);
  return ordered;
}

/** Pids of the ancestors of `pid` (parent first, nearest to farthest), from a snapshot. */
export function ancestorPids(all: readonly ProcessInfo[], pid: number): number[] {
  const byPid = new Map(all.map((info) => [info.pid, info]));
  const result: number[] = [];
  let current = byPid.get(pid);
  while (current && current.ppid > 0 && !result.includes(current.ppid)) {
    result.push(current.ppid);
    current = byPid.get(current.ppid);
  }
  return result;
}

/** Synchronous parent chain of `pid` (nearest first); used to protect the backend's own ancestry. */
export function readParentChain(pid: number, procRoot = '/proc'): number[] {
  const chain: number[] = [];
  let current = pid;
  for (let depth = 0; depth < 64; depth++) {
    let ppid: number;
    try {
      const stat = parseStat(readFileSync(`${procRoot}/${current}/stat`, 'utf8'));
      if (stat === null) break;
      ppid = stat.ppid;
    } catch {
      break;
    }
    if (ppid <= 0 || chain.includes(ppid)) break;
    chain.push(ppid);
    current = ppid;
  }
  return chain;
}

export function createProcessInspector(
  platform: NodeJS.Platform = process.platform,
  options: LinuxProcessInspectorOptions = {},
): ProcessInspector {
  if (platform === 'linux') return new LinuxProcessInspector(options);
  throw new UnsupportedPlatformError('Process inspection', platform);
}
