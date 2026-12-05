import { readFileSync } from 'node:fs';
import { readdir, readFile, realpath } from 'node:fs/promises';
import { basename } from 'node:path';
import { readProcessStartTicks } from '../process/inspector';
import { probeExecutable } from '../terminal/executable';
import { PtyTerminalDriver, type PtyTerminalDriverOptions } from '../terminal/pty';
import type { DetectedShell, ShellDetector } from '../terminal/types';

const SIGNAL_GRACE_MS = 1_000;
const POLL_MS = 25;
/** Shells in `/etc/shells` that are not interactive shells. */
const NOT_SHELLS = new Set(['nologin', 'false', 'true', 'git-shell']);
const WELL_KNOWN = ['bash', 'zsh', 'fish', 'sh', 'pwsh', 'dash', 'ksh'] as const;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface Member {
  pid: number;
  startTicks: number | undefined;
}

/** Session id (`/proc/<pid>/stat` field 6) and parent of every process, or null when unreadable. */
async function readRelations(
  pid: number,
  procRoot: string,
): Promise<{ ppid: number; session: number } | null> {
  try {
    const stat = await readFile(`${procRoot}/${pid}/stat`, 'utf8');
    const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const ppid = Number(rest[1]);
    const session = Number(rest[3]);
    return Number.isInteger(ppid) && Number.isInteger(session) ? { ppid, session } : null;
  } catch {
    return null;
  }
}

/**
 * Everything that belongs to the shell started in a pty: processes of its session (the pty makes
 * the shell a session leader, so background jobs and other process groups share its session id)
 * plus its descendants (which can have left the session with `setsid`).
 */
export async function collectTerminalProcesses(
  shellPid: number,
  procRoot = '/proc',
): Promise<Member[]> {
  const entries = await readdir(procRoot).catch(() => [] as string[]);
  const relations = new Map<number, { ppid: number; session: number }>();
  await Promise.all(
    entries
      .filter((entry) => /^\d+$/.test(entry))
      .map(async (entry) => {
        const pid = Number(entry);
        const relation = await readRelations(pid, procRoot);
        if (relation) relations.set(pid, relation);
      }),
  );
  const members = new Set<number>();
  for (const [pid, relation] of relations) {
    if (pid === shellPid || relation.session === shellPid) members.add(pid);
  }
  // add descendants of the members found so far
  let grew = true;
  while (grew) {
    grew = false;
    for (const [pid, relation] of relations) {
      if (!members.has(pid) && members.has(relation.ppid)) {
        members.add(pid);
        grew = true;
      }
    }
  }
  return [...members].map((pid) => ({ pid, startTicks: readProcessStartTicks(pid, procRoot) }));
}

function isSameProcess(member: Member, procRoot: string): boolean {
  const ticks = readProcessStartTicks(member.pid, procRoot);
  return ticks !== undefined && ticks === member.startTicks;
}

/**
 * Stops the shell of a pty session and everything it started: SIGHUP (what closing a terminal
 * sends) to each process, then SIGKILL for whatever is still alive after a short grace period.
 * The identity (start time) of every pid is checked before each signal, so a recycled pid is
 * never hit, and the backend itself and pid 1 are never signalled.
 */
