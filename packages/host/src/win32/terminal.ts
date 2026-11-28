import { execFile } from 'node:child_process';
import { probeExecutable } from '../terminal/executable';
import { PtyTerminalDriver, type PtyTerminalDriverOptions } from '../terminal/pty';
import type { DetectedShell, ShellDetector } from '../terminal/types';

/*
 * UNVERIFIED: this adapter was written without access to a Windows machine. It relies on
 * `@lydell/node-pty` (ConPTY) and `taskkill /T /F`; neither has been exercised by this
 * repository's tests. Treat Windows terminals as experimental until verified (risk R1/R2).
 */

function taskkill(pid: number): Promise<void> {
  return new Promise((resolve) => {
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {
      // failure usually means the process tree is already gone
      resolve();
    });
  });
}

export interface WindowsShellDetectorOptions {
  env?: Readonly<Record<string, string | undefined>>;
}

/** PowerShell 7, Windows PowerShell and cmd. Git Bash and WSL profiles are user-defined. */
export function createWindowsShellDetector(
  options: WindowsShellDetectorOptions = {},
): ShellDetector {
  const env = (): Readonly<Record<string, string | undefined>> => options.env ?? process.env;
  const probe = (executable: string) =>
    probeExecutable(executable, {
      platform: 'win32',
      pathEnv: env()['PATH'] ?? env()['Path'],
      pathExt: env()['PATHEXT'],
    });
  return {
    probe,
    async detect() {
      const candidates: { name: string; executable: string; args: string[] }[] = [
        { name: 'pwsh', executable: 'pwsh.exe', args: ['-NoLogo'] },
        { name: 'powershell', executable: 'powershell.exe', args: ['-NoLogo'] },
        { name: 'cmd', executable: env()['COMSPEC'] ?? 'cmd.exe', args: [] },
      ];
      const result: DetectedShell[] = [];
      for (const candidate of candidates) {
        const probed = await probe(candidate.executable);
        result.push({
          name: candidate.name,
          executable: probed.resolvedPath ?? candidate.executable,
          available: probed.available,
          reason: probed.reason,
          source: candidate.name === 'cmd' ? 'system' : 'path',
          args: candidate.args,
        });
      }
      return result;
    },
  };
}

export type WindowsTerminalOptions = Omit<PtyTerminalDriverOptions, 'killTree' | 'platform'>;

export function createWindowsTerminalDriver(
  options: WindowsTerminalOptions = {},
): PtyTerminalDriver {
  return new PtyTerminalDriver({ ...options, platform: 'win32', killTree: taskkill });
}
