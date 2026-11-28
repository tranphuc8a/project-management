import type { ShellUnavailableReason } from './types';

export type TerminalErrorCode =
  | 'INVALID_CWD'
  | 'INVALID_SIZE'
  | 'INVALID_INPUT'
  | 'SHELL_UNAVAILABLE'
  | 'SESSION_CLOSED'
  | 'DRIVER_DISPOSED'
  | 'PTY_UNAVAILABLE'
  | 'SPAWN_FAILED';

/** A terminal failure with a stable, machine-readable code (callers map it to API errors). */
export class TerminalError extends Error {
  readonly code: TerminalErrorCode;
  /** Executable involved (SHELL_UNAVAILABLE / SPAWN_FAILED) or directory (INVALID_CWD). */
  readonly subject: string | undefined;
  /** Why the shell cannot run (SHELL_UNAVAILABLE only). */
  readonly reason: ShellUnavailableReason | undefined;

  constructor(
    code: TerminalErrorCode,
    message: string,
    subject?: string,
    reason?: ShellUnavailableReason,
  ) {
    super(message);
    this.name = 'TerminalError';
    this.code = code;
    this.subject = subject;
    this.reason = reason;
  }
}
