import type { ShellDetector, TerminalDriver } from './terminal/types';

export type HostPlatform = 'linux' | 'win32';

export interface ProcessCommand {
  executable: string;
  args: readonly string[];
  cwd: string;
  env: Readonly<Record<string, string>>;
  useShell: boolean;
  /**
   * Run in a pseudo-terminal of this size (stdout and stderr merged into one `stdout` stream, the
   * process can read keystrokes via `ProcessDriver.write`). Absent = pipes without stdin.
   */
  tty?: { cols: number; rows: number };
}

export interface ManagedProcessIdentity {
  id: string;
  pid: number;
  startedAt: number;
  commandHash: string;
  /**
   * Kernel start time (clock ticks since boot) captured right after spawn; the exact component
   * used to recognise the process again after a backend restart. Absent when it could not be read.
   */
  startTicks?: number;
}

export interface ProcessExitResult {
  exitCode: number | null;
  signal: string | null;
}

export type OutputStream = 'stdout' | 'stderr';

/**
 * `stream` is always supplied by drivers; it is optional in the type only so that
 * existing forwarders that call a handler with a single argument keep compiling.
 */
export type ProcessOutputHandler = (chunk: string, stream?: OutputStream) => void;

/** Why a keystroke or resize could not reach a process. */
export type ProcessInputErrorCode = 'NOT_INTERACTIVE' | 'NOT_RUNNING' | 'INVALID_INPUT';

export class ProcessInputError extends Error {
  readonly code: ProcessInputErrorCode;

  constructor(code: ProcessInputErrorCode, message: string) {
    super(message);
    this.name = 'ProcessInputError';
    this.code = code;
  }
}

export interface ProcessDriver {
  start(command: ProcessCommand, onOutput?: ProcessOutputHandler): Promise<ManagedProcessIdentity>;
  waitForExit(identity: ManagedProcessIdentity): Promise<ProcessExitResult>;
  stop(identity: ManagedProcessIdentity, gracePeriodMs: number): Promise<void>;
  inspect(): Promise<readonly ManagedProcessIdentity[]>;
  /**
   * Sends text to the process as typed (Ctrl+C is `\x03`). Only drivers that can (pseudo-terminal)
   * implement it; callers treat a missing method as `NOT_INTERACTIVE`. Throws `ProcessInputError`.
   */
  write?(identity: ManagedProcessIdentity, data: string): void;
  /** Resizes the pseudo-terminal. Same availability and errors as `write`. */
  resize?(identity: ManagedProcessIdentity, cols: number, rows: number): void;
}

export interface FileSystemDriver {
  resolveAllowedPath(candidatePath: string, allowedRoots: readonly string[]): Promise<string>;
}

export interface PortDriver {
  inspectListeningPorts(): Promise<readonly { port: number; pid: number | null }[]>;
  isAvailable(port: number): Promise<boolean>;
}

export interface ExternalLauncher {
  open(target: string, args: readonly string[]): Promise<void>;
}

export interface HostAdapter {
  platform: HostPlatform;
  processes: ProcessDriver;
  filesystem: FileSystemDriver;
  ports: PortDriver;
  terminals: TerminalDriver;
  shells: ShellDetector;
  externalLauncher: ExternalLauncher;
}
