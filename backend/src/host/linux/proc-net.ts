import fs from "node:fs";
import type { ListeningSocket } from "../types.js";

/**
 * Listening TCP sockets from /proc/net/tcp and /proc/net/tcp6 (research.md
 * "Ports"). The kernel lists sockets by inode; the owning process is the one
 * with a `socket:[inode]` entry under /proc/<pid>/fd, which is only readable
 * for this user's own processes — anything else is reported with no owner.
 */
const LISTEN = "0A";

export interface ProcNetEntry {
  address: string;
  port: number;
  inode: string;
}

export function parseProcNetTcp(text: string, family: 4 | 6): ProcNetEntry[] {
  const entries: ProcNetEntry[] = [];
  for (const line of text.split("\n").slice(1)) {
    // sl local_address rem_address st tx:rx tr:when retrnsmt uid timeout inode …
    const f = line.trim().split(/\s+/);
    if (f.length < 10 || f[3] !== LISTEN) continue;
    const [hexAddress, hexPort] = f[1].split(":");
    const port = parseInt(hexPort, 16);
    if (!hexAddress || !Number.isInteger(port)) continue;
    entries.push({ address: family === 4 ? ipv4(hexAddress) : ipv6(hexAddress), port, inode: f[9] });
  }
  return entries;
}

/** Each 32-bit word is printed in host (little-endian) byte order. */
function wordBytes(hex: string): number[] {
  const bytes = [];
  for (let i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
  return bytes.reverse();
}

function ipv4(hex: string): string {
  return wordBytes(hex).join(".");
}

function ipv6(hex: string): string {
  const bytes: number[] = [];
  for (let word = 0; word < 4; word++) bytes.push(...wordBytes(hex.slice(word * 8, word * 8 + 8)));
  const groups = [];
  for (let i = 0; i < 16; i += 2) groups.push(((bytes[i] << 8) | bytes[i + 1]).toString(16));
  // Collapse the longest run of two or more zero groups into "::".
  let bestStart = -1;
  let bestLength = 0;
  for (let i = 0; i < groups.length; ) {
    if (groups[i] !== "0") {
      i++;
      continue;
    }
    let j = i;
    while (j < groups.length && groups[j] === "0") j++;
    if (j - i > bestLength && j - i >= 2) {
      bestStart = i;
      bestLength = j - i;
    }
    i = j;
  }
  if (bestStart === -1) return groups.join(":");
  const head = groups.slice(0, bestStart).join(":");
  const tail = groups.slice(bestStart + bestLength).join(":");
  return `${head}::${tail}`;
}

function socketOwners(inodes: Set<string>): Map<string, number> {
  const owners = new Map<string, number>();
  // Lowest PID first: when forked workers share one listening socket, the parent is reported.
  const pids = fs
    .readdirSync("/proc")
    .filter((entry) => /^\d+$/.test(entry))
    .map(Number)
    .sort((a, b) => a - b);
  for (const pid of pids) {
    let fds: string[];
    try {
      fds = fs.readdirSync(`/proc/${pid}/fd`);
    } catch {
      continue; // Another user's process, or gone.
    }
    for (const fd of fds) {
      try {
        const match = /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/${pid}/fd/${fd}`));
        if (match && inodes.has(match[1]) && !owners.has(match[1])) owners.set(match[1], pid);
      } catch {
        // Closed meanwhile.
      }
    }
    if (owners.size === inodes.size) break;
  }
  return owners;
}

function readIfPresent(file: string): string {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return ""; // tcp6 is absent when IPv6 is disabled.
  }
}

export function listListeningSockets(): Promise<ListeningSocket[]> {
  const found = [
    ...parseProcNetTcp(readIfPresent("/proc/net/tcp"), 4).map((e) => ({ ...e, family: 4 as const })),
    ...parseProcNetTcp(readIfPresent("/proc/net/tcp6"), 6).map((e) => ({ ...e, family: 6 as const })),
  ];
  const owners = socketOwners(new Set(found.map((e) => e.inode)));
  return Promise.resolve(
    found.map((e) => ({
      protocol: "tcp" as const,
      family: e.family,
      address: e.address,
      port: e.port,
      pid: owners.get(e.inode) ?? null,
    })),
  );
}
