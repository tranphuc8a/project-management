import { createServer } from 'node:net';
import { readdirSync, readFileSync, readlinkSync } from 'node:fs';
import type { PortDriver } from '../host';
import { UnsupportedPlatformError } from '../process/inspector';
import { singleFlightLatest, yieldToEventLoop } from '../scheduling';

export interface TcpListener {
  port: number;
  /** Local address the socket is bound to (`0.0.0.0`, `127.0.0.1`, `::`, `::1`, ...). */
  address: string;
  family: 'tcp4' | 'tcp6';
  inode: number;
  /** Lowest pid holding the socket; null when no readable process owns it (missing permission). */
  pid: number | null;
  /** Every pid holding the socket (forked children share listening sockets). */
  pids: number[];
}

export interface ListenerSnapshot {
  listeners: TcpListener[];
  /** Processes whose file descriptors could not be read; their sockets may show `pid: null`. */
  unreadableProcesses: number;
}

export interface PortInspector extends PortDriver {
  listListeners(): Promise<ListenerSnapshot>;
}

export interface LinuxPortInspectorOptions {
  procRoot?: string;
  /** Hosts tried by `isAvailable`. Default `127.0.0.1` and `::`. */
  bindHosts?: readonly string[];
}

const LISTEN_STATE = '0A';

function reverseHexWord(word: string): string[] {
  const bytes: string[] = [];
  for (let index = word.length; index > 0; index -= 2) {
    bytes.push(word.slice(index - 2, index));
  }
  return bytes;
}

export function formatIpv4(hex: string): string {
  return reverseHexWord(hex)
    .map((byte) => parseInt(byte, 16))
    .join('.');
}

export function formatIpv6(hex: string): string {
  const bytes: number[] = [];
  for (let index = 0; index < 32; index += 8) {
    bytes.push(...reverseHexWord(hex.slice(index, index + 8)).map((byte) => parseInt(byte, 16)));
  }
  if (bytes.every((byte) => byte === 0)) return '::';
  if (bytes.slice(0, 10).every((byte) => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return `::ffff:${bytes.slice(12).join('.')}`;
  }
  const groups: number[] = [];
  for (let index = 0; index < 16; index += 2) {
    groups.push(((bytes[index] ?? 0) << 8) | (bytes[index + 1] ?? 0));
  }
  let bestStart = -1;
  let bestLength = 0;
  for (let start = 0; start < groups.length;) {
    if (groups[start] !== 0) {
      start += 1;
      continue;
    }
    let end = start;
    while (end < groups.length && groups[end] === 0) end += 1;
    if (end - start > bestLength) {
      bestStart = start;
      bestLength = end - start;
    }
    start = end;
  }
  const hexGroups = groups.map((group) => group.toString(16));
  if (bestLength < 2) return hexGroups.join(':');
  const head = hexGroups.slice(0, bestStart).join(':');
  const tail = hexGroups.slice(bestStart + bestLength).join(':');
  return `${head}::${tail}`;
}

interface RawListener {
  port: number;
  address: string;
  family: 'tcp4' | 'tcp6';
  inode: number;
}

/** Parses `/proc/net/tcp` or `/proc/net/tcp6` content, keeping only LISTEN sockets. */
export function parseProcNetTcp(content: string, family: 'tcp4' | 'tcp6'): RawListener[] {
  const result: RawListener[] = [];
  for (const line of content.split('\n').slice(1)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 10 || fields[3] !== LISTEN_STATE) continue;
    const [addressHex, portHex] = (fields[1] ?? '').split(':');
    const inode = Number(fields[9]);
    if (!addressHex || !portHex || !Number.isInteger(inode) || inode === 0) continue;
    const port = parseInt(portHex, 16);
    if (!Number.isInteger(port)) continue;
    result.push({
      port,
      address: family === 'tcp4' ? formatIpv4(addressHex) : formatIpv6(addressHex),
      family,
      inode,
    });
  }
  return result;
}

function readIfPresent(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

type BindOutcome = 'free' | 'busy' | 'unsupported';

function tryBind(port: number, host: string): Promise<BindOutcome> {
  return new Promise((resolve) => {
    const server = createServer();
    server.unref();
    server.once('error', (error: NodeJS.ErrnoException) => {
      const code = error.code;
      resolve(code === 'EAFNOSUPPORT' || code === 'EADDRNOTAVAIL' ? 'unsupported' : 'busy');
    });
    server.listen({ port, host, exclusive: true }, () => {
      server.close(() => resolve('free'));
    });
  });
}

export function assertValidPort(port: number): void {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new RangeError(`Port must be an integer between 1 and 65535, received ${port}.`);
  }
}

