import { createLinuxShellDetector, createLinuxTerminalDriver } from '../linux/terminal';
import { createWindowsShellDetector, createWindowsTerminalDriver } from '../win32/terminal';
import type { PtyTerminalDriverOptions } from './pty';
import type { ShellDetector, TerminalDriver } from './types';

export * from './errors';
export * from './executable';
export * from './pty';
export * from './scrollback';
export * from './types';
export {
  collectTerminalProcesses,
  createLinuxShellDetector,
  createLinuxTerminalDriver,
  killTerminalTree,
} from '../linux/terminal';
export { createWindowsShellDetector, createWindowsTerminalDriver } from '../win32/terminal';

export class UnsupportedTerminalPlatformError extends Error {
  constructor(platform: string) {
    super(`Interactive terminals are not supported on platform "${platform}".`);
    this.name = 'UnsupportedTerminalPlatformError';
  }
}

export interface PlatformTerminals {
  driver: TerminalDriver;
  shells: ShellDetector;
}

/** The terminal driver and shell detector of `platform` (default: this machine). */
export function createPlatformTerminals(
  options: Omit<PtyTerminalDriverOptions, 'killTree' | 'platform'> = {},
  platform: NodeJS.Platform = process.platform,
): PlatformTerminals {
  if (platform === 'linux') {
    return { driver: createLinuxTerminalDriver(options), shells: createLinuxShellDetector() };
  }
  if (platform === 'win32') {
    return { driver: createWindowsTerminalDriver(options), shells: createWindowsShellDetector() };
  }
  throw new UnsupportedTerminalPlatformError(platform);
}