export async function killTerminalTree(
  shellPid: number,
  options: { procRoot?: string; graceMs?: number; selfPid?: number } = {},
): Promise<void> {
  const procRoot = options.procRoot ?? '/proc';
  const grace = options.graceMs ?? SIGNAL_GRACE_MS;
  const selfPid = options.selfPid ?? process.pid;
  const protectedPid = (pid: number): boolean => pid <= 2 || pid === selfPid;
  const send = (member: Member, signal: NodeJS.Signals): void => {
    if (protectedPid(member.pid) || !isSameProcess(member, procRoot)) return;
    try {
      process.kill(member.pid, signal);
    } catch {
      // already gone
    }
  };
  const alive = (member: Member): boolean => {
    if (!isSameProcess(member, procRoot)) return false;
    try {
      // zombies (state Z) are not running anything
      return !/^\d+ \(.*\) Z /.test(readFileSync(`${procRoot}/${member.pid}/stat`, 'utf8'));
    } catch {
      return false;
    }
  };

  const members = await collectTerminalProcesses(shellPid, procRoot);
  for (const member of members) send(member, 'SIGHUP');
  for (const member of members) send(member, 'SIGCONT'); // a stopped job cannot act on SIGHUP
  const deadline = Date.now() + grace;
  while (Date.now() < deadline && members.some(alive)) await delay(POLL_MS);
  // new processes may have appeared during the grace period
  const known = new Set(members.map((member) => member.pid));
  const latecomers = (await collectTerminalProcesses(shellPid, procRoot)).filter(
    (member) => !known.has(member.pid),
  );
  for (const member of [...members, ...latecomers]) {
    if (alive(member)) send(member, 'SIGKILL');
  }
}

export interface LinuxShellDetectorOptions {
  etcShellsPath?: string;
  env?: Readonly<Record<string, string | undefined>>;
}

function defaultArgsFor(name: string): string[] {
  // interactive login-ish shells read the user's profile; sh/dash have no such concept
  return name === 'bash' || name === 'zsh' || name === 'fish' || name === 'ksh' ? ['-l'] : [];
}

/**
 * Lists the shells a Linux user can open: `$SHELL`, `/etc/shells`, and well-known shells found on
 * PATH. A listed shell that is missing is reported unavailable with a reason, never replaced.
 */
export function createLinuxShellDetector(options: LinuxShellDetectorOptions = {}): ShellDetector {
  const etcShells = options.etcShellsPath ?? '/etc/shells';
  const env = (): Readonly<Record<string, string | undefined>> => options.env ?? process.env;
  const probe = (executable: string) =>
    probeExecutable(executable, { platform: 'linux', pathEnv: env()['PATH'] });
  return {
    probe,
    async detect() {
      const candidates: { executable: string; source: DetectedShell['source'] }[] = [];
      const shellFromEnv = env()['SHELL'];
      if (shellFromEnv) candidates.push({ executable: shellFromEnv, source: 'env' });
      try {
        for (const line of (await readFile(etcShells, 'utf8')).split('\n')) {
          const entry = line.trim();
          if (entry === '' || entry.startsWith('#')) continue;
          if (NOT_SHELLS.has(basename(entry))) continue;
          candidates.push({ executable: entry, source: 'etc_shells' });
        }
      } catch {
        // no /etc/shells: PATH detection below still finds the common ones
      }
      for (const name of WELL_KNOWN) candidates.push({ executable: name, source: 'path' });

      const result: DetectedShell[] = [];
      const seen = new Set<string>();
      for (const candidate of candidates) {
        const probed = await probe(candidate.executable);
        if (!probed.available && candidate.source === 'path') continue; // not installed: not listed
        const identity = probed.resolvedPath
          ? await realpath(probed.resolvedPath).catch(() => probed.resolvedPath as string)
          : candidate.executable;
        if (seen.has(identity)) continue;
        seen.add(identity);
        const name = basename(candidate.executable);
        result.push({
          name,
          executable: probed.resolvedPath ?? candidate.executable,
          available: probed.available,
          reason: probed.reason,
          source: candidate.source,
          args: defaultArgsFor(name),
        });
      }
      return result;
    },
  };
}

export type LinuxTerminalOptions = Omit<PtyTerminalDriverOptions, 'killTree' | 'platform'>;

/** Pty terminals for Linux: real PTYs, session-wide kill, `/etc/shells` detection. */
export function createLinuxTerminalDriver(options: LinuxTerminalOptions = {}): PtyTerminalDriver {
  return new PtyTerminalDriver({
    ...options,
    platform: 'linux',
    killTree: (pid) => killTerminalTree(pid),
  });
}