/** Processes scanned between two yields to the event loop (about 2-3 ms of synchronous work). */
const PIDS_PER_SLICE = 24;

/**
 * TCP port inspection from procfs (`/proc/net/tcp{,6}` + `/proc/<pid>/fd`). It never signals
 * or stops anything. Missing permission to read another user's file descriptors degrades to
 * `pid: null` instead of failing.
 */
export class LinuxPortInspector implements PortInspector {
  private readonly procRoot: string;
  private readonly bindHosts: readonly string[];

  constructor(options: LinuxPortInspectorOptions = {}) {
    this.procRoot = options.procRoot ?? '/proc';
    this.bindHosts = options.bindHosts ?? ['127.0.0.1', '::'];
  }

  /** Listening sockets without owners: cheap (two small reads), no per-process scan. */
  private async readRawListeners(): Promise<RawListener[]> {
    const v4 = readIfPresent(`${this.procRoot}/net/tcp`);
    const v6 = readIfPresent(`${this.procRoot}/net/tcp6`);
    return [...parseProcNetTcp(v4, 'tcp4'), ...parseProcNetTcp(v6, 'tcp6')];
  }

  /** Concurrent callers share scans (see `singleFlightLatest`); each still gets a fresh one. */
  readonly listListeners: () => Promise<ListenerSnapshot> = singleFlightLatest(() =>
    this.scanListeners(),
  );

  private async scanListeners(): Promise<ListenerSnapshot> {
    const raw = await this.readRawListeners();
    if (raw.length === 0) return { listeners: [], unreadableProcesses: 0 };

    const { owners, unreadable } = await this.mapInodesToPids(new Set(raw.map((l) => l.inode)));
    const listeners = raw
      .map((listener): TcpListener => {
        const pids = [...(owners.get(listener.inode) ?? [])].sort((a, b) => a - b);
        return { ...listener, pid: pids[0] ?? null, pids };
      })
      .sort((left, right) => left.port - right.port || left.family.localeCompare(right.family));
    return { listeners, unreadableProcesses: unreadable };
  }

  async inspectListeningPorts(): Promise<readonly { port: number; pid: number | null }[]> {
    const { listeners } = await this.listListeners();
    const seen = new Map<number, number | null>();
    for (const listener of listeners) {
      const existing = seen.get(listener.port);
      if (existing === undefined || (existing === null && listener.pid !== null)) {
        seen.set(listener.port, listener.pid);
      }
    }
    return [...seen.entries()].map(([port, pid]) => ({ port, pid }));
  }

  /** True when nothing listens on the port and a test bind on loopback (v4 and v6) succeeds. */
  async isAvailable(port: number): Promise<boolean> {
    assertValidPort(port);
    if ((await this.readRawListeners()).some((listener) => listener.port === port)) return false;
    for (const host of this.bindHosts) {
      if ((await tryBind(port, host)) === 'busy') return false;
    }
    return true;
  }

  /**
   * Maps socket inodes to the pids that hold them. The reads are synchronous on purpose (procfs
   * answers from kernel memory; a thread-pool round trip per descriptor would be orders of
   * magnitude slower), but the loop yields to the event loop every few processes so one scan never
   * stalls the other requests for its whole duration.
   */
  private async mapInodesToPids(wanted: ReadonlySet<number>): Promise<{
    owners: Map<number, Set<number>>;
    unreadable: number;
  }> {
    const owners = new Map<number, Set<number>>();
    let unreadable = 0;
    let entries: string[];
    try {
      entries = readdirSync(this.procRoot);
    } catch {
      return { owners, unreadable };
    }
    let scanned = 0;
    for (const entry of entries) {
      if (!/^\d+$/.test(entry)) continue;
      if (++scanned % PIDS_PER_SLICE === 0) await yieldToEventLoop();
      const pid = Number(entry);
      let fds: string[];
      try {
        fds = readdirSync(`${this.procRoot}/${pid}/fd`);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'EACCES' || code === 'EPERM') unreadable += 1;
        continue;
      }
      for (const fd of fds) {
        let target: string;
        try {
          target = readlinkSync(`${this.procRoot}/${pid}/fd/${fd}`);
        } catch {
          continue;
        }
        if (!target.startsWith('socket:[')) continue;
        const inode = Number(target.slice(8, -1));
        if (!wanted.has(inode)) continue;
        const holders = owners.get(inode) ?? new Set<number>();
        holders.add(pid);
        owners.set(inode, holders);
      }
    }
    return { owners, unreadable };
  }
}

export function createPortInspector(
  platform: NodeJS.Platform = process.platform,
  options: LinuxPortInspectorOptions = {},
): PortInspector {
  if (platform === 'linux') return new LinuxPortInspector(options);
  throw new UnsupportedPlatformError('Port inspection', platform);
}
